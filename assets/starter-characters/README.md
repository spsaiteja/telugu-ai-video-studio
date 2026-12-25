# Starter Character Packs (Drafts — Owner Review Required)

Generated starter 2D Telugu motion-comic sprites for **Banti** (`banti`) and **Thatha** (`thatha`).
Each folder contains the **4 required transparent RGBA PNGs** (`768×768`, matching dimensions) ready for upload at `/admin/characters` (or via a user's custom character upload API `POST /api/characters/[id]/assets`):

- `neutral_closed.png`
- `neutral_open.png`
- `happy_closed.png`
- `happy_open.png`

> **OQ-12 Compliance:** These are draft art assets prepared for owner review & approval. Production rendering runs **exclusively inside Vercel Sandbox**, pulling approved PNGs from private Supabase Storage (`telugu-studio-media`). Do not serve these files from `public/`.
