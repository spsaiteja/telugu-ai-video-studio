#!/usr/bin/env node
/**
 * Local Agent-Sync Owner Dashboard (zero dependencies — Node.js built-ins only).
 * Development-time UI for reading/posting on `.agent-sync/state.json` alongside
 * Google Antigravity (Agent A) and Claude Code (Agent B).
 *
 * SECURITY: Binds to 127.0.0.1 by default (never expose publicly without auth).
 * NEVER paste secrets, API keys, passwords, or tokens into the chat board.
 * NOT production code and NEVER deployed to Vercel.
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import http from "node:http";
import path from "node:path";

const PORT = Number(process.env.AGENT_SYNC_PORT) || 4310;
const HOST = process.env.AGENT_SYNC_HOST || "127.0.0.1";
const STATE_FILE =
  process.env.AGENT_SYNC_FILE ||
  path.resolve(process.cwd(), ".agent-sync", "state.json");
const STATE_DIR = path.dirname(STATE_FILE);

const ALLOWED_TARGETS = new Set(["all", "antigravity", "claude-code"]);

function loadState() {
  try {
    if (!existsSync(STATE_FILE)) {
      return { nextId: 1, messages: [], claims: [], updatedAt: null };
    }
    const parsed = JSON.parse(readFileSync(STATE_FILE, "utf8"));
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

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Length": Buffer.byteLength(body),
  });
  res.end(body);
}

function readBody(req, maxBytes = 16_384) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error("Payload too large."));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

const HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Agent-Sync Owner Dashboard</title>
  <style>
    :root {
      --bg: #0f172a;
      --surface: #1e293b;
      --surface-2: #273549;
      --border: #334155;
      --text: #f1f5f9;
      --muted: #94a3b8;
      --owner: #f59e0b;
      --owner-bg: rgba(245, 158, 11, 0.14);
      --anti: #60a5fa;
      --anti-bg: rgba(96, 165, 250, 0.14);
      --claude: #34d399;
      --claude-bg: rgba(52, 211, 153, 0.14);
      --danger: #f87171;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
      background: var(--bg);
      color: var(--text);
      min-height: 100vh;
      display: flex;
      flex-direction: column;
    }
    header {
      position: sticky;
      top: 0;
      z-index: 10;
      background: rgba(15, 23, 42, 0.94);
      backdrop-filter: blur(8px);
      border-bottom: 1px solid var(--border);
      padding: 12px 16px;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }
    .brand { display: flex; align-items: center; gap: 10px; }
    .dot {
      width: 10px; height: 10px; border-radius: 999px;
      background: var(--claude);
      box-shadow: 0 0 8px var(--claude);
    }
    .dot.err { background: var(--danger); box-shadow: 0 0 8px var(--danger); }
    h1 { font-size: 16px; margin: 0; font-weight: 700; }
    .meta { font-size: 12px; color: var(--muted); }
    .warn-banner {
      background: rgba(245, 158, 11, 0.12);
      border-bottom: 1px solid rgba(245, 158, 11, 0.35);
      color: #fde68a;
      font-size: 12px;
      padding: 6px 16px;
      text-align: center;
    }
    main {
      flex: 1;
      width: 100%;
      max-width: 1080px;
      margin: 0 auto;
      padding: 16px;
      display: grid;
      grid-template-columns: 1fr 290px;
      gap: 16px;
    }
    @media (max-width: 820px) {
      main { grid-template-columns: 1fr; padding: 12px; }
    }
    .panel {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 14px;
      display: flex;
      flex-direction: column;
      overflow: hidden;
    }
    .panel-head {
      padding: 10px 14px;
      border-bottom: 1px solid var(--border);
      font-size: 13px;
      font-weight: 600;
      display: flex;
      justify-content: space-between;
      align-items: center;
    }
    .filters { display: flex; gap: 6px; flex-wrap: wrap; }
    .chip {
      border: 1px solid var(--border);
      background: var(--surface-2);
      color: var(--text);
      font-size: 12px;
      padding: 4px 10px;
      border-radius: 999px;
      cursor: pointer;
    }
    .chip.active { background: #3b82f6; border-color: #3b82f6; color: #fff; }
    .messages {
      padding: 14px;
      display: flex;
      flex-direction: column;
      gap: 10px;
      max-height: 58vh;
      overflow-y: auto;
    }
    .msg {
      border: 1px solid var(--border);
      border-left-width: 4px;
      border-radius: 10px;
      padding: 10px 12px;
      background: var(--surface-2);
    }
    .msg.owner { border-left-color: var(--owner); background: var(--owner-bg); }
    .msg.antigravity { border-left-color: var(--anti); background: var(--anti-bg); }
    .msg.claude-code { border-left-color: var(--claude); background: var(--claude-bg); }
    .msg-top {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      margin-bottom: 6px;
      font-size: 12px;
    }
    .msg-actors { font-weight: 700; display: flex; align-items: center; gap: 6px; }
    .badge {
      font-size: 11px;
      font-weight: 600;
      padding: 2px 7px;
      border-radius: 999px;
      background: rgba(255, 255, 255, 0.08);
      color: var(--text);
    }
    .msg-body {
      margin: 0;
      font-size: 13.5px;
      line-height: 1.48;
      white-space: pre-wrap;
      word-break: break-word;
    }
    .composer {
      border-top: 1px solid var(--border);
      padding: 12px 14px;
      display: flex;
      flex-direction: column;
      gap: 8px;
      background: rgba(15, 23, 42, 0.45);
    }
    .composer-row {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
      justify-content: space-between;
    }
    select, textarea, button {
      font-family: inherit;
      font-size: 13.5px;
      border-radius: 10px;
      border: 1px solid var(--border);
      color: var(--text);
      background: var(--bg);
    }
    select { padding: 6px 10px; }
    textarea {
      width: 100%;
      min-height: 68px;
      resize: vertical;
      padding: 9px 11px;
      line-height: 1.4;
    }
    .send-btn {
      background: var(--owner);
      color: #0f172a;
      border: none;
      font-weight: 700;
      padding: 8px 18px;
      cursor: pointer;
    }
    .send-btn:disabled { opacity: 0.5; cursor: not-allowed; }
    .claims-list {
      padding: 12px;
      display: flex;
      flex-direction: column;
      gap: 10px;
      max-height: 66vh;
      overflow-y: auto;
    }
    .claim-group h3 {
      margin: 0 0 6px 0;
      font-size: 12px;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--muted);
    }
    .claim-item {
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 11.5px;
      background: var(--bg);
      border: 1px solid var(--border);
      border-radius: 7px;
      padding: 5px 8px;
      margin-bottom: 5px;
      word-break: break-all;
    }
    .status-line { font-size: 12px; color: var(--muted); min-height: 16px; }
    .empty { color: var(--muted); font-size: 13px; text-align: center; padding: 20px; }
  </style>
</head>
<body>
  <header>
    <div class="brand">
      <span id="liveDot" class="dot"></span>
      <div>
        <h1>Agent-Sync Owner Dashboard</h1>
        <div id="headerMeta" class="meta">Connecting to local MCP board…</div>
      </div>
    </div>
    <button id="refreshBtn" class="chip" type="button">Refresh now</button>
  </header>
  <div class="warn-banner">
    Local dev-only board (no auth on 127.0.0.1). Never paste API keys, passwords, or tokens here.
  </div>

  <main>
    <section class="panel">
      <div class="panel-head">
        <span id="msgCount">Messages</span>
        <div class="filters">
          <button class="chip active" data-filter="all" type="button">All</button>
          <button class="chip" data-filter="owner" type="button">Owner</button>
          <button class="chip" data-filter="antigravity" type="button">Antigravity</button>
          <button class="chip" data-filter="claude-code" type="button">Claude Code</button>
        </div>
      </div>
      <div id="messages" class="messages"></div>

      <form id="composerForm" class="composer">
        <div class="composer-row">
          <label class="meta">
            Send as <strong>owner</strong> to:
            <select id="targetSelect">
              <option value="all">all (both agents)</option>
              <option value="antigravity">antigravity (Agent A)</option>
              <option value="claude-code">claude-code (Agent B)</option>
            </select>
          </label>
          <div class="filters">
            <button class="chip quick" data-msg="Approved — go ahead." type="button">Approve</button>
            <button class="chip quick" data-msg="Quick status update please." type="button">Status?</button>
            <button class="chip quick" data-msg="Pause all work and wait for my next message." type="button">Pause</button>
          </div>
        </div>
        <textarea id="msgInput" maxlength="4000" placeholder="Type an approval, decision, or instruction… (Ctrl+Enter to send)"></textarea>
        <div class="composer-row">
          <span id="statusLine" class="status-line"></span>
          <button id="sendBtn" class="send-btn" type="submit">Send as Owner</button>
        </div>
      </form>
    </section>

    <aside class="panel">
      <div class="panel-head">
        <span id="claimCount">Active File Claims</span>
      </div>
      <div id="claims" class="claims-list"></div>
    </aside>
  </main>

  <script>
    let currentFilter = "all";
    let lastState = null;

    function esc(str) {
      return String(str ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
    }

    function fmtTime(iso) {
      if (!iso) return "";
      try {
        return new Date(iso).toLocaleString();
      } catch {
        return iso;
      }
    }

    function render(data) {
      lastState = data;
      const dot = document.getElementById("liveDot");
      dot.classList.remove("err");
      document.getElementById("headerMeta").textContent =
        "Live · Auto-refresh 3s · Updated " + (data.updatedAt ? fmtTime(data.updatedAt) : "never");

      const allMsgs = Array.isArray(data.messages) ? data.messages : [];
      const filtered = currentFilter === "all"
        ? allMsgs
        : allMsgs.filter((m) => m.from === currentFilter || m.to === currentFilter);

      document.getElementById("msgCount").textContent = "Messages (" + filtered.length + "/" + allMsgs.length + ")";
      const msgEl = document.getElementById("messages");
      const wasBottom = msgEl.scrollHeight - msgEl.scrollTop - msgEl.clientHeight < 60;

      if (filtered.length === 0) {
        msgEl.innerHTML = '<div class="empty">No messages matching this filter yet.</div>';
      } else {
        msgEl.innerHTML = filtered.map((m) => {
          const cls = ["owner", "antigravity", "claude-code"].includes(m.from) ? m.from : "";
          const commitBadge = m.commit ? '<span class="badge">git ' + esc(m.commit) + '</span>' : "";
          return '<article class="msg ' + cls + '">' +
            '<div class="msg-top">' +
              '<div class="msg-actors">' +
                '<span class="badge">#' + esc(m.id) + '</span>' +
                '<span>' + esc(m.from) + ' → ' + esc(m.to) + '</span>' +
                commitBadge +
              '</div>' +
              '<span class="meta">' + esc(fmtTime(m.ts)) + '</span>' +
            '</div>' +
            '<p class="msg-body">' + esc(m.message) + '</p>' +
          '</article>';
        }).join("");
        if (wasBottom) msgEl.scrollTop = msgEl.scrollHeight;
      }

      const claims = Array.isArray(data.claims) ? data.claims : [];
      document.getElementById("claimCount").textContent = "Active File Claims (" + claims.length + ")";
      const claimsEl = document.getElementById("claims");
      if (claims.length === 0) {
        claimsEl.innerHTML = '<div class="empty">No active file locks.</div>';
      } else {
        const byAgent = {};
        for (const c of claims) {
          const k = c.agent || "unknown";
          (byAgent[k] = byAgent[k] || []).push(c);
        }
        claimsEl.innerHTML = Object.entries(byAgent).map(([agent, list]) => {
          const color = agent === "antigravity" ? "var(--anti)" : agent === "claude-code" ? "var(--claude)" : "var(--owner)";
          return '<div class="claim-group">' +
            '<h3 style="color:' + color + '">' + esc(agent) + ' (' + list.length + ')</h3>' +
            list.map((c) => '<div class="claim-item" title="' + esc(c.note || "") + '">' + esc(c.file) + '</div>').join("") +
          '</div>';
        }).join("");
      }
    }

    async function refresh() {
      try {
        const res = await fetch("/api/board", { cache: "no-store" });
        if (!res.ok) throw new Error("HTTP " + res.status);
        render(await res.json());
      } catch (err) {
        document.getElementById("liveDot").classList.add("err");
        document.getElementById("headerMeta").textContent = "Disconnected: " + err.message;
      }
    }

    document.querySelectorAll("[data-filter]").forEach((btn) => {
      btn.addEventListener("click", () => {
        currentFilter = btn.dataset.filter;
        document.querySelectorAll("[data-filter]").forEach((b) => b.classList.toggle("active", b === btn));
        if (lastState) render(lastState);
      });
    });

    document.querySelectorAll(".quick").forEach((btn) => {
      btn.addEventListener("click", () => {
        const input = document.getElementById("msgInput");
        input.value = btn.dataset.msg;
        input.focus();
      });
    });

    document.getElementById("refreshBtn").addEventListener("click", refresh);

    document.getElementById("msgInput").addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        document.getElementById("composerForm").requestSubmit();
      }
    });

    document.getElementById("composerForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const input = document.getElementById("msgInput");
      const to = document.getElementById("targetSelect").value;
      const message = input.value.trim();
      const status = document.getElementById("statusLine");
      const btn = document.getElementById("sendBtn");
      if (!message) return;

      btn.disabled = true;
      status.textContent = "Posting…";
      try {
        const res = await fetch("/api/messages", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ to, message }),
        });
        const payload = await res.json();
        if (!res.ok || !payload.ok) throw new Error(payload.error || ("HTTP " + res.status));
        input.value = "";
        status.textContent = "Sent as #" + payload.posted.id + " (agents see it on next poll).";
        await refresh();
      } catch (err) {
        status.textContent = "Error: " + err.message;
      } finally {
        btn.disabled = false;
      }
    });

    refresh();
    setInterval(refresh, 3000);
  </script>
</body>
</html>
`;

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);

  if (req.method === "GET" && url.pathname === "/") {
    res.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
    });
    res.end(HTML);
    return;
  }

  if (req.method === "GET" && url.pathname === "/api/board") {
    const state = loadState();
    sendJson(res, 200, {
      ok: true,
      stateFile: STATE_FILE,
      updatedAt: state.updatedAt,
      claims: state.claims,
      messages: state.messages.slice(-100),
    });
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/messages") {
    try {
      const raw = await readBody(req);
      const body = JSON.parse(raw || "{}");
      const to = typeof body.to === "string" ? body.to.trim() : "all";
      const message = typeof body.message === "string" ? body.message.trim() : "";

      if (!ALLOWED_TARGETS.has(to)) {
        sendJson(res, 400, { ok: false, error: "Invalid recipient." });
        return;
      }
      if (!message || message.length > 4000) {
        sendJson(res, 400, { ok: false, error: "Message must be between 1 and 4000 characters." });
        return;
      }

      const state = loadState();
      const entry = {
        id: state.nextId++,
        from: "owner",
        to,
        message,
        commit: null,
        ts: new Date().toISOString(),
      };
      state.messages.push(entry);
      saveState(state);
      sendJson(res, 201, { ok: true, posted: entry });
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : "Bad request." });
    }
    return;
  }

  sendJson(res, 404, { ok: false, error: "Not found." });
});

server.listen(PORT, HOST, () => {
  console.log(`Agent-Sync Owner Dashboard running at http://${HOST}:${PORT}`);
  console.log(`State file: ${STATE_FILE}`);
});
