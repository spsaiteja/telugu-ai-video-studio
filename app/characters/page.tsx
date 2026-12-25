"use client";

import { useEffect, useState } from "react";
import { AppShell } from "@/components/AppShell";
import {
  ALLOWED_VOICE_IDS,
  MAX_CUSTOM_CHARACTERS_PER_USER,
  REQUIRED_MIN_PACK_SLOTS,
} from "@/lib/character-pack";
import { getMessages, type Locale } from "@/lib/i18n";
import { getAuthHeaders } from "@/lib/supabase-browser";

interface CharacterAssetItem {
  id: string;
  expression: string;
  mouth: string;
  signed_url: string | null;
}

interface CharacterPackValidation {
  valid: boolean;
  readyForApproval: boolean;
  missingRequired: string[];
  dimensionMismatch: string[];
  issues: string[];
}

interface UserCharacter {
  id: string;
  slug: string;
  name_en: string;
  name_te: string;
  description: string | null;
  voice_id: string | null;
  voice_pitch_semitones: number;
  voice_speed: number;
  approved: boolean;
  license_note: string | null;
  owner_user_id: string | null;
  is_owner: boolean;
  is_custom: boolean;
  thumbnail_url: string | null;
  assets?: CharacterAssetItem[];
  pack_validation?: CharacterPackValidation;
}

export default function MyCharactersPage() {
  const [characters, setCharacters] = useState<UserCharacter[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  // New-character creation form
  const [showCreate, setShowCreate] = useState(false);
  const [nameEn, setNameEn] = useState("");
  const [nameTe, setNameTe] = useState("");
  const [description, setDescription] = useState("");
  const [voiceId, setVoiceId] = useState<string>(ALLOWED_VOICE_IDS[0]);
  const [voicePitch, setVoicePitch] = useState(0);
  const [voiceSpeed, setVoiceSpeed] = useState(1.0);

  useEffect(() => {
    let active = true;
    async function load() {
      const headers = await getAuthHeaders();
      const res = await fetch("/api/characters", { headers });
      const data = (await res.json()) as {
        ok: boolean;
        characters?: UserCharacter[];
        error?: string;
      };
      if (active) {
        if (res.ok && data.ok) {
          const all = data.characters ?? [];
          setCharacters(all.filter((c) => c.is_owner));
        } else {
          setErrorMsg(data.error ?? `HTTP ${res.status}`);
        }
        setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, []);

  async function refresh() {
    const headers = await getAuthHeaders();
    const res = await fetch("/api/characters", { headers });
    const data = (await res.json()) as {
      ok: boolean;
      characters?: UserCharacter[];
      error?: string;
    };
    if (res.ok && data.ok) {
      const all = data.characters ?? [];
      setCharacters(all.filter((c) => c.is_owner));
    } else if (!data.ok) {
      setErrorMsg(data.error ?? "Refresh failed");
    }
  }

  async function createCharacter(locale: Locale) {
    const t = getMessages(locale);
    if (!nameEn.trim() || !nameTe.trim()) {
      setErrorMsg(t.myCharactersRequired);
      return;
    }
    setBusy("create");
    setErrorMsg(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch("/api/characters", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({
          name_en: nameEn.trim(),
          name_te: nameTe.trim(),
          description: description.trim() || undefined,
          voice_id: voiceId,
          voice_pitch_semitones: voicePitch,
          voice_speed: voiceSpeed,
        }),
      });
      const data = (await res.json()) as { ok: boolean; character?: UserCharacter; error?: string };
      if (!res.ok || !data.ok || !data.character) {
        setErrorMsg(data.error ?? `Create failed (HTTP ${res.status})`);
        return;
      }
      setShowCreate(false);
      setNameEn("");
      setNameTe("");
      setDescription("");
      await refresh();
    } catch {
      setErrorMsg(t.myCharactersVoid);
    } finally {
      setBusy(null);
    }
  }

  async function uploadSlot(characterId: string, expression: string, mouth: string, file: File, locale: Locale) {
    const t = getMessages(locale);
    setBusy(`${characterId}_${expression}_${mouth}`);
    setErrorMsg(null);
    try {
      const form = new FormData();
      form.append("expression", expression);
      form.append("mouth", mouth);
      form.append("file", file);
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/characters/${characterId}/assets`, {
        method: "POST",
        headers,
        body: form,
      });
      const data = (await res.json()) as { ok: boolean; error?: string };
      if (!res.ok || !data.ok) {
        setErrorMsg(data.error ?? `Upload failed (HTTP ${res.status})`);
        return;
      }
      await refresh();
    } catch {
      setErrorMsg(t.myCharactersVoid);
    } finally {
      setBusy(null);
    }
  }

  async function deleteCharacter(id: string, locale: Locale) {
    const t = getMessages(locale);
    if (!window.confirm(t.myCharactersDeleteConfirm)) return;
    setBusy(`delete_${id}`);
    setErrorMsg(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/characters/${id}`, {
        method: "DELETE",
        headers,
      });
      const data = (await res.json()) as { ok: boolean; error?: string };
      if (!res.ok || !data.ok) {
        setErrorMsg(data.error ?? `Delete failed (HTTP ${res.status})`);
        return;
      }
      await refresh();
    } catch {
      setErrorMsg(t.myCharactersVoid);
    } finally {
      setBusy(null);
    }
  }

  async function patchCharacter(id: string, patch: Record<string, unknown>, locale: Locale) {
    const t = getMessages(locale);
    setBusy(`patch_${id}`);
    setErrorMsg(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/characters/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify(patch),
      });
      const data = (await res.json()) as { ok: boolean; character?: UserCharacter; error?: string };
      if (!res.ok || !data.ok) {
        setErrorMsg(data.error ?? `Save failed (HTTP ${res.status})`);
        return;
      }
      await refresh();
    } catch {
      setErrorMsg(t.myCharactersVoid);
    } finally {
      setBusy(null);
    }
  }

  return (
    <AppShell>
      {(locale) => {
        const t = getMessages(locale);
        const myCount = characters.length;
        const limit = MAX_CUSTOM_CHARACTERS_PER_USER;

        return (
          <div className="flex flex-1 flex-col gap-4 pb-12">
            <header className="space-y-1">
              <h1 className="text-2xl font-bold">{t.myCharactersTitle}</h1>
              <p className="text-base" style={{ color: "var(--text-muted)" }}>
                {t.myCharactersDesc}
              </p>
            </header>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setShowCreate((prev) => !prev)}
                className="min-h-12 rounded-xl px-5 text-base font-bold text-white disabled:opacity-50"
                style={{ backgroundColor: "var(--primary)" }}
                disabled={myCount >= limit}
              >
                {showCreate ? t.myCharactersCancel : t.myCharactersCreate}
              </button>
            </div>

            {myCount >= limit && (
              <p
                className="rounded-xl p-3 text-base font-semibold"
                style={{ backgroundColor: "var(--warn-bg)", color: "var(--warn-text)" }}
              >
                {t.myCharactersLimitReached}
              </p>
            )}

            {errorMsg && (
              <p
                className="rounded-xl p-3 text-base font-semibold"
                style={{ backgroundColor: "var(--warn-bg)", color: "var(--warn-text)" }}
              >
                {errorMsg}
              </p>
            )}

            {showCreate && (
              <form
                onSubmit={(e) => { e.preventDefault(); void createCharacter(locale); }}
                className="space-y-3 rounded-2xl border p-4"
                style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}
              >
                <h2 className="text-lg font-bold">{t.myCharactersNewTitle}</h2>

                <label className="block space-y-1 text-base font-semibold">
                  <span>{t.myCharactersNameEn}</span>
                  <input
                    type="text"
                    value={nameEn}
                    onChange={(e) => setNameEn(e.target.value)}
                    maxLength={40}
                    required
                    className="min-h-12 w-full rounded-xl border px-3 text-base"
                    style={{ backgroundColor: "var(--bg)", borderColor: "var(--border)" }}
                  />
                </label>

                <label className="block space-y-1 text-base font-semibold">
                  <span>{t.myCharactersNameTe}</span>
                  <input
                    type="text"
                    value={nameTe}
                    onChange={(e) => setNameTe(e.target.value)}
                    maxLength={40}
                    required
                    className="min-h-12 w-full rounded-xl border px-3 text-base"
                    style={{ backgroundColor: "var(--bg)", borderColor: "var(--border)" }}
                  />
                </label>

                <label className="block space-y-1 text-base font-semibold">
                  <span>{t.myCharactersDesc}</span>
                  <input
                    type="text"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    maxLength={200}
                    className="min-h-12 w-full rounded-xl border px-3 text-base"
                    style={{ backgroundColor: "var(--bg)", borderColor: "var(--border)" }}
                  />
                </label>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <label className="text-sm font-semibold">
                    Voice
                    <select
                      value={voiceId}
                      onChange={(e) => setVoiceId(e.target.value)}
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
                    Pitch ({voicePitch} st)
                    <input
                      type="range"
                      min={-4}
                      max={4}
                      step={0.5}
                      value={voicePitch}
                      onChange={(e) => setVoicePitch(Number(e.target.value))}
                      className="mt-3 w-full"
                    />
                  </label>

                  <label className="text-sm font-semibold">
                    Speed ({voiceSpeed}×)
                    <input
                      type="range"
                      min={0.8}
                      max={1.25}
                      step={0.02}
                      value={voiceSpeed}
                      onChange={(e) => setVoiceSpeed(Number(e.target.value))}
                      className="mt-3 w-full"
                    />
                  </label>
                </div>

                <button
                  type="submit"
                  disabled={busy !== null || !nameEn.trim() || !nameTe.trim()}
                  className="min-h-12 rounded-xl px-5 text-base font-bold text-white disabled:opacity-50"
                  style={{ backgroundColor: "var(--primary)" }}
                >
                  {busy === "create" ? t.myCharactersCreating : t.myCharactersCreateBtn}
                </button>
              </form>
            )}

            <section className="space-y-3">
              <h2 className="text-lg font-bold">{t.myCharactersCount} ({myCount}/{limit})</h2>

              {loading ? (
                <div
                  className="h-24 animate-pulse rounded-2xl"
                  style={{ backgroundColor: "var(--surface-muted)" }}
                />
              ) : myCount === 0 ? (
                <p
                  className="rounded-2xl border p-4 text-base"
                  style={{
                    backgroundColor: "var(--surface)",
                    borderColor: "var(--border)",
                    color: "var(--text-muted)",
                  }}
                >
                  {t.myCharactersEmpty}
                </p>
              ) : (
                <div className="flex flex-col gap-3">
                  {characters.map((char) => {
                    const isBusy = busy !== null;
                    const assets = char.assets ?? [];
                    const thumb = assets.find((a) => a.expression === "neutral" && a.mouth === "closed")?.signed_url ?? char.thumbnail_url;
                    return (
                      <article
                        key={char.id}
                        className="space-y-4 rounded-2xl border p-4 shadow-sm"
                        style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}
                      >
                        <div className="flex items-start gap-4">
                          <div
                            className="relative flex h-24 w-24 shrink-0 items-center justify-center rounded-xl border bg-white"
                            style={{ borderColor: "var(--border)" }}
                          >
                            {thumb ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img src={thumb} alt={char.name_en} className="h-20 w-auto object-contain" />
                            ) : (
                              <span className="text-xs text-muted-foreground">No PNG</span>
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <h3 className="truncate text-xl font-bold">
                              {char.name_te} ({char.name_en})
                            </h3>
                            <p className="text-sm font-semibold" style={{ color: char.approved ? "var(--ok-text)" : "var(--text-muted)" }}>
                              {char.approved ? t.myCharactersApproved : t.myCharactersPending}
                              {t.myCharactersCustom}
                            </p>
                            {char.description && (
                              <p className="mt-1 line-clamp-2 text-base" style={{ color: "var(--text-muted)" }}>
                                {char.description}
                              </p>
                            )}
                          </div>
                        </div>

                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                          <label className="text-sm font-bold">
                            Voice
                            <select
                              value={char.voice_id ?? ALLOWED_VOICE_IDS[0]}
                              onChange={(e) => void patchCharacter(char.id, { voice_id: e.target.value }, locale)}
                              disabled={isBusy}
                              className="mt-1 min-h-12 w-full rounded-xl border px-3 text-base font-medium"
                              style={{ backgroundColor: "var(--bg)", borderColor: "var(--border)" }}
                            >
                              {ALLOWED_VOICE_IDS.map((vid) => (
                                <option key={vid} value={vid}>
                                  {vid}
                                </option>
                              ))}
                            </select>
                          </label>

                          <div className="space-y-3">
                            <label className="block text-sm font-bold">
                              Pitch ({char.voice_pitch_semitones} st)
                              <input
                                type="range"
                                min={-4}
                                max={4}
                                step={0.5}
                                value={char.voice_pitch_semitones}
                                onChange={(e) => {
                                  const v = Number(e.target.value);
                                  setCharacters(prev => prev.map(c => c.id === char.id ? { ...c, voice_pitch_semitones: v } : c));
                                }}
                                onMouseUp={(e) => {
                                  const v = Number((e.target as HTMLInputElement).value);
                                  void patchCharacter(char.id, { voice_pitch_semitones: v }, locale);
                                }}
                                disabled={isBusy}
                                className="mt-3 w-full cursor-pointer accent-primary"
                              />
                            </label>
                            <label className="block text-sm font-bold">
                              Speed ({char.voice_speed}×)
                              <input
                                type="range"
                                min={0.8}
                                max={1.25}
                                step={0.02}
                                value={char.voice_speed}
                                onChange={(e) => {
                                  const v = Number(e.target.value);
                                  setCharacters(prev => prev.map(c => c.id === char.id ? { ...c, voice_speed: v } : c));
                                }}
                                onMouseUp={(e) => {
                                  const v = Number((e.target as HTMLInputElement).value);
                                  void patchCharacter(char.id, { voice_speed: v }, locale);
                                }}
                                disabled={isBusy}
                                className="mt-3 w-full cursor-pointer accent-primary"
                              />
                            </label>
                          </div>
                        </div>

                        {char.pack_validation && (
                          <div
                            className="rounded-xl p-3 text-sm font-medium"
                            style={{
                              backgroundColor: char.pack_validation.readyForApproval ? "var(--ok-bg)" : "var(--warn-bg)",
                              color: char.pack_validation.readyForApproval ? "var(--ok-text)" : "var(--warn-text)",
                            }}
                          >
                            {char.pack_validation.readyForApproval
                              ? "Pack valid — ready for approval"
                              : char.pack_validation.issues.join(" · ")}
                          </div>
                        )}

                        <div className="space-y-2">
                          <h4 className="text-sm font-bold">{t.myCharactersSprites}</h4>
                          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                            {REQUIRED_MIN_PACK_SLOTS.map((slot) => {
                              const [expression, mouth] = slot.split("_") as [string, string];
                              const has = assets.some(
                                (a) => a.expression === expression && a.mouth === mouth,
                              );
                              return (
                                <label
                                  key={slot}
                                  className="flex cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border p-2 text-center text-xs font-bold transition-all hover:opacity-80"
                                  style={{
                                    backgroundColor: has ? "var(--ok-bg)" : "var(--surface-muted)",
                                    borderColor: has ? "var(--primary)" : "var(--border)",
                                    color: has ? "var(--ok-text)" : "var(--text-muted)",
                                  }}
                                >
                                  <span>{slot}</span>
                                  {has ? <span>✓</span> : <span>{t.myCharactersAddPng}</span>}
                                  <input
                                    type="file"
                                    accept="image/png"
                                    className="sr-only"
                                    disabled={isBusy}
                                    onChange={(e) => {
                                      const f = e.target.files?.[0];
                                      if (f) void uploadSlot(char.id, expression, mouth, f, locale);
                                    }}
                                  />
                                </label>
                              );
                            })}
                          </div>
                        </div>

                        <div className="flex pt-2">
                          <button
                            type="button"
                            onClick={() => void deleteCharacter(char.id, locale)}
                            disabled={isBusy}
                            className="min-h-12 w-full rounded-xl border px-4 text-base font-bold text-red-600 transition-colors hover:bg-red-50 disabled:opacity-50"
                            style={{ borderColor: "var(--border)" }}
                          >
                            {t.myCharactersDeleteBtn}
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        );
      }}
    </AppShell>
  );
}
