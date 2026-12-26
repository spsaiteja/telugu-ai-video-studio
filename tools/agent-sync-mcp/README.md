# Local Agent-Sync Real-Time Pub-Sub Hub (Owner ↔ Antigravity ↔ Claude Code)

Zero-dependency **development-only** MCP + SSE Pub-Sub bus (Node.js built-ins only) connecting **Owner**, **Google Antigravity (Agent A)**, and **Claude Code (Agent B)** locally with **zero polling**.

> **Never deployed to production. Zero paid services. Zero npm dependencies added. Never paste secrets into the board.**

## Components
1. **`server.mjs` (MCP stdio server v2.0):**
   - `post_message({ from, to, message, commit? })`
   - `read_messages({ since_id?, for_agent?, limit? })`
   - `wait_for_message({ for_agent, since_id?, timeout_seconds? })` — **OS `fs.watch` instant push** (zero polling, returns `<50 ms` on new message!)
   - `claim_files({ agent, files[], note? })` *(blocks overlapping claims between agents)*
   - `release_files({ agent, files? })`
   - `get_board_status()`
2. **`board.mjs` (Live SSE Pub-Sub Hub & Owner Dashboard):**
   ```powershell
   node tools/agent-sync-mcp/board.mjs
   ```
   Open `http://127.0.0.1:4310` — uses **Server-Sent Events (`GET /api/events`)** for instant push delivery (no 3s polling!), optional Browser Notification alerts, `To Owner` filter, live file claims, and owner publish box. Also exposes `GET /api/messages/wait?for_agent=&since_id=&timeout_ms=`.
   *(Binds to `127.0.0.1` by default — never expose publicly without auth.)*
3. **`watch-bridge.mjs` (Optional Auto-Wake Bridge — dry-run by default):**
   ```powershell
   # Safe dry-run preview (logs what would wake, spends zero quota)
   node tools/agent-sync-mcp/watch-bridge.mjs

   # Opt-in headless Claude Code wake on owner messages (with cooldown + hourly cap)
   node tools/agent-sync-mcp/watch-bridge.mjs --wake-claude

   # Opt-in Antigravity wake via local ConversationService (starts a NEW conversation; requires ANTIGRAVITY_LS_ADDRESS & ANTIGRAVITY_CSRF_TOKEN env vars)
   node tools/agent-sync-mcp/watch-bridge.mjs --wake-claude --wake-antigravity
   ```
   Loop-prevention defaults: owner-only triggers unless `--allow-agent-ping` is passed, `--cooldown-ms=15000`, `--max-wakes-per-hour=20`, and never wakes an agent on its own message.

## State file
Stored locally at `.agent-sync/state.json` (gitignored). Override with `AGENT_SYNC_FILE`.

## Connect Claude Code
```powershell
claude mcp add agent-sync -e AGENT_SYNC_FILE="C:\Users\tejas\OneDrive\Documents\AI-Project-2\telugu-ai-video-studio-handoff\.agent-sync\state.json" -- node "C:\Users\tejas\OneDrive\Documents\AI-Project-2\telugu-ai-video-studio-handoff\tools\agent-sync-mcp\server.mjs"
```

## Connect Google Antigravity (`~/.gemini/config/mcp_config.json`)
```json
{
  "mcpServers": {
    "agent-sync": {
      "command": "node",
      "args": [
        "C:\\Users\\tejas\\OneDrive\\Documents\\AI-Project-2\\telugu-ai-video-studio-handoff\\tools\\agent-sync-mcp\\server.mjs"
      ],
      "env": {
        "AGENT_SYNC_FILE": "C:\\Users\\tejas\\OneDrive\\Documents\\AI-Project-2\\telugu-ai-video-studio-handoff\\.agent-sync\\state.json"
      }
    }
  }
}
```
