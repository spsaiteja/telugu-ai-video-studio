"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { getMessages, type Locale } from "@/lib/i18n";

export interface HealthSnapshot {
  ok: boolean;
  status: string;
  commit: string;
  storageBackend: string;
  workerBackend: string;
  cronEnabled: boolean;
  sandboxPersistent: boolean;
}

interface StudioFoundationProps {
  initialHealth: HealthSnapshot;
}

export function StudioFoundation({ initialHealth }: StudioFoundationProps) {
  const [locale, setLocale] = useState<Locale>("te");
  const [health, setHealth] = useState<HealthSnapshot>(initialHealth);
  const [healthState, setHealthState] = useState<"checking" | "ok" | "error">(
    initialHealth.ok ? "ok" : "error",
  );

  const t = getMessages(locale);

  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  useEffect(() => {
    let active = true;
    const checkHealth = async () => {
      try {
        const res = await fetch("/api/health", { cache: "no-store" });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const data = (await res.json()) as {
          ok: boolean;
          status: string;
          commit: string;
          storage_backend: string;
          worker_backend: string;
          cron_enabled: boolean;
          sandbox_persistent: boolean;
        };
        if (!active) return;
        setHealth({
          ok: data.ok,
          status: data.status,
          commit: data.commit,
          storageBackend: data.storage_backend,
          workerBackend: data.worker_backend,
          cronEnabled: data.cron_enabled,
          sandboxPersistent: data.sandbox_persistent,
        });
        setHealthState(data.ok ? "ok" : "error");
      } catch {
        if (!active) return;
        setHealthState("error");
      }
    };

    void checkHealth();
    return () => {
      active = false;
    };
  }, []);

  const shortCommit = health.commit.slice(0, 7);

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-md flex-col gap-5 px-4 py-6">
      <header className="flex items-start justify-between gap-3">
        <div className="space-y-1">
          <span
            className="inline-block rounded-full px-3 py-1 text-base font-semibold"
            style={{
              backgroundColor: "var(--primary-soft)",
              color: "var(--primary)",
            }}
          >
            {t.phaseBadge}
          </span>
          <h1 className="text-2xl font-bold leading-snug">{t.appTitle}</h1>
          <p className="text-base" style={{ color: "var(--text-muted)" }}>
            {t.appSubtitle}
          </p>
        </div>

        <button
          type="button"
          onClick={() => setLocale((prev) => (prev === "te" ? "en" : "te"))}
          className="min-h-12 shrink-0 rounded-xl border px-4 text-base font-semibold transition-colors"
          style={{
            backgroundColor: "var(--surface)",
            borderColor: "var(--border)",
            color: "var(--text)",
          }}
          aria-label="Toggle language"
        >
          {t.languageToggle}
        </button>
      </header>

      <section
        className="rounded-2xl border p-4 shadow-sm"
        style={{
          backgroundColor: "var(--surface)",
          borderColor: "var(--border)",
        }}
        aria-live="polite"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-lg font-bold">{t.statusCardTitle}</h2>
          <span
            className="rounded-full px-3 py-1 text-base font-semibold"
            style={
              healthState === "ok"
                ? { backgroundColor: "var(--ok-bg)", color: "var(--ok-text)" }
                : {
                    backgroundColor: "var(--warn-bg)",
                    color: "var(--warn-text)",
                  }
            }
          >
            {healthState === "checking"
              ? t.statusChecking
              : healthState === "ok"
                ? t.statusHealthy
                : t.statusUnavailable}
          </span>
        </div>

        <dl className="mt-4 grid grid-cols-2 gap-3 text-base">
          <div
            className="rounded-xl p-3"
            style={{ backgroundColor: "var(--surface-muted)" }}
          >
            <dt style={{ color: "var(--text-muted)" }}>
              {t.statusCommitLabel}
            </dt>
            <dd className="font-mono font-semibold">{shortCommit}</dd>
          </div>
          <div
            className="rounded-xl p-3"
            style={{ backgroundColor: "var(--surface-muted)" }}
          >
            <dt style={{ color: "var(--text-muted)" }}>
              {t.statusStorageLabel}
            </dt>
            <dd className="font-semibold capitalize">{health.storageBackend}</dd>
          </div>
          <div
            className="rounded-xl p-3"
            style={{ backgroundColor: "var(--surface-muted)" }}
          >
            <dt style={{ color: "var(--text-muted)" }}>
              {t.statusWorkerLabel}
            </dt>
            <dd className="font-semibold capitalize">{health.workerBackend}</dd>
          </div>
          <div
            className="rounded-xl p-3"
            style={{ backgroundColor: "var(--surface-muted)" }}
          >
            <dt style={{ color: "var(--text-muted)" }}>{t.statusCronLabel}</dt>
            <dd className="font-semibold">{t.statusCronOff}</dd>
          </div>
        </dl>
      </section>

      <section className="grid grid-cols-2 gap-3">
        <Link
          href="/new"
          className="flex min-h-12 items-center justify-center rounded-xl px-4 text-base font-bold text-white"
          style={{ backgroundColor: "var(--primary)" }}
        >
          {t.navNew}
        </Link>
        <Link
          href="/login"
          className="flex min-h-12 items-center justify-center rounded-xl border px-4 text-base font-semibold"
          style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}
        >
          {t.loginTitle.split(" ")[0]}
        </Link>
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-bold">{t.previewSectionTitle}</h2>

        <article
          className="rounded-2xl border p-4"
          style={{
            backgroundColor: "var(--surface)",
            borderColor: "var(--border)",
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-base font-bold">{t.previewNewVideoTitle}</h3>
            <span
              className="rounded-full px-2.5 py-0.5 text-base"
              style={{
                backgroundColor: "var(--surface-muted)",
                color: "var(--text-muted)",
              }}
            >
              {t.comingSoon}
            </span>
          </div>
          <p className="mt-1.5 text-base" style={{ color: "var(--text-muted)" }}>
            {t.previewNewVideoDesc}
          </p>
        </article>

        <article
          className="rounded-2xl border p-4"
          style={{
            backgroundColor: "var(--surface)",
            borderColor: "var(--border)",
          }}
        >
          <h3 className="text-base font-bold">{t.previewCharactersTitle}</h3>
          <p className="mt-1.5 text-base" style={{ color: "var(--text-muted)" }}>
            {t.previewCharactersDesc}
          </p>
          <div className="mt-3 grid grid-cols-2 gap-2">
            {(["banti", "chitti", "thatha", "ammamma"] as const).map((key) => (
              <div
                key={key}
                className="flex min-h-12 items-center justify-center rounded-xl border text-base font-semibold"
                style={{
                  backgroundColor: "var(--surface-muted)",
                  borderColor: "var(--border)",
                }}
              >
                {t.characters[key]}
              </div>
            ))}
          </div>
        </article>

        <article
          className="rounded-2xl border p-4"
          style={{
            backgroundColor: "var(--surface)",
            borderColor: "var(--border)",
          }}
        >
          <h3 className="text-base font-bold">{t.previewLibraryTitle}</h3>
          <p className="mt-1.5 text-base" style={{ color: "var(--text-muted)" }}>
            {t.previewLibraryDesc}
          </p>
        </article>
      </section>

      <footer
        className="mt-auto rounded-2xl p-4 text-center text-base"
        style={{
          backgroundColor: "var(--surface-muted)",
          color: "var(--text-muted)",
        }}
      >
        {t.privacyNote}
      </footer>
    </main>
  );
}
