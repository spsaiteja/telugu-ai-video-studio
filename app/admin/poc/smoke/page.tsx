"use client";

import Link from "next/link";
import { useState } from "react";

interface SnapshotResponse {
  ok: boolean;
  snapshotId?: string;
  sizeBytes?: number;
  expiresAt?: string | null;
  indefiniteExpirationSupported?: boolean;
  ffmpegVersionLine?: string;
  hasLibass?: boolean;
  hasLibx264?: boolean;
  teluguFonts?: string;
  downloadedVoices?: string[];
  stored_in_database?: boolean;
  timings?: Record<string, number | null>;
  notes?: string[];
  error?: string;
}

interface SmokeResponse {
  ok: boolean;
  snapshot_id?: string;
  storage_backend?: string;
  ffmpeg_version_line?: string;
  has_libass?: boolean;
  has_libx264?: boolean;
  telugu_fonts?: string;
  conjunct_test_text?: string;
  mp4_bytes?: number;
  mp4_signed_url?: string;
  frame_signed_url?: string | null;
  timings?: Record<string, number | null>;
  error?: string;
}

export default function AdminPocSmokePage() {
  const [token, setToken] = useState("");
  const [snapshotId, setSnapshotId] = useState("");
  const [busy, setBusy] = useState<null | "snapshot" | "smoke">(null);
  const [snapResult, setSnapResult] = useState<SnapshotResponse | null>(null);
  const [smokeResult, setSmokeResult] = useState<SmokeResponse | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function runSnapshot() {
    setBusy("snapshot");
    setErrorMsg(null);
    setSnapResult(null);
    try {
      const res = await fetch("/api/admin/poc/snapshot", {
        method: "POST",
        headers: { Authorization: `Bearer ${token.trim()}` },
      });
      const data = (await res.json()) as SnapshotResponse;
      setSnapResult(data);
      if (data.ok && data.snapshotId) {
        setSnapshotId(data.snapshotId);
      } else if (!res.ok) {
        setErrorMsg(data.error ?? `HTTP ${res.status}`);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Network error");
    } finally {
      setBusy(null);
    }
  }

  async function runSmoke() {
    setBusy("smoke");
    setErrorMsg(null);
    setSmokeResult(null);
    try {
      const res = await fetch("/api/admin/poc/smoke", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token.trim()}`,
        },
        body: JSON.stringify(snapshotId.trim() ? { snapshotId: snapshotId.trim() } : {}),
      });
      const data = (await res.json()) as SmokeResponse;
      setSmokeResult(data);
      if (!res.ok) {
        setErrorMsg(data.error ?? `HTTP ${res.status}`);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Network error");
    } finally {
      setBusy(null);
    }
  }

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-2xl flex-col gap-5 px-4 py-6">
      <header className="flex items-center justify-between gap-3">
        <div>
          <span
            className="inline-block rounded-full px-3 py-1 text-base font-semibold"
            style={{ backgroundColor: "var(--primary-soft)", color: "var(--primary)" }}
          >
            Phase 1 · Cloud Proof
          </span>
          <h1 className="mt-1 text-2xl font-bold">Sandbox &amp; Telugu Shaping Smoke Test</h1>
        </div>
        <div className="flex gap-2">
          <Link
            href="/admin/poc"
            className="inline-flex min-h-12 items-center rounded-xl border px-4 text-base font-semibold"
            style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}
          >
            POC Video →
          </Link>
          <Link
            href="/admin/tts-bakeoff"
            className="inline-flex min-h-12 items-center rounded-xl border px-4 text-base font-semibold"
            style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}
          >
            TTS
          </Link>
        </div>
      </header>

      <section
        className="space-y-3 rounded-2xl border p-4"
        style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}
      >
        <label className="block space-y-1 text-base font-semibold">
          <span>Admin POC Token (kept in memory only)</span>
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

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <button
            type="button"
            disabled={!token.trim() || busy !== null}
            onClick={() => void runSnapshot()}
            className="min-h-12 rounded-xl px-4 text-base font-bold text-white disabled:opacity-50"
            style={{ backgroundColor: "var(--primary)" }}
          >
            {busy === "snapshot" ? "Building Snapshot..." : "1. Build Snapshot"}
          </button>
          <button
            type="button"
            disabled={!token.trim() || busy !== null}
            onClick={() => void runSmoke()}
            className="min-h-12 rounded-xl border px-4 text-base font-bold disabled:opacity-50"
            style={{ backgroundColor: "var(--surface-muted)", borderColor: "var(--border)" }}
          >
            {busy === "smoke" ? "Running Smoke Test..." : "2. Run Smoke MP4"}
          </button>
        </div>

        {errorMsg && (
          <p
            className="rounded-xl p-3 text-base font-semibold"
            style={{ backgroundColor: "var(--warn-bg)", color: "var(--warn-text)" }}
          >
            {errorMsg}
          </p>
        )}
      </section>

      {snapResult && snapResult.ok && (
        <section
          className="space-y-2 rounded-2xl border p-4 text-base"
          style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}
        >
          <h2 className="text-lg font-bold">Snapshot Result</h2>
          <p>
            <strong>ID:</strong> <code className="font-mono">{snapResult.snapshotId}</code>
          </p>
          <p>
            <strong>Size:</strong> {Math.round((snapResult.sizeBytes ?? 0) / (1024 * 1024))} MB ·{" "}
            <strong>Indefinite expiration:</strong>{" "}
            {snapResult.indefiniteExpirationSupported ? "YES" : "NO"} ·{" "}
            <strong>Stored in DB:</strong> {snapResult.stored_in_database ? "YES" : "NO"}
          </p>
          <p>
            <strong>FFmpeg:</strong> {snapResult.ffmpegVersionLine} (libass:{" "}
            {String(snapResult.hasLibass)}, libx264: {String(snapResult.hasLibx264)})
          </p>
          <p>
            <strong>Voices:</strong> {(snapResult.downloadedVoices ?? []).join(", ") || "none"}
          </p>
          <pre
            className="overflow-x-auto rounded-xl p-3 text-sm"
            style={{ backgroundColor: "var(--surface-muted)" }}
          >
            {JSON.stringify(snapResult.timings, null, 2)}
          </pre>
          {(snapResult.notes ?? []).length > 0 && (
            <ul className="list-disc pl-5 text-sm" style={{ color: "var(--text-muted)" }}>
              {snapResult.notes?.map((note, idx) => (
                <li key={idx}>{note}</li>
              ))}
            </ul>
          )}
        </section>
      )}

      {smokeResult && smokeResult.ok && (
        <section
          className="space-y-3 rounded-2xl border p-4 text-base"
          style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}
        >
          <h2 className="text-lg font-bold">Smoke MP4 Result (AC-P1-1..4)</h2>
          <p>
            <strong>Check conjuncts visually:</strong>{" "}
            <span className="text-xl font-bold">{smokeResult.conjunct_test_text}</span>
          </p>
          <p>
            <strong>Storage:</strong> {smokeResult.storage_backend} · <strong>Bytes:</strong>{" "}
            {smokeResult.mp4_bytes} · <strong>libass:</strong> {String(smokeResult.has_libass)} ·{" "}
            <strong>libx264:</strong> {String(smokeResult.has_libx264)}
          </p>
          <p className="text-sm" style={{ color: "var(--text-muted)" }}>
            <strong>Telugu fonts:</strong> {smokeResult.telugu_fonts || "none detected"}
          </p>
          {smokeResult.mp4_signed_url && (
            <video
              controls
              playsInline
              className="mx-auto max-h-[480px] w-auto rounded-xl border"
              style={{ borderColor: "var(--border)" }}
              src={smokeResult.mp4_signed_url}
            />
          )}
          <pre
            className="overflow-x-auto rounded-xl p-3 text-sm"
            style={{ backgroundColor: "var(--surface-muted)" }}
          >
            {JSON.stringify(smokeResult.timings, null, 2)}
          </pre>
        </section>
      )}
    </main>
  );
}
