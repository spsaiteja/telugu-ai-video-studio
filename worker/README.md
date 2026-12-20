# Cloud-only Python worker (`worker/`)

**Boundary:** The Python worker runs **exclusively inside a non-persistent cloud Sandbox** (starting in Phase 1/2). Nothing in `worker/` may be run as production compute on the owner's laptop.

Phase 0 contains only this placeholder. Heavy rendering/TTS/AI dependencies are intentionally **not** installed yet.

Owner decisions governing future worker implementation:
- **OQ-03:** Least-privilege RPC + short-lived signed job token + presigned storage URLs. Do NOT pass `SUPABASE_SERVICE_ROLE_KEY` into the Sandbox worker.
- **OQ-09:** `STORAGE_BACKEND=supabase` for MVP (replaceable adapter; no Cloudflare R2 card required).
- **OQ-10:** Always launch Sandboxes with `persistent: false`; read active snapshot ID from database `app_flags`.
- **NEW-01:** Track both daily provider limits and monthly Sandbox CPU budget (`cpu_seconds`).
