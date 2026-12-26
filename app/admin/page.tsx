"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { getAccessToken } from "@/lib/supabase-browser";

interface StatusPayload {
  kill_switch_on: boolean;
  kill_switch_reason: string;
  storage_used_bytes: number;
  storage_cap_bytes: number;
  sandbox_cpu_used_s: number;
  sandbox_cpu_budget_s: number;
}

export default function AdminDashboardPage() {
  const [jwt, setJwt] = useState("");
  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const [status, setStatus] = useState<StatusPayload | null>(null);
  const [reason, setReason] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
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

  async function loadStatus() {
    setBusy(true);
    setMsg(null);
    const res = await fetch("/api/status", {
      headers: { Authorization: `Bearer ${authToken()}` },
      cache: "no-store",
    });
    const data = (await res.json()) as StatusPayload & { ok?: boolean; error?: string };
    if (!res.ok) {
      setMsg(data.error ?? `HTTP ${res.status}`);
    } else {
      setStatus(data);
      setReason(data.kill_switch_reason ?? "");
    }
    setBusy(false);
  }

  async function toggleKillSwitch(nextOn: boolean) {
    if (!window.confirm(nextOn ? "Pause ALL new video jobs?" : "Resume video jobs?")) return;
    setBusy(true);
    setMsg(null);
    const res = await fetch("/api/admin/kill-switch", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${authToken()}`,
      },
      body: JSON.stringify({ on: nextOn, reason }),
    });
    const data = (await res.json()) as { ok?: boolean; error?: string };
    setMsg(res.ok && data.ok ? (nextOn ? "Kill switch turned ON." : "Kill switch turned OFF.") : data.error ?? `HTTP ${res.status}`);
    await loadStatus();
  }

  async function runCleanup() {
    if (!window.confirm("Delete expired non-kept videos and intermediates?")) return;
    setBusy(true);
    setMsg(null);
    const res = await fetch("/api/admin/cleanup", {
      method: "POST",
      headers: { Authorization: `Bearer ${authToken()}` },
    });
    const data = (await res.json()) as { deleted_count?: number; freed_bytes?: number; error?: string };
    setMsg(
      res.ok
        ? `Cleanup complete: deleted ${data.deleted_count ?? 0} file(s), freed ${Math.round((data.freed_bytes ?? 0) / 1024)} KB.`
        : data.error ?? `HTTP ${res.status}`,
    );
    await loadStatus();
  }

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-3xl flex-col gap-5 px-4 py-6">
      <div className="flex items-center justify-between rounded-xl bg-surface border border-border p-3 text-sm font-semibold">
        <span>Admin Session: {sessionToken ? "Active ✅" : "Not signed in ⚠️"}</span>
        {!sessionToken && <Link href="/login" className="text-primary hover:underline">Sign in</Link>}
      </div>
      <header className="space-y-1">
        <span
          className="inline-block rounded-full px-3 py-1 text-base font-semibold"
          style={{ backgroundColor: "var(--primary-soft)", color: "var(--primary)" }}
        >
          Admin Control Center
        </span>
        <h1 className="text-2xl font-bold">Kill Switch, Budgets &amp; Cleanup</h1>
      </header>

      <section
        className="space-y-3 rounded-2xl border p-4"
        style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}
      >
        <label className="block space-y-1 text-base font-semibold">
          <span>Admin Session: {sessionToken ? "Active — auto-loaded ✅" : "Not signed in ⚠️"}</span>
          {sessionToken ? (
            <span className="text-sm font-normal" style={{ color: "var(--text-muted)" }}>
              Open /login to sign in. You can paste a manual token below if needed.
            </span>
          ) : (
            <Link href="/login" className="text-sm font-semibold text-primary hover:underline">
              Sign in to Studio →
            </Link>
          )}
        </label>
        <button
          type="button"
          onClick={() => setShowManualJwt((prev) => !prev)}
          className="min-h-10 self-start rounded-xl border px-4 text-base font-semibold"
          style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}
        >
          {showManualJwt ? "Hide manual token" : "Use manual token (optional)"}
        </button>
        {showManualJwt && (
          <input
            type="password"
            value={jwt}
            onChange={(e) => setJwt(e.target.value)}
            placeholder="Paste admin access_token (optional)"
            className="min-h-12 w-full rounded-xl border px-3 text-base"
            style={{ backgroundColor: "var(--bg)", borderColor: "var(--border)" }}
          />
        )}
        <button
          type="button"
          disabled={!authToken() || busy}
          onClick={() => void loadStatus()}
          className="min-h-12 rounded-xl px-5 text-base font-bold text-white disabled:opacity-50"
          style={{ backgroundColor: "var(--primary)" }}
        >
          Load Status
        </button>

        {msg && (
          <p
            className="rounded-xl p-3 text-base font-semibold"
            style={{ backgroundColor: "var(--surface-muted)" }}
          >
            {msg}
          </p>
        )}
      </section>

      {status && (
        <section
          className="space-y-4 rounded-2xl border p-4"
          style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="rounded-xl p-3" style={{ backgroundColor: "var(--surface-muted)" }}>
              <p className="text-sm" style={{ color: "var(--text-muted)" }}>Storage Used</p>
              <p className="text-xl font-bold">
                {Math.round(status.storage_used_bytes / (1024 * 1024))} /{" "}
                {Math.round(status.storage_cap_bytes / (1024 * 1024))} MB
              </p>
            </div>
            <div className="rounded-xl p-3" style={{ backgroundColor: "var(--surface-muted)" }}>
              <p className="text-sm" style={{ color: "var(--text-muted)" }}>Monthly Sandbox CPU</p>
              <p className="text-xl font-bold">
                {Math.round(status.sandbox_cpu_used_s)} / {Math.round(status.sandbox_cpu_budget_s)} s
              </p>
            </div>
          </div>

          <div className="space-y-2 border-t pt-4" style={{ borderColor: "var(--border)" }}>
            <h2 className="text-lg font-bold">
              Kill Switch: {status.kill_switch_on ? "ON (Paused)" : "OFF (Active)"}
            </h2>
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Optional reason (e.g. maintenance)"
              className="min-h-12 w-full rounded-xl border px-3 text-base"
              style={{ backgroundColor: "var(--bg)", borderColor: "var(--border)" }}
            />
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void toggleKillSwitch(!status.kill_switch_on)}
                className="min-h-12 rounded-xl px-5 text-base font-bold text-white disabled:opacity-50"
                style={{ backgroundColor: status.kill_switch_on ? "#166534" : "#b91c1c" }}
              >
                {status.kill_switch_on ? "Turn OFF Kill Switch" : "Turn ON Kill Switch"}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void runCleanup()}
                className="min-h-12 rounded-xl border px-5 text-base font-bold disabled:opacity-50"
                style={{ backgroundColor: "var(--surface-muted)", borderColor: "var(--border)" }}
              >
                Run Storage Cleanup
              </button>
            </div>
          </div>
        </section>
      )}

      <nav className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {[
          { href: "/admin/characters", label: "Characters" },
          { href: "/admin/poc", label: "POC Video" },
          { href: "/admin/poc/smoke", label: "Smoke Test" },
          { href: "/admin/tts-bakeoff", label: "TTS Bake-off" },
          { href: "/admin/parler-test", label: "Parler Test" },
          { href: "/new", label: "User App (/new)" },
        ].map((item) => (
          <Link
            key={item.href}
            href={item.href}
            className="flex min-h-12 items-center justify-center rounded-xl border px-3 text-base font-semibold"
            style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}
          >
            {item.label}
          </Link>
        ))}
      </nav>
    </main>
  );
}
