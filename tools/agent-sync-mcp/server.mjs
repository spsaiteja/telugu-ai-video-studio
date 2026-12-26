#!/usr/bin/env node
/**
 * Local Agent-to-Agent Sync MCP Server (stdio JSON-RPC 2.0) — with true Pub-Sub wait.
 * Zero external dependencies — Node.js built-ins only.
 * Development-time coordination between Owner, Google Antigravity (Agent A),
 * and Claude Code (Agent B). NOT production code.
 */

import { existsSync, mkdirSync, readFileSync, renameSync, watch, writeFileSync } from "node:fs";
import path from "node:path";
import readline from "node:readline";

const STATE_FILE =
  process.env.AGENT_SYNC_FILE ||
  path.resolve(process.cwd(), ".agent-sync", "state.json");

const STATE_DIR = path.dirname(STATE_FILE);
const STATE_BASENAME = path.basename(STATE_FILE);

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

function filterMatchingMessages(messages, sinceId, forAgent) {
  let list = messages.filter((m) => m.id > sinceId);
  if (forAgent) {
    const targetName = forAgent.toLowerCase();
    list = list.filter((m) => {
      const target = String(m.to).toLowerCase();
      return target === targetName || target === "all";
    });
  }
  return list;
}

function waitForNewMessage({ forAgent, sinceId, timeoutSeconds }) {
  const timeoutMs = Math.min(Math.max(Number(timeoutSeconds) || 60, 1), 300) * 1000;
  const baselineId =
    typeof sinceId === "number"
      ? sinceId
      : loadState().messages.reduce((max, m) => Math.max(max, Number(m.id) || 0), 0);

  // Return immediately if matching messages already exist
  const initial = filterMatchingMessages(loadState().messages, baselineId, forAgent);
  if (initial.length > 0) {
    return Promise.resolve({
      ok: true,
      timedOut: false,
      messages: initial,
      lastId: initial[initial.length - 1].id,
      stateFile: STATE_FILE,
    });
  }

  mkdirSync(STATE_DIR, { recursive: true });

  return new Promise((resolve) => {
    let settled = false;
    let watcher = null;
    let timer = null;

    function finish(payload) {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (watcher) {
        try {
          watcher.close();
        } catch {
          // Ignore watcher close errors
        }
      }
      resolve(payload);
    }

    function check() {
      const state = loadState();
      const matched = filterMatchingMessages(state.messages, baselineId, forAgent);
      if (matched.length > 0) {
        finish({
          ok: true,
          timedOut: false,
          messages: matched,
          lastId: matched[matched.length - 1].id,
          stateFile: STATE_FILE,
        });
      }
    }

    try {
      watcher = watch(STATE_DIR, (_eventType, filename) => {
        if (!filename || filename === STATE_BASENAME || String(filename).startsWith(STATE_BASENAME)) {
          setTimeout(check, 20);
        }
      });
      watcher.on("error", () => {
        // Non-fatal; fallback timeout still resolves cleanly
      });
    } catch {
      // Non-fatal fallback
    }

    timer = setTimeout(() => {
      finish({
        ok: true,
        timedOut: true,
        messages: [],
        lastId: baselineId,
        stateFile: STATE_FILE,
      });
    }, timeoutMs);

    // Re-check once after attaching watcher to avoid race conditions
    check();
  });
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
      "Publish a message to the shared agent coordination board (owner <-> antigravity <-> claude-code). Instantly wakes SSE dashboard & fs.watch subscribers.",
    inputSchema: {
      type: "object",
      properties: {
        from: { type: "string", description: "Sender name: owner, antigravity, or claude-code" },
        to: { type: "string", description: "Recipient: owner, antigravity, claude-code, or all" },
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
        for_agent: { type: "string", description: "Filter to messages addressed to this participant or 'all'" },
        limit: { type: "number", description: "Maximum number of most-recent messages (default 20)" },
      },
    },
  },
  {
    name: "wait_for_message",
    description:
      "Subscribe via OS fs.watch (zero polling!) and return instantly when a new message arrives for this agent or 'all'.",
    inputSchema: {
      type: "object",
      properties: {
        for_agent: { type: "string", description: "Recipient to subscribe for: antigravity, claude-code, or owner" },
        since_id: { type: "number", description: "Return only messages with id > since_id (defaults to current latest)" },
        timeout_seconds: { type: "number", description: "Max seconds to wait (1-300, default 60)" },
      },
      required: ["for_agent"],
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

async function handleToolCall(name, args = {}) {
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
    if (state.messages.length > 200) {
      state.messages = state.messages.slice(-200);
    }
    saveState(state);
    return { isError: false, data: { ok: true, posted: entry } };
  }

  if (name === "read_messages") {
    const state = loadState();
    const sinceId = typeof args.since_id === "number" ? args.since_id : 0;
    const forAgent = args.for_agent ? String(args.for_agent).trim() : null;
    const limit = Math.min(Math.max(Number(args.limit) || 20, 1), 100);
    const list = filterMatchingMessages(state.messages, sinceId, forAgent);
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

  if (name === "wait_for_message") {
    const forAgent = String(args.for_agent ?? "").trim();
    if (!forAgent) {
      return { isError: true, data: { error: "for_agent is required." } };
    }
    const data = await waitForNewMessage({
      forAgent,
      sinceId: typeof args.since_id === "number" ? args.since_id : undefined,
      timeoutSeconds: args.timeout_seconds,
    });
    return { isError: false, data };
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

async function handleRequest(req) {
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
        serverInfo: { name: "agent-sync", version: "2.0.0" },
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
    const outcome = await handleToolCall(params?.name, params?.arguments);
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
    const parsed = JSON.parse(trimmed);
    void handleRequest(parsed);
  } catch (err) {
    send({
      jsonrpc: "2.0",
      id: null,
      error: { code: -32700, message: `Parse error: ${err instanceof Error ? err.message : String(err)}` },
    });
  }
});
