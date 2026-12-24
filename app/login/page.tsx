"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { AppShell } from "@/components/AppShell";
import { getMessages } from "@/lib/i18n";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    const sb = getSupabaseBrowserClient();
    if (!sb) return;
    sb.auth.getSession().then(({ data }) => {
      if (data.session) {
        router.replace("/new");
      }
    });
  }, [router]);

  async function sendMagicLink(e: React.FormEvent) {
    e.preventDefault();
    const sb = getSupabaseBrowserClient();
    if (!sb) {
      setErrorMsg("missing_config");
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    setSent(false);
    const { error } = await sb.auth.signInWithOtp({
      email: email.trim(),
      options: { emailRedirectTo: `${window.location.origin}/new` },
    });
    setBusy(false);
    if (error) {
      setErrorMsg(error.message);
    } else {
      setSent(true);
    }
  }

  async function signInWithGoogle() {
    const sb = getSupabaseBrowserClient();
    if (!sb) {
      setErrorMsg("missing_config");
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    const { error } = await sb.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: `${window.location.origin}/new` },
    });
    if (error) {
      setBusy(false);
      setErrorMsg(error.message);
    }
  }

  return (
    <AppShell showNav={false}>
      {(locale) => {
        const t = getMessages(locale);
        return (
          <section
            className="mt-6 space-y-5 rounded-2xl border p-5 shadow-sm"
            style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}
          >
            <div className="space-y-1">
              <h1 className="text-2xl font-bold">{t.loginTitle}</h1>
              <p className="text-base" style={{ color: "var(--text-muted)" }}>
                {t.loginSubtitle}
              </p>
            </div>

            <form onSubmit={(e) => void sendMagicLink(e)} className="space-y-4">
              <label className="block space-y-1.5 text-base font-semibold">
                <span>{t.loginEmailLabel}</span>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder={t.loginEmailPlaceholder}
                  className="min-h-12 w-full rounded-xl border px-3 text-base"
                  style={{ backgroundColor: "var(--bg)", borderColor: "var(--border)" }}
                />
              </label>

              <button
                type="submit"
                disabled={busy || !email.trim()}
                className="min-h-12 w-full rounded-xl px-4 text-base font-bold text-white disabled:opacity-50"
                style={{ backgroundColor: "var(--primary)" }}
              >
                {busy ? t.loginSending : t.loginMagicBtn}
              </button>
            </form>

            <button
              type="button"
              disabled={busy}
              onClick={() => void signInWithGoogle()}
              className="min-h-12 w-full rounded-xl border px-4 text-base font-semibold disabled:opacity-50"
              style={{ backgroundColor: "var(--surface-muted)", borderColor: "var(--border)" }}
            >
              {t.loginGoogleBtn}
            </button>

            {sent && (
              <p
                className="rounded-xl p-3 text-base font-semibold"
                style={{ backgroundColor: "var(--ok-bg)", color: "var(--ok-text)" }}
              >
                {t.loginSent}
              </p>
            )}

            {errorMsg && (
              <p
                className="rounded-xl p-3 text-base font-semibold"
                style={{ backgroundColor: "var(--warn-bg)", color: "var(--warn-text)" }}
              >
                {errorMsg === "missing_config" ? t.loginMissingConfig : errorMsg}
              </p>
            )}

            <p className="pt-2 text-center text-base" style={{ color: "var(--text-muted)" }}>
              {t.privacyNote}
            </p>
          </section>
        );
      }}
    </AppShell>
  );
}
