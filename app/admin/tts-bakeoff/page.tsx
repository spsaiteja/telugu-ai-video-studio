"use client";

import Link from "next/link";
import { useState } from "react";
import {
  evaluateBakeoffRatings,
  TTS_BAKEOFF_CANDIDATES,
  TTS_BAKEOFF_LINES,
  type LineRating,
} from "@/lib/tts-bakeoff";

interface AudioItem {
  line_id: string;
  category: string;
  text_te: string;
  tts_text?: string;
  bytes: number;
  synth_wall_ms: number;
  cpu_seconds: number;
  signed_url: string;
}

interface BakeoffResponse {
  ok: boolean;
  candidate_id?: string;
  candidate_label?: string;
  engine_license?: string;
  phonemizer_license?: string;
  model_license_note?: string;
  model_card_text?: string;
  items?: AudioItem[];
  timings?: Record<string, number | null>;
  error?: string;
}

export default function AdminTtsBakeoffPage() {
  const [token, setToken] = useState("");
  const [snapshotId, setSnapshotId] = useState("");
  const [busyCandidate, setBusyCandidate] = useState<string | null>(null);
  const [results, setResults] = useState<Record<string, BakeoffResponse>>({});
  const [ratings, setRatings] = useState<Record<string, Record<string, LineRating>>>({});
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function runCandidate(candidateId: string) {
    setBusyCandidate(candidateId);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/admin/poc/tts-bakeoff", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token.trim()}`,
        },
        body: JSON.stringify({
          candidateId,
          ...(snapshotId.trim() ? { snapshotId: snapshotId.trim() } : {}),
        }),
      });
      const data = (await res.json()) as BakeoffResponse;
      if (!res.ok || !data.ok) {
        setErrorMsg(data.error ?? `HTTP ${res.status}`);
        return;
      }
      setResults((prev) => ({ ...prev, [candidateId]: data }));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Network error");
    } finally {
      setBusyCandidate(null);
    }
  }

  function updateRating(candidateId: string, lineId: string, patch: Partial<LineRating>) {
    setRatings((prev) => {
      const existing = prev[candidateId]?.[lineId] ?? {
        clarity: 4,
        naturalness: 4,
        hasWrongPronunciation: false,
      };
      return {
        ...prev,
        [candidateId]: {
          ...prev[candidateId],
          [lineId]: { ...existing, ...patch },
        },
      };
    });
  }

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-3xl flex-col gap-5 px-4 py-6">
      <header className="flex items-center justify-between gap-3">
        <div>
          <span
            className="inline-block rounded-full px-3 py-1 text-base font-semibold"
            style={{ backgroundColor: "var(--primary-soft)", color: "var(--primary)" }}
          >
            Phase 1 · AC-P1-5
          </span>
          <h1 className="mt-1 text-2xl font-bold">Telugu TTS Listening Bake-Off</h1>
        </div>
        <Link
          href="/admin/poc/smoke"
          className="inline-flex min-h-12 items-center rounded-xl border px-4 text-base font-semibold"
          style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}
        >
          ← Smoke Test
        </Link>
      </header>

      <section
        className="space-y-3 rounded-2xl border p-4"
        style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}
      >
        <p className="text-base" style={{ color: "var(--text-muted)" }}>
          Runs strictly free-tier, open-source voices inside a non-persistent deny-all cloud
          Sandbox. Pass bar: average score ≥ 3.5/5 with zero mispronunciations marked &ldquo;wrong&rdquo;.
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

        <label className="block space-y-1 text-base font-semibold">
          <span>Snapshot ID (optional — defaults to DB app_flags)</span>
          <input
            type="text"
            value={snapshotId}
            onChange={(e) => setSnapshotId(e.target.value)}
            placeholder="snap_..."
            className="min-h-12 w-full rounded-xl border px-3 font-mono text-base"
            style={{ backgroundColor: "var(--bg)", borderColor: "var(--border)" }}
          />
        </label>

        {errorMsg && (
          <p
            className="rounded-xl p-3 text-base font-semibold"
            style={{ backgroundColor: "var(--warn-bg)", color: "var(--warn-text)" }}
          >
            {errorMsg}
          </p>
        )}
      </section>

      {TTS_BAKEOFF_CANDIDATES.map((candidate) => {
        const res = results[candidate.id];
        const candidateRatings = Object.values(ratings[candidate.id] ?? {});
        const summary = evaluateBakeoffRatings(candidateRatings);

        return (
          <section
            key={candidate.id}
            className="space-y-4 rounded-2xl border p-4"
            style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold">{candidate.label}</h2>
                <p className="text-sm" style={{ color: "var(--text-muted)" }}>
                  Engine: {candidate.engineLicense} · Phonemizer: {candidate.phonemizerLicense}
                </p>
              </div>
              <button
                type="button"
                disabled={!token.trim() || busyCandidate !== null}
                onClick={() => void runCandidate(candidate.id)}
                className="min-h-12 rounded-xl px-4 text-base font-bold text-white disabled:opacity-50"
                style={{ backgroundColor: "var(--primary)" }}
              >
                {busyCandidate === candidate.id ? "Generating 6 WAVs..." : "Run 6 Lines"}
              </button>
            </div>

            {res?.items && (
              <div className="space-y-3">
                {res.items.map((item) => {
                  const r = ratings[candidate.id]?.[item.line_id] ?? {
                    clarity: 4,
                    naturalness: 4,
                    hasWrongPronunciation: false,
                  };
                  return (
                    <div
                      key={item.line_id}
                      className="space-y-2 rounded-xl border p-3"
                      style={{ backgroundColor: "var(--surface-muted)", borderColor: "var(--border)" }}
                    >
                      <p className="text-base font-semibold">{item.text_te}</p>
                      {item.tts_text && item.tts_text !== item.text_te && (
                        <p className="text-sm" style={{ color: "var(--text-muted)" }}>
                          TTS input (normalized): {item.tts_text}
                        </p>
                      )}
                      <audio controls className="w-full" src={item.signed_url} />
                      <div className="flex flex-wrap items-center gap-4 text-sm">
                        <span>
                          CPU: {item.cpu_seconds}s · Wall: {item.synth_wall_ms}ms
                        </span>
                        <label className="flex items-center gap-1">
                          Clarity:
                          <select
                            value={r.clarity}
                            onChange={(e) =>
                              updateRating(candidate.id, item.line_id, {
                                clarity: Number(e.target.value),
                              })
                            }
                            className="rounded border px-2 py-1"
                            style={{ backgroundColor: "var(--surface)" }}
                          >
                            {[1, 2, 3, 4, 5].map((n) => (
                              <option key={n} value={n}>
                                {n}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="flex items-center gap-1">
                          Naturalness:
                          <select
                            value={r.naturalness}
                            onChange={(e) =>
                              updateRating(candidate.id, item.line_id, {
                                naturalness: Number(e.target.value),
                              })
                            }
                            className="rounded border px-2 py-1"
                            style={{ backgroundColor: "var(--surface)" }}
                          >
                            {[1, 2, 3, 4, 5].map((n) => (
                              <option key={n} value={n}>
                                {n}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="flex items-center gap-1.5">
                          <input
                            type="checkbox"
                            checked={r.hasWrongPronunciation}
                            onChange={(e) =>
                              updateRating(candidate.id, item.line_id, {
                                hasWrongPronunciation: e.target.checked,
                              })
                            }
                          />
                          Wrong pronunciation
                        </label>
                      </div>
                    </div>
                  );
                })}

                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl p-3 text-base font-semibold" style={{ backgroundColor: summary.passesBar ? "var(--ok-bg)" : "var(--warn-bg)", color: summary.passesBar ? "var(--ok-text)" : "var(--warn-text)" }}>
                  <span>
                    Average: {summary.averageScore}/5 · Wrong flag:{" "}
                    {summary.hasAnyWrongPronunciation ? "YES" : "NO"} ·{" "}
                    {summary.passesBar ? "PASSES BAR (≥3.5)" : "Rate all lines / below bar"}
                  </span>
                </div>
              </div>
            )}

            {!res?.items && (
              <p className="text-sm" style={{ color: "var(--text-muted)" }}>
                Ready to synthesize {TTS_BAKEOFF_LINES.length} Telugu test lines.
              </p>
            )}
          </section>
        );
      })}
    </main>
  );
}
