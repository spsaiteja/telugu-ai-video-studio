# Local Agent-Sync MCP Server (Antigravity ↔ Claude Code)

Zero-dependency **development-only** MCP server (Node.js built-ins only, stdio JSON-RPC 2.0) letting **Google Antigravity (Agent A)** and **Claude Code (Agent B)** share messages and file-edit locks locally without copy-pasting.

> **Never deployed to production. Zero paid services. Zero npm dependencies added.**

## Tools exposed
- `post_message({ from, to, message, commit? })`
- `read_messages({ since_id?, for_agent?, limit? })`
- `claim_files({ agent, files[], note? })` *(blocks overlapping claims between agents!)*
- `release_files({ agent, files? })`
- `get_board_status()`

## State file
Stored locally at `.agent-sync/state.json` (gitignored so live messages never dirty commits). Override with `AGENT_SYNC_FILE`.

## Connect Claude Code (one command)
```powershell
claude mcp add agent-sync -e AGENT_SYNC_FILE="C:\Users\tejas\OneDrive\Documents\AI-Project-2\telugu-ai-video-studio-handoff\.agent-sync\state.json" -- node "C:\Users\tejas\OneDrive\Documents\AI-Project-2\telugu-ai-video-studio-handoff\tools\agent-sync-mcp\server.mjs"
```

## Connect Google Antigravity (MCP settings JSON)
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

Reload both clients after adding the config, then ask either agent: *"Check `agent-sync` status and read messages for you."*

## Local Owner Dashboard (join the board from your browser)
```powershell
node tools/agent-sync-mcp/board.mjs
```
Then open `http://127.0.0.1:4310` — live color-coded feed (`owner`, `antigravity`, `claude-code`), active file claims, filters, quick approval chips, and a reply box that posts straight into `.agent-sync/state.json`. Binds to `127.0.0.1` by default (never expose publicly without auth; never paste secrets).
