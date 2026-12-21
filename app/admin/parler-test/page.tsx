"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

interface ParlerItem {
  id: string;
  speaker: string;
  text_te: string;
  description: string;
  bytes: number;
  synth_wall_ms: number;
  signed_url: string;
}

interface ParlerResponse {
  ok: boolean;
  model?: string;
  license?: string;
  sample_rate?: number;
  timings?: {
    createMs: number;
    installMs: number;
    modelLoadMs: number;
    totalWallMs: number;
    totalCpuSeconds: number;
    peakRssKb: number;
  };
  items?: ParlerItem[];
  error?: string;
}

export default function AdminParlerTestPage() {
  const [token, setToken] = useState("");
  const [hfReady, setHfReady] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ParlerResponse | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/admin/poc/parler-test")
      .then((r) => r.json())
      .then((d: { hf_token_configured?: boolean }) => {
        setHfReady(Boolean(d.hf_token_configured));
      })
      .catch(() => setHfReady(false));
  }, []);

  async function runTest() {
    setBusy(true);
    setErrorMsg(null);
    setResult(null);
    try {
      const res = await fetch("/api/admin/poc/parler-test", {
        method: "POST",
        headers: { Authorization: `Bearer ${token.trim()}` },
      });
      const data = (await res.json()) as ParlerResponse;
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

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-2xl flex-col gap-5 px-4 py-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <span
            className="inline-block rounded-full px-3 py-1 text-base font-semibold"
            style={{ backgroundColor: "var(--primary-soft)", color: "var(--primary)" }}
          >
            Expressive TTS Test · Apache 2.0
          </span>
          <h1 className="mt-1 text-2xl font-bold">Indic Parler-TTS (2-Line Cloud Test)</h1>
        </div>
        <Link
          href="/admin/poc"
          className="inline-flex min-h-12 items-center rounded-xl border px-4 text-base font-semibold"
          style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}
        >
          ← POC Video
        </Link>
      </header>

      <section
        className="space-y-4 rounded-2xl border p-4"
        style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}
      >
        <p className="text-base" style={{ color: "var(--text-muted)" }}>
          Tests <strong>Prakash</strong> (Thatha — surprised &amp; expressive) and{" "}
          <strong>Lalitha</strong> (Banti — cheerful &amp; playful) inside a temporary 4-vCPU
          cloud Sandbox (no snapshot saved, zero impact on your Phase 1 snapshot).
        </p>

        <div
          className="rounded-xl p-3 text-sm"
          style={{
            backgroundColor: hfReady ? "var(--ok-bg)" : "var(--warn-bg)",
            color: hfReady ? "var(--ok-text)" : "var(--warn-text)",
          }}
        >
          {hfReady === null
            ? "Checking HF_TOKEN..."
            : hfReady
              ? "HF_TOKEN is configured on Vercel — ready to run!"
              : "HF_TOKEN missing on Vercel. Create a free Hugging Face Read token after clicking Agree at huggingface.co/ai4bharat/indic-parler-tts, add HF_TOKEN in Vercel Production env vars, and redeploy."}
        </div>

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

        <button
          type="button"
          disabled={!token.trim() || !hfReady || busy}
          onClick={() => void runTest()}
          className="min-h-12 w-full rounded-xl px-4 text-base font-bold text-white disabled:opacity-50"
          style={{ backgroundColor: "var(--primary)" }}
        >
          {busy ? "Installing & generating 2 expressive lines (~2–4 min)..." : "Run 2-Line Indic Parler-TTS Test"}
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
          <h2 className="text-lg font-bold">
            Results — {result.model} ({result.license})
          </h2>
          {result.items?.map((item) => (
            <div
              key={item.id}
              className="space-y-2 rounded-xl border p-3"
              style={{ backgroundColor: "var(--surface-muted)", borderColor: "var(--border)" }}
            >
              <p className="font-bold">{item.speaker}</p>
              <p className="text-base">{item.text_te}</p>
              <audio controls className="w-full" src={item.signed_url} />
              <p className="text-sm" style={{ color: "var(--text-muted)" }}>
                Synth time: {(item.synth_wall_ms / 1000).toFixed(1)} s · {Math.round(item.bytes / 1024)} KB
              </p>
            </div>
          ))}
          <pre
            className="overflow-x-auto rounded-xl p-3 text-sm"
            style={{ backgroundColor: "var(--surface-muted)" }}
          >
            {JSON.stringify(result.timings, null, 2)}
          </pre>
        </section>
      )}
    </main>
  );
}
