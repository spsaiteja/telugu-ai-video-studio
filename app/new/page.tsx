"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { AppShell } from "@/components/AppShell";
import { getErrorMessage } from "@/lib/errors";
import { getMessages } from "@/lib/i18n";
import { getAuthHeaders, getSupabaseBrowserClient } from "@/lib/supabase-browser";
import {
  LENGTH_OPTIONS,
  lengthToSceneCount,
  type VideoLengthSeconds,
} from "@/lib/ui-helpers";

interface PickerCharacter {
  id: string;
  slug: string;
  name_en: string;
  name_te: string;
  thumbnail_url: string | null;
}

interface StudioStatus {
  kill_switch_on: boolean;
  storage_cap_reached: boolean;
  cpu_budget_reached: boolean;
  remaining_today: number;
  daily_job_cap: number;
}

interface SpeechRecognitionInstance {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

const DRAFT_KEY = "tvs_new_idea_draft";

export default function NewVideoPage() {
  const router = useRouter();
  const [idea, setIdea] = useState("");
  const [characters, setCharacters] = useState<PickerCharacter[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [lengthSec, setLengthSec] = useState<VideoLengthSeconds>(20);
  const [status, setStatus] = useState<StudioStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [listening, setListening] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    try {
      const draft = window.localStorage.getItem(DRAFT_KEY);
      if (draft) setIdea(draft.slice(0, 500));
    } catch {
      // Ignore storage errors
    }
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(DRAFT_KEY, idea);
    } catch {
      // Ignore storage errors
    }
  }, [idea]);

  useEffect(() => {
    let active = true;
    async function load() {
      const sb = getSupabaseBrowserClient();
      if (!sb) {
        if (active) setLoading(false);
        return;
      }
      const { data } = await sb.auth.getSession();
      if (!data.session) {
        router.replace("/login");
        return;
      }

      const headers = await getAuthHeaders();
      const [charRes, statusRes] = await Promise.all([
        fetch("/api/characters", { headers }),
        fetch("/api/status", { headers }),
      ]);

      if (charRes.ok) {
        const cd = (await charRes.json()) as { characters?: PickerCharacter[] };
        if (active) setCharacters(cd.characters ?? []);
      }
      if (statusRes.ok) {
        const sd = (await statusRes.json()) as StudioStatus;
        if (active) setStatus(sd);
      }
      if (active) setLoading(false);
    }
    void load();
    return () => {
      active = false;
    };
  }, [router]);

  function toggleChar(id: string) {
    setSelectedIds((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      if (prev.length >= 3) return prev;
      return [...prev, id];
    });
  }

  function startDictation(unsupportedMsg: string) {
    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionInstance;
      webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
    };
    const Ctor = win.SpeechRecognition ?? win.webkitSpeechRecognition;
    if (!Ctor) {
      setErrorMsg(unsupportedMsg);
      return;
    }
    const rec = new Ctor();
    rec.lang = "te-IN";
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    setListening(true);
    setErrorMsg(null);
    rec.onresult = (event) => {
      const transcript = event.results[0]?.[0]?.transcript ?? "";
      if (transcript) {
        setIdea((prev) => `${prev} ${transcript}`.trim().slice(0, 500));
      }
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    rec.start();
  }

  async function handleGenerate(locale: "te" | "en") {
    const t = getMessages(locale);
    if (!idea.trim()) {
      setErrorMsg(t.newIdeaRequiredError);
      return;
    }
    if (selectedIds.length === 0) {
      setErrorMsg(t.newSelectCharError);
      return;
    }
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch("/api/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({
          idea: idea.trim(),
          language: locale,
          characterIds: selectedIds,
          sceneCount: lengthToSceneCount(lengthSec),
          targetSeconds: lengthSec,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        jobId?: string;
        message?: { te: string; en: string };
        error?: string;
      };
      if (!res.ok || !data.ok || !data.jobId) {
        setErrorMsg(data.message?.[locale] ?? data.error ?? `HTTP ${res.status}`);
        return;
      }
      try {
        window.localStorage.removeItem(DRAFT_KEY);
      } catch {
        // Ignore
      }
      router.push(`/jobs/${data.jobId}`);
    } catch {
      setErrorMsg(getErrorMessage("RENDER_FAILED")[locale]);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AppShell>
      {(locale) => {
        const t = getMessages(locale);
        const blockedReason = status?.kill_switch_on
          ? getErrorMessage("KILL_SWITCH")[locale]
          : status?.storage_cap_reached
            ? getErrorMessage("STORAGE_CAP")[locale]
            : status?.cpu_budget_reached
              ? getErrorMessage("QUOTA_MONTHLY_COMPUTE")[locale]
              : status && status.remaining_today <= 0
                ? getErrorMessage("CAP_USER_DAILY")[locale]
                : null;

        return (
          <div className="flex flex-1 flex-col gap-5">
            {blockedReason && (
              <div
                className="rounded-2xl p-3 text-base font-semibold"
                style={{ backgroundColor: "var(--warn-bg)", color: "var(--warn-text)" }}
              >
                {blockedReason}
              </div>
            )}

            <section
              className="space-y-3 rounded-2xl border p-4"
              style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}
            >
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="idea-box" className="text-lg font-bold">
                  {t.newIdeaLabel}
                </label>
                <button
                  type="button"
                  onClick={() => startDictation(t.newMicUnsupported)}
                  className="min-h-12 rounded-xl border px-3 text-base font-semibold"
                  style={{
                    backgroundColor: listening ? "var(--primary-soft)" : "var(--surface-muted)",
                    borderColor: "var(--border)",
                  }}
                >
                  {listening ? `⏹ ${t.newMicStop}` : `🎤 ${t.newMicStart}`}
                </button>
              </div>
              <textarea
                id="idea-box"
                value={idea}
                onChange={(e) => setIdea(e.target.value.slice(0, 500))}
                maxLength={500}
                rows={4}
                placeholder={t.newIdeaPlaceholder}
                className="w-full rounded-xl border p-3 text-base"
                style={{ backgroundColor: "var(--bg)", borderColor: "var(--border)" }}
              />
              <div className="flex items-center justify-between gap-2 text-sm" style={{ color: "var(--text-muted)" }}>
                <span>{t.newIdeaPrivacy}</span>
                <span className="shrink-0 font-mono">{idea.length}/500</span>
              </div>
            </section>

            <section className="space-y-2">
              <h2 className="text-lg font-bold">{t.newCharactersLabel}</h2>
              {loading ? (
                <div
                  className="h-24 animate-pulse rounded-2xl"
                  style={{ backgroundColor: "var(--surface-muted)" }}
                />
              ) : characters.length === 0 ? (
                <p
                  className="rounded-2xl border p-4 text-base"
                  style={{
                    backgroundColor: "var(--surface)",
                    borderColor: "var(--border)",
                    color: "var(--text-muted)",
                  }}
                >
                  {t.newCharactersEmpty}
                </p>
              ) : (
                <div className="grid grid-cols-2 gap-3">
                  {characters.map((c) => {
                    const selected = selectedIds.includes(c.id);
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => toggleChar(c.id)}
                        className="flex min-h-24 flex-col items-center justify-center gap-2 rounded-2xl border p-3 text-base font-bold transition-colors"
                        style={{
                          backgroundColor: selected ? "var(--primary-soft)" : "var(--surface)",
                          borderColor: selected ? "var(--primary)" : "var(--border)",
                          color: selected ? "var(--primary)" : "var(--text)",
                        }}
                      >
                        {c.thumbnail_url && (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={c.thumbnail_url} alt={c.name_en} className="h-16 w-auto object-contain" />
                        )}
                        <span>{locale === "te" ? c.name_te : c.name_en}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </section>

            <section className="space-y-2">
              <h2 className="text-lg font-bold">{t.newLengthLabel}</h2>
              <div className="grid grid-cols-3 gap-2">
                {LENGTH_OPTIONS.map((sec) => {
                  const active = lengthSec === sec;
                  return (
                    <button
                      key={sec}
                      type="button"
                      onClick={() => setLengthSec(sec)}
                      className="min-h-12 rounded-xl border text-base font-bold"
                      style={{
                        backgroundColor: active ? "var(--primary-soft)" : "var(--surface)",
                        borderColor: active ? "var(--primary)" : "var(--border)",
                        color: active ? "var(--primary)" : "var(--text)",
                      }}
                    >
                      {sec} s
                    </button>
                  );
                })}
              </div>
            </section>

            {errorMsg && (
              <p
                className="rounded-xl p-3 text-base font-semibold"
                style={{ backgroundColor: "var(--warn-bg)", color: "var(--warn-text)" }}
              >
                {errorMsg}
              </p>
            )}

            <div className="mt-auto space-y-2 pt-2">
              <button
                type="button"
                disabled={submitting || Boolean(blockedReason) || characters.length === 0}
                onClick={() => void handleGenerate(locale)}
                className="min-h-14 w-full rounded-2xl px-4 text-lg font-bold text-white shadow-sm disabled:opacity-50"
                style={{ backgroundColor: "var(--primary)" }}
              >
                {submitting ? t.newGenerating : t.newGenerateBtn}
              </button>
              {status && (
                <p className="text-center text-base" style={{ color: "var(--text-muted)" }}>
                  {t.newRemainingToday}: <strong>{status.remaining_today}</strong> {t.newVideosUnit}
                </p>
              )}
            </div>
          </div>
        );
      }}
    </AppShell>
  );
}
