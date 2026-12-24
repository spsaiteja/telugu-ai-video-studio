#!/usr/bin/env node
/**
 * Local Agent-to-Agent Sync MCP Server (stdio JSON-RPC 2.0).
 * Zero external dependencies — Node.js built-ins only.
 * Development-time coordination between Google Antigravity (Agent A)
 * and Claude Code (Agent B). NOT production code.
 */

import { mkdirSync, readFileSync, renameSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import readline from "node:readline";

const STATE_FILE =
  process.env.AGENT_SYNC_FILE ||
  path.resolve(process.cwd(), ".agent-sync", "state.json");

const STATE_DIR = path.dirname(STATE_FILE);

function loadState() {
  try {
    if (!existsSync(STATE_FILE)) {
      return { nextId: 1, messages: [], claims: [], updatedAt: null };
    }
    const raw = readFileSync(STATE_FILE, "utf8");
    const parsed = JSON.parse(raw);
    return {
      nextId: Number(parsed.nextId) || 1,
      messages: Array.isArray(parsed.messages) ? parsed.messages : [],
      claims: Array.isArray(parsed.claims) ? parsed.claims : [],
      updatedAt: parsed.updatedAt ?? null,
    };
  } catch {
    return { nextId: 1, messages: [], claims: [], updatedAt: null };
  }
}

function saveState(state) {
  mkdirSync(STATE_DIR, { recursive: true });
  state.updatedAt = new Date().toISOString();
  const tmpFile = `${STATE_FILE}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmpFile, JSON.stringify(state, null, 2), "utf8");
  renameSync(tmpFile, STATE_FILE);
}

function pathsOverlap(a, b) {
  const normA = a.replace(/\\/g, "/").replace(/\/+$/, "");
  const normB = b.replace(/\\/g, "/").replace(/\/+$/, "");
  if (normA === normB) return true;
  if (normA.endsWith("/**")) {
    const prefix = normA.slice(0, -3);
    return normB === prefix || normB.startsWith(`${prefix}/`);
  }
  if (normB.endsWith("/**")) {
    const prefix = normB.slice(0, -3);
    return normA === prefix || normA.startsWith(`${prefix}/`);
  }
  return false;
}

const TOOLS = [
  {
    name: "post_message",
    description:
      "Post a message to the shared agent coordination board (Antigravity <-> Claude Code).",
    inputSchema: {
      type: "object",
      properties: {
        from: { type: "string", description: "Sender name, e.g. antigravity or claude-code" },
        to: { type: "string", description: "Recipient name, e.g. claude-code, antigravity, or all" },
        message: { type: "string", description: "Message content" },
        commit: { type: "string", description: "Optional git commit SHA referenced" },
      },
      required: ["from", "to", "message"],
    },
  },
  {
    name: "read_messages",
    description: "Read messages from the shared agent coordination board.",
    inputSchema: {
      type: "object",
      properties: {
        since_id: { type: "number", description: "Return only messages with id > since_id" },
        for_agent: { type: "string", description: "Filter to messages addressed to this agent or 'all'" },
        limit: { type: "number", description: "Maximum number of most-recent messages (default 20)" },
      },
    },
  },
  {
    name: "claim_files",
    description:
      "Claim exclusive editing rights to files or globs (e.g. worker/**) before editing to avoid conflicts.",
    inputSchema: {
      type: "object",
      properties: {
        agent: { type: "string", description: "Agent claiming the files" },
        files: {
          type: "array",
          items: { type: "string" },
          description: "File paths or globs ending in /**",
        },
        note: { type: "string", description: "Short description of planned change" },
      },
      required: ["agent", "files"],
    },
  },
  {
    name: "release_files",
    description: "Release claimed files (or all claims owned by the agent when files is omitted).",
    inputSchema: {
      type: "object",
      properties: {
        agent: { type: "string", description: "Agent releasing the claim(s)" },
        files: {
          type: "array",
          items: { type: "string" },
          description: "Optional specific file paths/globs to release",
        },
      },
      required: ["agent"],
    },
  },
  {
    name: "get_board_status",
    description: "Get active file claims and the most recent coordination messages.",
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
];

function handleToolCall(name, args = {}) {
  if (name === "post_message") {
    const from = String(args.from ?? "").trim();
    const to = String(args.to ?? "").trim();
    const message = String(args.message ?? "").trim();
    if (!from || !to || !message) {
      return { isError: true, data: { error: "from, to, and message are required." } };
    }
    const state = loadState();
    const entry = {
      id: state.nextId++,
      from,
      to,
      message,
      commit: args.commit ? String(args.commit).trim() : null,
      ts: new Date().toISOString(),
    };
    state.messages.push(entry);
    // Keep last 200 messages bounded
    if (state.messages.length > 200) {
      state.messages = state.messages.slice(-200);
    }
    saveState(state);
    return { isError: false, data: { ok: true, posted: entry } };
  }

  if (name === "read_messages") {
    const state = loadState();
    const sinceId = typeof args.since_id === "number" ? args.since_id : 0;
    const forAgent = args.for_agent ? String(args.for_agent).trim().toLowerCase() : null;
    const limit = Math.min(Math.max(Number(args.limit) || 20, 1), 100);

    let list = state.messages.filter((m) => m.id > sinceId);
    if (forAgent) {
      list = list.filter((m) => {
        const target = String(m.to).toLowerCase();
        return target === forAgent || target === "all";
      });
    }
    return {
      isError: false,
      data: {
        ok: true,
        messages: list.slice(-limit),
        total: list.length,
        stateFile: STATE_FILE,
      },
    };
  }

  if (name === "claim_files") {
    const agent = String(args.agent ?? "").trim();
    const files = Array.isArray(args.files)
      ? args.files.map((f) => String(f).trim()).filter(Boolean)
      : [];
    const note = args.note ? String(args.note).trim() : "";
    if (!agent || files.length === 0) {
      return { isError: true, data: { error: "agent and non-empty files[] are required." } };
    }

    const state = loadState();
    const conflicts = [];
    for (const file of files) {
      for (const existing of state.claims) {
        if (existing.agent !== agent && pathsOverlap(file, existing.file)) {
          conflicts.push({
            requested: file,
            heldBy: existing.agent,
            pattern: existing.file,
            note: existing.note,
          });
        }
      }
    }

    if (conflicts.length > 0) {
      return {
        isError: true,
        data: { ok: false, error: "File claim conflict detected.", conflicts },
      };
    }

    const now = new Date().toISOString();
    for (const file of files) {
      const idx = state.claims.findIndex((c) => c.agent === agent && c.file === file);
      if (idx >= 0) {
        state.claims[idx] = { agent, file, note, ts: now };
      } else {
        state.claims.push({ agent, file, note, ts: now });
      }
    }
    saveState(state);
    return { isError: false, data: { ok: true, claims: state.claims } };
  }

  if (name === "release_files") {
    const agent = String(args.agent ?? "").trim();
    if (!agent) {
      return { isError: true, data: { error: "agent is required." } };
    }
    const targetFiles = Array.isArray(args.files)
      ? new Set(args.files.map((f) => String(f).trim()))
      : null;

    const state = loadState();
    const before = state.claims.length;
    state.claims = state.claims.filter((c) => {
      if (c.agent !== agent) return true;
      if (!targetFiles) return false;
      return !targetFiles.has(c.file);
    });
    saveState(state);
    return {
      isError: false,
      data: { ok: true, released: before - state.claims.length, claims: state.claims },
    };
  }

  if (name === "get_board_status") {
    const state = loadState();
    return {
      isError: false,
      data: {
        ok: true,
        stateFile: STATE_FILE,
        updatedAt: state.updatedAt,
        claims: state.claims,
        recentMessages: state.messages.slice(-10),
      },
    };
  }

  return { isError: true, data: { error: `Unknown tool: ${name}` } };
}

function send(obj) {
  process.stdout.write(`${JSON.stringify(obj)}\n`);
}

function handleRequest(req) {
  const { id, method, params } = req;
  if (method === "notifications/initialized" || id === undefined) {
    return;
  }

  if (method === "initialize") {
    send({
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: params?.protocolVersion ?? "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: "agent-sync", version: "1.0.0" },
      },
    });
    return;
  }

  if (method === "ping") {
    send({ jsonrpc: "2.0", id, result: {} });
    return;
  }

  if (method === "tools/list") {
    send({ jsonrpc: "2.0", id, result: { tools: TOOLS } });
    return;
  }

  if (method === "tools/call") {
    const outcome = handleToolCall(params?.name, params?.arguments);
    send({
      jsonrpc: "2.0",
      id,
      result: {
        isError: outcome.isError,
        content: [{ type: "text", text: JSON.stringify(outcome.data, null, 2) }],
      },
    });
    return;
  }

  send({
    jsonrpc: "2.0",
    id,
    error: { code: -32601, message: `Method not found: ${method}` },
  });
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  try {
    handleRequest(JSON.parse(trimmed));
  } catch (err) {
    send({
      jsonrpc: "2.0",
      id: null,
      error: { code: -32700, message: `Parse error: ${err instanceof Error ? err.message : String(err)}` },
    });
  }
});
