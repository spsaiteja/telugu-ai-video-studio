"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { getMessages, type Locale } from "@/lib/i18n";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

interface AppShellProps {
  children: (locale: Locale) => ReactNode;
  showNav?: boolean;
}

export function AppShell({ children, showNav = true }: AppShellProps) {
  const [locale, setLocale] = useState<Locale>("te");
  const [offline, setOffline] = useState(false);
  const pathname = usePathname();
  const router = useRouter();
  const t = getMessages(locale);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem("tvs_locale");
      if (saved === "en" || saved === "te") {
        setLocale(saved);
      }
    } catch {
      // Ignore storage access errors
    }
  }, []);

  useEffect(() => {
    document.documentElement.lang = locale;
    try {
      window.localStorage.setItem("tvs_locale", locale);
    } catch {
      // Ignore storage access errors
    }
  }, [locale]);

  useEffect(() => {
    const sync = () => setOffline(!navigator.onLine);
    sync();
    window.addEventListener("online", sync);
    window.addEventListener("offline", sync);
    return () => {
      window.removeEventListener("online", sync);
      window.removeEventListener("offline", sync);
    };
  }, []);

  async function signOut() {
    const sb = getSupabaseBrowserClient();
    if (sb) {
      await sb.auth.signOut();
    }
    router.push("/login");
  }

  return (
    <div className="mx-auto flex min-h-screen w-full max-w-md flex-col">
      {offline && (
        <div
          role="alert"
          className="px-4 py-2 text-center text-base font-semibold"
          style={{ backgroundColor: "var(--warn-bg)", color: "var(--warn-text)" }}
        >
          {t.offlineBanner}
        </div>
      )}

      <header className="flex items-center justify-between gap-3 px-4 pt-5 pb-2">
        <Link href="/new" className="text-lg font-bold leading-tight">
          {t.appTitle}
        </Link>
        <button
          type="button"
          onClick={() => setLocale((prev) => (prev === "te" ? "en" : "te"))}
          className="min-h-12 shrink-0 rounded-xl border px-4 text-base font-semibold"
          style={{
            backgroundColor: "var(--surface)",
            borderColor: "var(--border)",
            color: "var(--text)",
          }}
        >
          {t.languageToggle}
        </button>
      </header>

      <main className="flex flex-1 flex-col gap-4 px-4 pb-24 pt-2">{children(locale)}</main>

      {showNav && (
        <nav
          className="fixed bottom-0 left-1/2 z-20 flex w-full max-w-md -translate-x-1/2 items-center justify-around border-t px-2 py-2"
          style={{
            backgroundColor: "var(--surface)",
            borderColor: "var(--border)",
          }}
          aria-label="Primary"
        >
          <Link
            href="/new"
            className="flex min-h-12 flex-1 items-center justify-center rounded-xl text-base font-semibold"
            style={
              pathname === "/new"
                ? { backgroundColor: "var(--primary-soft)", color: "var(--primary)" }
                : { color: "var(--text-muted)" }
            }
          >
            + {t.navNew}
          </Link>
          <Link
            href="/library"
            className="flex min-h-12 flex-1 items-center justify-center rounded-xl text-base font-semibold"
            style={
              pathname === "/library"
                ? { backgroundColor: "var(--primary-soft)", color: "var(--primary)" }
                : { color: "var(--text-muted)" }
            }
          >
            {t.navLibrary}
          </Link>
          <Link
            href="/characters"
            className="flex min-h-12 flex-1 items-center justify-center rounded-xl text-base font-semibold"
            style={
              pathname === "/characters"
                ? { backgroundColor: "var(--primary-soft)", color: "var(--primary)" }
                : { color: "var(--text-muted)" }
            }
          >
            {t.previewCharactersTitle}
          </Link>
          <button
            type="button"
            onClick={() => void signOut()}
            className="flex min-h-12 flex-1 items-center justify-center rounded-xl text-base font-semibold"
            style={{ color: "var(--text-muted)" }}
          >
            {t.navSignOut}
          </button>
        </nav>
      )}
    </div>
  );
}
