# VIDEO_PIPELINE.md

Output: MP4, H.264 (yuv420p, +faststart) + AAC 128k, 720×1280, 24 fps, 15–30 s. Runs only inside the Sandbox worker.

## 1. Stages and contracts

| # | Stage | Input | Output (stored in `job_stages.output` + R2) | Provider |
|---|---|---|---|---|
| 1 | story | idea, characters, scene_count, target_seconds | `story` text (Telugu) | LLM |
| 2 | script | story | `script.json` (validated) | LLM (can be same call as 1: one call returning script directly — preferred, saves quota) |
| 3 | backgrounds | scene.background_prompt | `bg_{idx}.png` 720×1280 | ImageProvider → fallback preset |
| 4 | tts | each line | `line_{scene}_{n}.wav` (22.05/24 kHz mono) | TtsProvider + pitch/speed per character |
| 5 | timing | WAVs | `timeline.json` (per-line start/end ms, mouth envelope) | numpy RMS |
| 6 | compose | timeline, assets | `frames` piped to FFmpeg (no PNG dump) → silent `video_raw.mp4` | Pillow |
| 7 | mux | raw video, audio mix, ASS | `final.mp4` | FFmpeg |
| 8 | upload | final.mp4 | `media_assets` row, `output_asset_id` | R2 |

Stages 1+2 merged into one LLM call by default (`stage story` stores both). Keep rows for both for resumability.

## 2. Script JSON schema (validate with zod in Next.js and `jsonschema`/pydantic in worker)

```json
{
  "title_te": "string ≤60",
  "scenes": [
    {
      "idx": 0,
      "background_prompt": "English, ≤200 chars, no people, no text, flat cartoon style",
      "lines": [
        {"character": "banti|chitti|thatha|ammamma", "text_te": "Telugu ≤90 chars", "emotion": "neutral|happy|angry|surprised"}
      ]
    }
  ]
}
```
Rules: scenes = requested count; 1–3 lines per scene; total spoken text fits target length (≈ 12–14 Telugu chars/s heuristic, then verified with real TTS durations); only selected characters; family-friendly; comedic beat in last scene; no real people, no brands. Gemini call uses structured-output/JSON mode; on invalid JSON retry twice with the validation error appended.

## 3. Timing
- Scene duration = max(sum(line audio) + 0.4 s padding, 3.0 s); total clipped to ≤30 s (if over: drop last line, re-time; if still over → fail with message).
- Mouth envelope: RMS per 80 ms window of each WAV; `open` if RMS > 0.25 × max RMS.

## 4. Compositor (Pillow)
Canvas 720×1280, RGB. Per frame t:
1. Background (cover-fit), slow camera push: scale 1.00→1.06 over scene (use `Image.resize` with BICUBIC on a pre-scaled larger background; crop).
2. Characters: 1–2 per scene at fixed slots (left x≈0.28W, right x≈0.72W, feet baseline y≈0.82H, height ≈ 38% H). Entry: slide-in 400 ms ease-out. Idle: vertical bob ±6 px, 1.5 Hz. Blink: swap to `blink` expression for 120 ms every 3–4 s if pack has it (else skip). Speaking: choose mouth open/closed from envelope; speaker bobs slightly larger; non-speaker dims 10%.
3. Transition: 300 ms crossfade or wipe between scenes.
4. Subtitles are NOT drawn here (ASS in mux) unless fallback mode.
Pre-load and cache all PNGs; pre-composite static background per scene; write raw RGB bytes to FFmpeg stdin:
```
ffmpeg -y -f rawvideo -pix_fmt rgb24 -s 720x1280 -r 24 -i - -an \
  -c:v libx264 -preset veryfast -crf 23 -pix_fmt yuv420p video_raw.mp4
```
CPU target: ≤3 CPU-min for 20 s. Measure and log `cpu_seconds_est` via `time.process_time()` + child usage.

## 5. Audio
Concatenate line WAVs with scene-aligned offsets (`adelay`), 0.15 s gaps, loudnorm (`loudnorm=I=-16:TP=-1.5:LRA=11`), optional low-volume royalty-free music (Phase 8, only CC0 files stored in repo).

## 6. Subtitles (Telugu)
Generate `subs.ass` per line from timeline: font `Noto Sans Telugu` (bundled in snapshot at `/usr/share/fonts/...` and in repo `assets/fonts/`), size 54, white fill, black outline 4, bottom margin 180, max ~24 chars/line (wrap at spaces). Burn in:
```
ffmpeg -i video_raw.mp4 -i mix.wav -vf "ass=subs.ass:fontsdir=assets/fonts" \
  -c:v libx264 -preset veryfast -crf 23 -pix_fmt yuv420p -c:a aac -b:a 128k -movflags +faststart final.mp4
```
Check: FFmpeg built with libass (the johnvansickle static build includes libass + harfbuzz — VERIFY with `ffmpeg -filters | grep ass`). Telugu conjuncts must render joined: test string "క్ష్మ, స్త్రీ, శ్రీ" rendered to PNG and compared visually (AC-POC-5). Fallback (if shaping fails): render each caption with Pillow+`raqm` (libraqm) or draw via a headless text-shaping tool into transparent PNG and `overlay` with `enable='between(t,a,b)'`.

Also export `subs.srt`/`.vtt` for the player (optional soft captions).

## 7. Character packs
Per character folder `assets/characters/<slug>/`: `{neutral,happy,angry,surprised}_{closed,open}.png`, transparent, 1024 px tall, feet at bottom, same canvas size per character; `blink.png` optional. Minimum viable pack for POC: `neutral_closed`, `neutral_open`, `happy_closed`, `happy_open` for Banti and Thatha. Created by the owner/wife (Canva) or generated once with an image model offline from the app and manually approved; never regenerated per job. Pack validation script `worker/tools/validate_pack.py`.

## 8. Cloud-only POC (exact)
Fixed test input (no LLM needed for P1/P4): `worker/fixtures/poc_script.json` with Banti + Thatha, 3 scenes. Order: P1 sandbox smoke → P4 compose using fixture and Piper → P2 swap fixture for Gemini output → P5 job/UI. Everything executes by clicking buttons on the deployed Vercel site (`/admin/poc` page triggers the job). No local rendering.

## 9. Idempotency & resume
Each stage writes outputs to R2 under deterministic keys then sets `done`. On resume the worker downloads needed prior outputs from R2 (small) and continues. Intermediates are deleted after `succeeded` (keep final.mp4 + subs).

## 10. Extensibility to AI video
Add stage variant `animate_scene` (image→video provider) that replaces `compose` per scene; the timeline and mux remain. Interface `SceneAnimator.animate(scene) -> mp4_clip`; default `PillowAnimator`.
