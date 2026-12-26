"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ALLOWED_VOICE_IDS } from "@/lib/character-pack";
import { getAccessToken } from "@/lib/supabase-browser";

interface CharacterAssetItem {
  id: string;
  expression: string;
  mouth: string;
  width: number | null;
  height: number | null;
  signed_url: string | null;
}

interface PackValidation {
  valid: boolean;
  readyForApproval: boolean;
  missingRequired: string[];
  dimensionMismatch: string[];
  issues: string[];
}

interface CharacterRecord {
  id: string;
  slug: string;
  name_en: string;
  name_te: string;
  voice_id: string | null;
  voice_pitch_semitones: number;
  voice_speed: number;
  approved: boolean;
  license_note: string | null;
  assets: CharacterAssetItem[];
  pack_validation: PackValidation;
}

const SLOTS: Array<{ expression: string; mouth: string; required: boolean }> = [
  { expression: "neutral", mouth: "closed", required: true },
  { expression: "neutral", mouth: "open", required: true },
  { expression: "happy", mouth: "closed", required: true },
  { expression: "happy", mouth: "open", required: true },
  { expression: "surprised", mouth: "closed", required: false },
  { expression: "surprised", mouth: "open", required: false },
  { expression: "angry", mouth: "closed", required: false },
  { expression: "angry", mouth: "open", required: false },
];

export default function AdminCharactersPage() {
  const [jwt, setJwt] = useState("");
  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const [characters, setCharacters] = useState<CharacterRecord[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [previewUrlById, setPreviewUrlById] = useState<Record<string, string>>({});
  const [showManualJwt, setShowManualJwt] = useState(false);

  useEffect(() => {
    let mounted = true;
    getAccessToken().then((token) => {
      if (mounted) setSessionToken(token);
    });
    return () => {
      mounted = false;
    };
  }, []);

  function authToken() {
    return sessionToken ?? jwt.trim();
  }

  async function loadCharacters() {
    setBusy("load");
    setErrorMsg(null);
    try {
      const res = await fetch("/api/admin/characters", {
        headers: { Authorization: `Bearer ${authToken()}` },
      });
      const data = (await res.json()) as { ok: boolean; characters?: CharacterRecord[]; error?: string };
      if (!res.ok || !data.ok) {
        setErrorMsg(data.error ?? `HTTP ${res.status}`);
        return;
      }
      setCharacters(data.characters ?? []);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Network error");
    } finally {
      setBusy(null);
    }
  }

  async function uploadPng(characterId: string, expression: string, mouth: string, file: File) {
    setBusy(`${characterId}_${expression}_${mouth}`);
    setErrorMsg(null);
    try {
      const form = new FormData();
      form.append("characterId", characterId);
      form.append("expression", expression);
      form.append("mouth", mouth);
      form.append("file", file);

      const res = await fetch("/api/admin/characters/assets", {
        method: "POST",
        headers: { Authorization: `Bearer ${authToken()}` },
        body: form,
      });
      const data = (await res.json()) as { ok: boolean; error?: string };
      if (!res.ok || !data.ok) {
        setErrorMsg(data.error ?? `Upload failed (HTTP ${res.status})`);
        return;
      }
      await loadCharacters();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Upload error");
    } finally {
      setBusy(null);
    }
  }

  async function updateCharacter(id: string, patch: Record<string, unknown>) {
    setBusy(`save_${id}`);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/admin/characters", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${authToken()}`,
        },
        body: JSON.stringify({ id, ...patch }),
      });
      const data = (await res.json()) as { ok: boolean; error?: string };
      if (!res.ok || !data.ok) {
        setErrorMsg(data.error ?? `Save failed (HTTP ${res.status})`);
        return;
      }
      await loadCharacters();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Save error");
    } finally {
      setBusy(null);
    }
  }

  async function previewVoice(char: CharacterRecord) {
    setBusy(`preview_${char.id}`);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/admin/characters/voice-preview", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${authToken()}`,
        },
        body: JSON.stringify({
          voice_id: char.voice_id ?? "piper_padmavathi",
          voice_pitch_semitones: Number(char.voice_pitch_semitones ?? 0),
          voice_speed: Number(char.voice_speed ?? 1.0),
          text_te: `నమస్కారం! నా పేరు ${char.name_te}. ఈరోజు ఒక మంచి కథ చెప్పుకుందాం!`,
        }),
      });
      const data = (await res.json()) as { ok: boolean; signed_url?: string; error?: string };
      if (!res.ok || !data.ok || !data.signed_url) {
        setErrorMsg(data.error ?? `Preview failed (HTTP ${res.status})`);
        return;
      }
      setPreviewUrlById((prev) => ({ ...prev, [char.id]: data.signed_url! }));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Preview error");
    } finally {
      setBusy(null);
    }
  }

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-4xl flex-col gap-5 px-4 py-6">
      <div className="flex items-center justify-between rounded-xl bg-surface border border-border p-3 text-sm font-semibold">
        <span>Admin Session: {sessionToken ? "Active ✅" : "Not signed in ⚠️"}</span>
        {!sessionToken && <Link href="/login" className="text-primary hover:underline">Sign in</Link>}
      </div>
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <span
            className="inline-block rounded-full px-3 py-1 text-base font-semibold"
            style={{ backgroundColor: "var(--primary-soft)", color: "var(--primary)" }}
          >
            Phase 4 · Characters
          </span>
          <h1 className="mt-1 text-2xl font-bold">Character Packs &amp; Voices</h1>
        </div>
        <Link
          href="/admin/poc"
          className="inline-flex min-h-12 items-center rounded-xl border px-4 text-base font-semibold"
          style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}
        >
          ← POC Video
        </Link>
        <Link
          href="/characters"
          className="inline-flex min-h-12 items-center rounded-xl border px-4 text-base font-semibold"
          style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}
        >
          My Characters UI →
        </Link>
      </header>

      <section
        className="space-y-3 rounded-2xl border p-4"
        style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}
      >
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2 rounded-xl border p-3 text-sm font-semibold">
            <span>Admin Session: {sessionToken ? "Active — auto-loaded ✅" : "Not signed in ⚠️"}</span>
            {sessionToken ? null : (
              <Link href="/login" className="text-primary hover:underline">
                Sign in →
              </Link>
            )}
          </div>
          <button
            type="button"
            onClick={() => setShowManualJwt((prev) => !prev)}
            className="min-h-10 self-start rounded-xl border px-4 text-base font-semibold"
            style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}
          >
            {showManualJwt ? "Hide manual token" : "Use manual token (optional)"}
          </button>
          {showManualJwt && (
            <label className="block space-y-1 text-sm font-semibold">
              <span>Paste admin access_token (optional override)</span>
              <input
                type="password"
                value={jwt}
                onChange={(e) => setJwt(e.target.value)}
                placeholder="Paste admin access_token"
                className="min-h-12 w-full rounded-xl border px-3 text-base"
                style={{ backgroundColor: "var(--bg)", borderColor: "var(--border)" }}
              />
            </label>
          )}
        </div>
        <button
          type="button"
          disabled={!authToken() || busy !== null}
          onClick={() => void loadCharacters()}
          className="min-h-12 rounded-xl px-5 text-base font-bold text-white disabled:opacity-50"
          style={{ backgroundColor: "var(--primary)" }}
        >
          {busy === "load" ? "Loading..." : "Load Characters"}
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

      {characters.map((char) => (
        <section
          key={char.id}
          className="space-y-4 rounded-2xl border p-4"
          style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-xl font-bold">
                {char.name_te} ({char.name_en})
              </h2>
              <p className="text-sm" style={{ color: "var(--text-muted)" }}>
                {char.pack_validation.readyForApproval
                  ? "Pack valid — ready for approval"
                  : char.pack_validation.issues.join(" · ")}
              </p>
            </div>
            <button
              type="button"
              disabled={busy !== null || (!char.approved && !char.pack_validation.readyForApproval)}
              onClick={() => void updateCharacter(char.id, { approved: !char.approved })}
              className="min-h-12 rounded-xl px-4 text-base font-bold disabled:opacity-50"
              style={
                char.approved
                  ? { backgroundColor: "var(--ok-bg)", color: "var(--ok-text)" }
                  : { backgroundColor: "var(--surface-muted)", color: "var(--text)" }
              }
            >
              {char.approved ? "Approved ✓ (Hide)" : "Approve Character"}
            </button>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {SLOTS.map(({ expression, mouth, required }) => {
              const existing = char.assets.find(
                (a) => a.expression === expression && a.mouth === mouth,
              );
              const label = `${expression}_${mouth}`;
              return (
                <label
                  key={label}
                  className="flex cursor-pointer flex-col items-center justify-between gap-2 rounded-xl border p-2 text-center text-sm"
                  style={{ backgroundColor: "var(--surface-muted)", borderColor: "var(--border)" }}
                >
                  <span className="font-semibold">
                    {label}
                    {required ? " *" : ""}
                  </span>
                  {existing?.signed_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={existing.signed_url}
                      alt={label}
                      className="h-24 w-auto object-contain"
                    />
                  ) : (
                    <span className="flex h-24 items-center text-xs" style={{ color: "var(--text-muted)" }}>
                      No PNG
                    </span>
                  )}
                  <input
                    type="file"
                    accept="image/png"
                    className="w-full text-xs"
                    disabled={busy !== null}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void uploadPng(char.id, expression, mouth, f);
                    }}
                  />
                </label>
              );
            })}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
            <label className="text-sm font-semibold">
              Voice
              <select
                value={char.voice_id ?? "piper_padmavathi"}
                onChange={(e) =>
                  void updateCharacter(char.id, { voice_id: e.target.value })
                }
                className="mt-1 min-h-12 w-full rounded-xl border px-3 text-base"
                style={{ backgroundColor: "var(--bg)", borderColor: "var(--border)" }}
              >
                {ALLOWED_VOICE_IDS.map((vid) => (
                  <option key={vid} value={vid}>
                    {vid}
                  </option>
                ))}
              </select>
            </label>

            <label className="text-sm font-semibold">
              Pitch ({char.voice_pitch_semitones} st)
              <input
                type="range"
                min={-4}
                max={4}
                step={0.5}
                value={char.voice_pitch_semitones}
                onChange={(e) =>
                  setCharacters((prev) =>
                    prev.map((c) =>
                      c.id === char.id
                        ? { ...c, voice_pitch_semitones: Number(e.target.value) }
                        : c,
                    ),
                  )
                }
                onMouseUp={(e) =>
                  void updateCharacter(char.id, {
                    voice_pitch_semitones: Number((e.target as HTMLInputElement).value),
                  })
                }
                className="mt-3 w-full"
              />
            </label>

            <label className="text-sm font-semibold">
              Speed ({char.voice_speed}×)
              <input
                type="range"
                min={0.8}
                max={1.25}
                step={0.02}
                value={char.voice_speed}
                onChange={(e) =>
                  setCharacters((prev) =>
                    prev.map((c) =>
                      c.id === char.id
                        ? { ...c, voice_speed: Number(e.target.value) }
                        : c,
                    ),
                  )
                }
                onMouseUp={(e) =>
                  void updateCharacter(char.id, {
                    voice_speed: Number((e.target as HTMLInputElement).value),
                  })
                }
                className="mt-3 w-full"
              />
            </label>

            <div className="flex items-end">
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => void previewVoice(char)}
                className="min-h-12 w-full rounded-xl border px-4 text-base font-bold disabled:opacity-50"
                style={{ backgroundColor: "var(--surface-muted)", borderColor: "var(--border)" }}
              >
                {busy === `preview_${char.id}` ? "Synthesizing..." : "Preview Voice"}
              </button>
            </div>
          </div>

          {previewUrlById[char.id] && (
            <audio controls className="w-full" src={previewUrlById[char.id]} />
          )}
        </section>
      ))}
    </main>
  );
}
