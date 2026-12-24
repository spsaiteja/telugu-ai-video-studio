"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { AppShell } from "@/components/AppShell";
import { getMessages } from "@/lib/i18n";
import type { JobStatus } from "@/lib/job-states";
import { getAuthHeaders, getSupabaseBrowserClient } from "@/lib/supabase-browser";

interface LibraryJob {
  id: string;
  status: JobStatus;
  output_asset_id: string | null;
  created_at: string;
  keep?: boolean;
}

export default function LibraryPage() {
  const router = useRouter();
  const [jobs, setJobs] = useState<LibraryJob[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadJobs = useCallback(async () => {
    const sb = getSupabaseBrowserClient();
    if (!sb) {
      setLoading(false);
      return;
    }
    const { data } = await sb.auth.getSession();
    if (!data.session) {
      router.replace("/login");
      return;
    }
    const headers = await getAuthHeaders();
    const res = await fetch("/api/jobs", { headers, cache: "no-store" });
    if (res.ok) {
      const d = (await res.json()) as { jobs?: LibraryJob[] };
      setJobs(d.jobs ?? []);
    }
    setLoading(false);
  }, [router]);

  useEffect(() => {
    void loadJobs();
  }, [loadJobs]);

  async function toggleKeep(job: LibraryJob) {
    if (!job.output_asset_id) return;
    setBusyId(job.id);
    const headers = await getAuthHeaders();
    const nextKeep = !job.keep;
    const res = await fetch(`/api/jobs/${job.id}/keep`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify({ keep: nextKeep }),
    });
    if (res.ok) {
      setJobs((prev) =>
        prev.map((j) => (j.id === job.id ? { ...j, keep: nextKeep } : j)),
      );
    }
    setBusyId(null);
  }

  async function deleteJob(jobId: string, confirmText: string) {
    if (!window.confirm(confirmText)) return;
    setBusyId(jobId);
    const headers = await getAuthHeaders();
    const res = await fetch(`/api/jobs/${jobId}`, { method: "DELETE", headers });
    if (res.ok) {
      setJobs((prev) => prev.filter((j) => j.id !== jobId));
    }
    setBusyId(null);
  }

  return (
    <AppShell>
      {(locale) => {
        const t = getMessages(locale);

        const statusLabel: Record<JobStatus, string> = {
          queued: t.statusQueued,
          running: t.statusRunning,
          succeeded: t.statusSucceeded,
          failed: t.statusFailed,
          failed_stale: t.statusFailedStale,
          paused_quota: t.statusPausedQuota,
          paused_killswitch: t.statusPausedKillswitch,
          cancelled: t.statusCancelled,
        };

        return (
          <div className="space-y-4">
            <h1 className="text-2xl font-bold">{t.libraryTitle}</h1>

            {loading ? (
              <div
                className="h-32 animate-pulse rounded-2xl"
                style={{ backgroundColor: "var(--surface-muted)" }}
              />
            ) : jobs.length === 0 ? (
              <section
                className="space-y-3 rounded-2xl border p-5 text-center"
                style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}
              >
                <p className="text-base" style={{ color: "var(--text-muted)" }}>
                  {t.libraryEmpty}
                </p>
                <Link
                  href="/new"
                  className="inline-flex min-h-12 items-center justify-center rounded-xl px-5 text-base font-bold text-white"
                  style={{ backgroundColor: "var(--primary)" }}
                >
                  {t.libraryCreateFirst}
                </Link>
              </section>
            ) : (
              <div className="space-y-3">
                {jobs.map((job) => (
                  <article
                    key={job.id}
                    className="space-y-3 rounded-2xl border p-4"
                    style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}
                  >
                    <Link href={`/jobs/${job.id}`} className="flex items-center justify-between gap-2">
                      <div>
                        <p className="text-base font-bold">
                          {new Date(job.created_at).toLocaleDateString(locale === "te" ? "te-IN" : "en-US", {
                            month: "short",
                            day: "numeric",
                          })}
                        </p>
                        <p className="text-sm font-mono" style={{ color: "var(--text-muted)" }}>
                          {job.id.slice(0, 8)}
                        </p>
                      </div>
                      <span
                        className="rounded-full px-3 py-1 text-sm font-semibold"
                        style={
                          job.status === "succeeded"
                            ? { backgroundColor: "var(--ok-bg)", color: "var(--ok-text)" }
                            : { backgroundColor: "var(--surface-muted)", color: "var(--text-muted)" }
                        }
                      >
                        {statusLabel[job.status]}
                      </span>
                    </Link>

                    <div className="flex gap-2">
                      {job.output_asset_id && (
                        <button
                          type="button"
                          disabled={busyId === job.id}
                          onClick={() => void toggleKeep(job)}
                          className="min-h-12 flex-1 rounded-xl border px-3 text-base font-semibold disabled:opacity-50"
                          style={{
                            backgroundColor: job.keep ? "var(--primary-soft)" : "var(--surface-muted)",
                            borderColor: "var(--border)",
                          }}
                        >
                          {job.keep ? t.libraryKept : t.libraryKeep}
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busyId === job.id}
                        onClick={() => void deleteJob(job.id, t.libraryDeleteConfirm)}
                        className="min-h-12 rounded-xl border px-4 text-base font-semibold disabled:opacity-50"
                        style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}
                      >
                        {t.libraryDelete}
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </div>
        );
      }}
    </AppShell>
  );
}
