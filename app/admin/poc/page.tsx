"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

interface PocStage {
  stage: string;
  status: string;
  ms: number;
}

interface PocRunResponse {
  ok: boolean;
  job_id?: string;
  source?: string;
  title_te?: string;
  signed_url?: string;
  mp4_bytes?: number;
  duration_ms?: number;
  scene_count?: number;
  line_count?: number;
  total_frames?: number;
  cpu_seconds_est?: number;
  peak_rss_kb?: number;
  cold_start_ms?: number;
  render_wall_ms?: number;
  total_wall_ms?: number;
  stages?: PocStage[];
  ffprobe?: Record<string, unknown>;
  attribution_note?: string;
  db_warning?: string | null;
  error?: string;
}

export default function AdminPocVideoPage() {
  const [token, setToken] = useState("");
  const [mode, setMode] = useState<"fixture" | "auto_llm">("fixture");
  const [idea, setIdea] = useState("తాత కళ్లద్దాలు మర్చిపోయి ఇల్లంతా వెతుకుతాడు");
  const [providers, setProviders] = useState({ fixture: true, gemini: false, groq: false });
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<PocRunResponse | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/admin/poc/run")
      .then((r) => r.json())
      .then((d: { providers_configured?: { fixture: boolean; gemini: boolean; groq: boolean } }) => {
        if (d.providers_configured) setProviders(d.providers_configured);
      })
      .catch(() => {});
  }, []);

  async function runPoc() {
    setBusy(true);
    setErrorMsg(null);
    setResult(null);
    try {
      const res = await fetch("/api/admin/poc/run", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token.trim()}`,
        },
        body: JSON.stringify({
          mode,
          ...(mode !== "fixture" ? { idea } : {}),
        }),
      });
      const data = (await res.json()) as PocRunResponse;
      if (!res.ok || !data.ok) {
        setErrorMsg(data.error ?? `HTTP ${res.status}`);
        return;
      }
      setResult(data);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Network error");
    } finally {
      setBusy(false);
    }
  }

  const hasAnyLlm = providers.gemini || providers.groq;

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-2xl flex-col gap-5 px-4 py-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <span
            className="inline-block rounded-full px-3 py-1 text-base font-semibold"
            style={{ backgroundColor: "var(--primary-soft)", color: "var(--primary)" }}
          >
            Phase 2 · Cloud POC Video
          </span>
          <h1 className="mt-1 text-2xl font-bold">Banti &amp; Thatha Motion-Comic POC</h1>
        </div>
        <div className="flex gap-2">
          <Link
            href="/admin/poc/smoke"
            className="inline-flex min-h-12 items-center rounded-xl border px-3 text-base font-semibold"
            style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}
          >
            Smoke
          </Link>
          <Link
            href="/admin/tts-bakeoff"
            className="inline-flex min-h-12 items-center rounded-xl border px-3 text-base font-semibold"
            style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}
          >
            TTS
          </Link>
        </div>
      </header>

      <section
        className="space-y-4 rounded-2xl border p-4"
        style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}
      >
        <p className="text-base" style={{ color: "var(--text-muted)" }}>
          Generates a real 3-scene 720×1280 24 fps Telugu motion-comic MP4 (Banti + Thatha,
          slide-in, bob, lip-sync mouth flap, crossfades, Piper Telugu voices, burned-in subtitles)
          entirely inside the non-persistent cloud Sandbox.
        </p>

        <label className="block space-y-1 text-base font-semibold">
          <span>Admin POC Token (memory only)</span>
          <input
            type="password"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder="Paste ADMIN_POC_TOKEN"
            className="min-h-12 w-full rounded-xl border px-3 text-base"
            style={{ backgroundColor: "var(--bg)", borderColor: "var(--border)" }}
          />
        </label>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setMode("fixture")}
            className="min-h-12 rounded-xl border px-4 text-base font-semibold"
            style={
              mode === "fixture"
                ? { backgroundColor: "var(--primary-soft)", borderColor: "var(--primary)", color: "var(--primary)" }
                : { backgroundColor: "var(--surface-muted)", borderColor: "var(--border)" }
            }
          >
            Fixture Story (No LLM key needed)
          </button>
          <button
            type="button"
            onClick={() => setMode("auto_llm")}
            className="min-h-12 rounded-xl border px-4 text-base font-semibold"
            style={
              mode === "auto_llm"
                ? { backgroundColor: "var(--primary-soft)", borderColor: "var(--primary)", color: "var(--primary)" }
                : { backgroundColor: "var(--surface-muted)", borderColor: "var(--border)" }
            }
          >
            Custom Idea (Gemini / Groq free)
          </button>
        </div>

        {mode === "auto_llm" && (
          <div className="space-y-2">
            <label className="block space-y-1 text-base font-semibold">
              <span>Story Idea (Telugu or English, ≤500 chars)</span>
              <textarea
                value={idea}
                onChange={(e) => setIdea(e.target.value)}
                maxLength={500}
                rows={3}
                className="w-full rounded-xl border p-3 text-base"
                style={{ backgroundColor: "var(--bg)", borderColor: "var(--border)" }}
              />
            </label>
            <p className="text-sm" style={{ color: "var(--text-muted)" }}>
              Keys configured — Gemini: {providers.gemini ? "YES" : "NO"} · Groq:{" "}
              {providers.groq ? "YES" : "NO"}
              {!hasAnyLlm && " (Add GEMINI_API_KEY or GROQ_API_KEY in Vercel to enable custom ideas.)"}
            </p>
          </div>
        )}

        <button
          type="button"
          disabled={!token.trim() || busy || (mode === "auto_llm" && !hasAnyLlm)}
          onClick={() => void runPoc()}
          className="min-h-12 w-full rounded-xl px-4 text-base font-bold text-white disabled:opacity-50"
          style={{ backgroundColor: "var(--primary)" }}
        >
          {busy ? "Rendering 3-scene video in cloud (~30–60 s)..." : "Run POC Video"}
        </button>

        {errorMsg && (
          <p
            className="rounded-xl p-3 text-base font-semibold"
            style={{ backgroundColor: "var(--warn-bg)", color: "var(--warn-text)" }}
          >
            {errorMsg}
          </p>
        )}
      </section>

      {result && result.ok && (
        <section
          className="space-y-4 rounded-2xl border p-4 text-base"
          style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xl font-bold">{result.title_te}</h2>
            <span
              className="rounded-full px-3 py-1 text-sm font-semibold"
              style={{ backgroundColor: "var(--ok-bg)", color: "var(--ok-text)" }}
            >
              {((result.duration_ms ?? 0) / 1000).toFixed(1)} s ·{" "}
              {Math.round((result.mp4_bytes ?? 0) / 1024)} KB · {result.cpu_seconds_est} CPU-s
            </span>
          </div>

          {result.signed_url && (
            <div className="space-y-3">
              <video
                controls
                playsInline
                className="mx-auto max-h-[540px] w-auto rounded-2xl border shadow-sm"
                style={{ borderColor: "var(--border)" }}
                src={result.signed_url}
              />
              <a
                href={result.signed_url}
                download={`${result.job_id ?? "poc"}.mp4`}
                className="inline-flex min-h-12 w-full items-center justify-center rounded-xl px-4 text-base font-bold text-white"
                style={{ backgroundColor: "var(--primary)" }}
              >
                Download MP4 (signed link, valid 1 h)
              </a>
            </div>
          )}

          <p className="text-sm" style={{ color: "var(--text-muted)" }}>
            Job: <code>{result.job_id}</code> · Source: <strong>{result.source}</strong> · Scenes:{" "}
            {result.scene_count} · Lines: {result.line_count} · Frames: {result.total_frames} · Cold
            start: {result.cold_start_ms} ms · Peak RAM:{" "}
            {Math.round((result.peak_rss_kb ?? 0) / 1024)} MB
          </p>

          {result.attribution_note && (
            <p className="text-sm" style={{ color: "var(--text-muted)" }}>
              Attribution: {result.attribution_note}
            </p>
          )}

          <pre
            className="overflow-x-auto rounded-xl p-3 text-sm"
            style={{ backgroundColor: "var(--surface-muted)" }}
          >
            {JSON.stringify({ stages: result.stages, total_wall_ms: result.total_wall_ms }, null, 2)}
          </pre>
        </section>
      )}
    </main>
  );
}
