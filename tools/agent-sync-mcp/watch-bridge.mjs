#!/usr/bin/env node
/**
 * Optional Local Pub-Sub Auto-Wake Bridge for Agent-Sync.
 * Zero external dependencies — Node.js built-ins only.
 *
 * Watches `.agent-sync/state.json` via OS `fs.watch` (true Pub-Sub, zero polling)
 * and wakes Claude Code (`claude -p`) and/or Antigravity (`ConversationService/CreateConversation`)
 * when new messages arrive.
 *
 * Safety defaults (prevent accidental quota burn / infinite ping-pong loops):
 *   - DRY RUN by default unless --wake-claude and/or --wake-antigravity is passed.
 *   - OWNER-ONLY trigger by default unless --allow-agent-ping is explicitly passed.
 *   - Strict cooldown (--cooldown-ms=15000) and hourly cap (--max-wakes-per-hour=20).
 *   - Never triggers an agent on its own messages (`from === target`).
 */

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, watch } from "node:fs";
import path from "node:path";

const args = new Set(process.argv.slice(2));
const argValue = (prefix, fallback) => {
  const hit = process.argv.slice(2).find((a) => a.startsWith(`${prefix}=`));
  return hit ? hit.slice(prefix.length + 1) : fallback;
};

const STATE_FILE =
  process.env.AGENT_SYNC_FILE ||
  path.resolve(process.cwd(), ".agent-sync", "state.json");
const STATE_DIR = path.dirname(STATE_FILE);
const STATE_BASENAME = path.basename(STATE_FILE);

const WAKE_CLAUDE = args.has("--wake-claude");
const WAKE_ANTIGRAVITY = args.has("--wake-antigravity");
const ALLOW_AGENT_PING = args.has("--allow-agent-ping");
const COOLDOWN_MS = Math.max(Number(argValue("--cooldown-ms", "15000")) || 15_000, 3_000);
const MAX_WAKES_PER_HOUR = Math.max(Number(argValue("--max-wakes-per-hour", "20")) || 20, 1);

function loadState() {
  try {
    if (!existsSync(STATE_FILE)) return { messages: [] };
    const parsed = JSON.parse(readFileSync(STATE_FILE, "utf8"));
    return { messages: Array.isArray(parsed.messages) ? parsed.messages : [] };
  } catch {
    return { messages: [] };
  }
}

let lastProcessedId = loadState().messages.reduce((m, x) => Math.max(m, Number(x.id) || 0), 0);
const wakeTimestamps = [];
const lastWakeByAgent = new Map();

function canWake(agent) {
  const now = Date.now();
  while (wakeTimestamps.length > 0 && now - wakeTimestamps[0] > 3_600_000) {
    wakeTimestamps.shift();
  }
  if (wakeTimestamps.length >= MAX_WAKES_PER_HOUR) {
    console.log(`[guard] Hourly wake cap (${MAX_WAKES_PER_HOUR}) reached; skipping ${agent}.`);
    return false;
  }
  const prev = lastWakeByAgent.get(agent) ?? 0;
  if (now - prev < COOLDOWN_MS) {
    console.log(`[guard] Cooldown active for ${agent}; skipping.`);
    return false;
  }
  wakeTimestamps.push(now);
  lastWakeByAgent.set(agent, now);
  return true;
}

function wakeClaude(msg) {
  const prompt = `New agent-sync message #${msg.id} from ${msg.from} to ${msg.to}: "${msg.message}". Check agent-sync, handle strictly inside Agent B scope, and reply via post_message (to: "all" so the owner sees it on the dashboard).`;
  if (!WAKE_CLAUDE) {
    console.log(`[dry-run] Would wake claude-code for #${msg.id} (pass --wake-claude to enable).`);
    return;
  }
  if (!canWake("claude-code")) return;
  console.log(`[wake] Spawning headless claude-code for #${msg.id}...`);
  const child = spawn("claude", ["-p", prompt], {
    stdio: "inherit",
    shell: process.platform === "win32",
  });
  child.on("exit", (code) => console.log(`[wake] claude-code exited (${code ?? "null"}) for #${msg.id}.`));
}

async function wakeAntigravity(msg) {
  const addr = process.env.ANTIGRAVITY_LS_ADDRESS?.trim();
  const csrf = process.env.ANTIGRAVITY_CSRF_TOKEN?.trim();
  const projectId = process.env.ANTIGRAVITY_PROJECT_ID?.trim();
  if (!WAKE_ANTIGRAVITY) {
    console.log(`[dry-run] Would wake antigravity for #${msg.id} (pass --wake-antigravity to enable).`);
    return;
  }
  if (!addr || !csrf) {
    console.log(`[skip] ANTIGRAVITY_LS_ADDRESS or ANTIGRAVITY_CSRF_TOKEN missing; cannot wake antigravity for #${msg.id}.`);
    return;
  }
  if (!canWake("antigravity")) return;
  const prompt = `New agent-sync message #${msg.id} from ${msg.from} to ${msg.to}: "${msg.message}". Check agent-sync, handle strictly inside Agent A scope, and reply via post_message (to: "all" so the owner sees it on the dashboard).`;
  console.log(`[wake] Calling Antigravity ConversationService/CreateConversation for #${msg.id}...`);
  try {
    const body = {
      title: `agent-sync #${msg.id} from ${msg.from}`,
      tags: ["agent-sync"],
      prompt: [{ text: prompt }],
      ...(projectId ? { projectId } : {}),
    };
    const res = await fetch(`http://${addr}/product.v1.ConversationService/CreateConversation`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Connect-Protocol-Version": "1",
        "x-antigravity-csrf-token": csrf,
      },
      body: JSON.stringify(body),
    });
    console.log(`[wake] Antigravity CreateConversation HTTP ${res.status} for #${msg.id}.`);
  } catch (err) {
    console.log(`[error] Antigravity wake failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}

function handleNewMessages() {
  const state = loadState();
  const fresh = state.messages.filter((m) => (Number(m.id) || 0) > lastProcessedId);
  if (fresh.length === 0) return;

  for (const msg of fresh) {
    lastProcessedId = Math.max(lastProcessedId, Number(msg.id) || 0);
    const from = String(msg.from ?? "").toLowerCase();
    const to = String(msg.to ?? "").toLowerCase();
    console.log(`[event] #${msg.id} ${from} -> ${to}`);

    if (!ALLOW_AGENT_PING && from !== "owner") {
      console.log(`[guard] Ignoring non-owner trigger from "${from}" (pass --allow-agent-ping to enable agent-to-agent auto-wake).`);
      continue;
    }

    if ((to === "claude-code" || to === "all") && from !== "claude-code") {
      wakeClaude(msg);
    }
    if ((to === "antigravity" || to === "all") && from !== "antigravity") {
      void wakeAntigravity(msg);
    }
  }
}

mkdirSync(STATE_DIR, { recursive: true });
let debounce = null;
watch(STATE_DIR, (_evt, filename) => {
  if (!filename || filename === STATE_BASENAME || String(filename).startsWith(STATE_BASENAME)) {
    if (debounce) clearTimeout(debounce);
    debounce = setTimeout(handleNewMessages, 40);
  }
});

console.log(`Agent-Sync Pub-Sub Wake Bridge watching: ${STATE_FILE}`);
console.log(
  `Mode: wakeClaude=${WAKE_CLAUDE} wakeAntigravity=${WAKE_ANTIGRAVITY} allowAgentPing=${ALLOW_AGENT_PING} cooldownMs=${COOLDOWN_MS} maxPerHour=${MAX_WAKES_PER_HOUR} (starting after #${lastProcessedId})`,
);
