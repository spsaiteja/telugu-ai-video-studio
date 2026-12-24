"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { AppShell } from "@/components/AppShell";
import { getMessages } from "@/lib/i18n";
import { isResumableJobStatus, isTerminalJobStatus, type JobStatus } from "@/lib/job-states";
import { getAuthHeaders, getSupabaseBrowserClient } from "@/lib/supabase-browser";
import {
  buildWhatsAppShareUrl,
  calculateJobProgressPercent,
  FRIENDLY_PROGRESS_STEPS,
  getFriendlyStepStatus,
} from "@/lib/ui-helpers";

interface JobRow {
  id: string;
  status: JobStatus;
  current_stage: string | null;
  output_asset_id: string | null;
  resume_after: string | null;
  user_message_te: string | null;
  user_message_en: string | null;
  created_at: string;
}

interface StageRow {
  stage: "story" | "script" | "backgrounds" | "tts" | "timing" | "compose" | "mux" | "upload";
  position: number;
  status: "pending" | "running" | "done" | "failed";
}

export default function JobDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const jobId = params.id;
  const [job, setJob] = useState<JobRow | null>(null);
  const [stages, setStages] = useState<StageRow[]>([]);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const fetchJob = useCallback(async () => {
    const sb = getSupabaseBrowserClient();
    if (!sb) return null;
    const { data: sessionData } = await sb.auth.getSession();
    if (!sessionData.session) {
      router.replace("/login");
      return null;
    }

    const headers = await getAuthHeaders();
    const res = await fetch(`/api/jobs/${jobId}`, { headers, cache: "no-store" });
    if (!res.ok) {
      setErrorMsg(`HTTP ${res.status}`);
      return null;
    }
    const data = (await res.json()) as {
      ok: boolean;
      job: JobRow;
      stages: StageRow[];
    };
    setJob(data.job);
    setStages(data.stages ?? []);

    if (data.job.status === "succeeded" && data.job.output_asset_id) {
      const signRes = await fetch(
        `/api/media/sign?assetId=${encodeURIComponent(data.job.output_asset_id)}`,
        { headers, cache: "no-store" },
      );
      if (signRes.ok) {
        const signData = (await signRes.json()) as { signed_url?: string };
        if (signData.signed_url) setVideoUrl(signData.signed_url);
      }
    }
    return data.job;
  }, [jobId, router]);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function poll() {
      const current = await fetchJob();
      if (!active) return;
      if (current && !isTerminalJobStatus(current.status) && !isResumableJobStatus(current.status)) {
        timer = setTimeout(() => void poll(), 3000);
      }
    }

    void poll();
    return () => {
      active = false;
      if (timer) clearTimeout(timer);
    };
  }, [fetchJob]);

  async function cancelJob() {
    setBusy(true);
    const headers = await getAuthHeaders();
    await fetch(`/api/jobs/${jobId}/cancel`, { method: "POST", headers });
    await fetchJob();
    setBusy(false);
  }

  async function resumeJob() {
    setBusy(true);
    setErrorMsg(null);
    const headers = await getAuthHeaders();
    const res = await fetch(`/api/jobs/${jobId}/resume`, { method: "POST", headers });
    if (!res.ok) {
      const data = (await res.json()) as { error?: string };
      setErrorMsg(data.error ?? `HTTP ${res.status}`);
    }
    await fetchJob();
    setBusy(false);
  }

  async function shareVideo(titleTe: string) {
    if (!videoUrl) return;
    if (typeof navigator !== "undefined" && navigator.share) {
      try {
        await navigator.share({ title: titleTe, text: titleTe, url: videoUrl });
        return;
      } catch {
        // User cancelled or unsupported — fall through to WhatsApp link
      }
    }
    window.open(buildWhatsAppShareUrl(titleTe, videoUrl), "_blank", "noopener,noreferrer");
  }

  return (
    <AppShell>
      {(locale) => {
        const t = getMessages(locale);
        const pct = calculateJobProgressPercent(stages);

        const stepLabelMap: Record<string, string> = {
          story: t.stepStory,
          script: t.stepScript,
          backgrounds: t.stepBackgrounds,
          tts: t.stepTts,
          compose: t.stepCompose,
          mux: t.stepMux,
        };

        const friendlyMsg =
          locale === "te" ? job?.user_message_te : job?.user_message_en;

        return (
          <div className="flex flex-col gap-4">
            <h1 className="text-2xl font-bold">
              {job?.status === "succeeded" ? t.progressDoneTitle : t.progressTitle}
            </h1>

            {errorMsg && (
              <p
                className="rounded-xl p-3 text-base font-semibold"
                style={{ backgroundColor: "var(--warn-bg)", color: "var(--warn-text)" }}
              >
                {errorMsg}
              </p>
            )}

            {friendlyMsg && (
              <p
                className="rounded-2xl p-4 text-base font-semibold"
                style={{ backgroundColor: "var(--warn-bg)", color: "var(--warn-text)" }}
              >
                {friendlyMsg}
              </p>
            )}

            {job?.status === "succeeded" && videoUrl && (
              <section
                className="space-y-3 rounded-2xl border p-4"
                style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}
              >
                <video
                  controls
                  playsInline
                  className="mx-auto aspect-[9/16] max-h-[520px] w-auto rounded-2xl border"
                  style={{ borderColor: "var(--border)" }}
                  src={videoUrl}
                />
                <div className="grid grid-cols-2 gap-2">
                  <a
                    href={videoUrl}
                    download={`video-${job.id}.mp4`}
                    className="flex min-h-12 items-center justify-center rounded-xl px-4 text-base font-bold text-white"
                    style={{ backgroundColor: "var(--primary)" }}
                  >
                    {t.progressDownload}
                  </a>
                  <button
                    type="button"
                    onClick={() => void shareVideo(t.appTitle)}
                    className="min-h-12 rounded-xl border px-4 text-base font-bold"
                    style={{ backgroundColor: "var(--surface-muted)", borderColor: "var(--border)" }}
                  >
                    {t.progressShare}
                  </button>
                </div>
                <p className="text-center text-sm" style={{ color: "var(--text-muted)" }}>
                  {t.progressAttribution}
                </p>
              </section>
            )}

            <section
              className="space-y-3 rounded-2xl border p-4"
              style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}
            >
              <div className="flex items-center justify-between text-base font-bold">
                <span>{pct}%</span>
                <span style={{ color: "var(--text-muted)" }}>{job?.status ?? "..."}</span>
              </div>
              <div
                className="h-3 w-full overflow-hidden rounded-full"
                style={{ backgroundColor: "var(--surface-muted)" }}
              >
                <div
                  className="h-full transition-all"
                  style={{ width: `${pct}%`, backgroundColor: "var(--primary)" }}
                />
              </div>

              <ul className="space-y-2 pt-2">
                {FRIENDLY_PROGRESS_STEPS.map((step) => {
                  const st = getFriendlyStepStatus(step, stages);
                  return (
                    <li
                      key={step.key}
                      className="flex items-center justify-between rounded-xl px-3 py-2 text-base"
                      style={{
                        backgroundColor:
                          st === "done"
                            ? "var(--ok-bg)"
                            : st === "running"
                              ? "var(--primary-soft)"
                              : "var(--surface-muted)",
                        color:
                          st === "done"
                            ? "var(--ok-text)"
                            : st === "running"
                              ? "var(--primary)"
                              : "var(--text-muted)",
                      }}
                    >
                      <span className="font-semibold">
                        {step.icon} {stepLabelMap[step.key] ?? step.key}
                      </span>
                      <span>
                        {st === "done" ? "✓" : st === "running" ? "…" : st === "failed" ? "!" : "○"}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </section>

            <div className="grid grid-cols-1 gap-2">
              {job && (job.status === "queued" || job.status === "running") && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void cancelJob()}
                  className="min-h-12 rounded-xl border px-4 text-base font-bold disabled:opacity-50"
                  style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}
                >
                  {t.progressCancel}
                </button>
              )}

              {job && isResumableJobStatus(job.status) && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void resumeJob()}
                  className="min-h-12 rounded-xl px-4 text-base font-bold text-white disabled:opacity-50"
                  style={{ backgroundColor: "var(--primary)" }}
                >
                  {t.progressResume}
                </button>
              )}

              {job && (job.status === "succeeded" || job.status === "failed" || job.status === "cancelled") && (
                <Link
                  href="/new"
                  className="flex min-h-12 items-center justify-center rounded-xl border px-4 text-base font-bold"
                  style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}
                >
                  {job.status === "failed" ? t.progressTryAgain : t.progressMakeAnother}
                </Link>
              )}
            </div>
          </div>
        );
      }}
    </AppShell>
  );
}
