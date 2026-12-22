import { createClient, type SupabaseClient, type User } from "@supabase/supabase-js";

export interface AuthenticatedContext {
  user: User;
  role: "user" | "admin";
  dailyJobCap: number;
  serviceClient: SupabaseClient;
}

export type AuthOutcome =
  | { ok: true; ctx: AuthenticatedContext }
  | { ok: false; status: number; code?: string; error: string };

/**
 * Verifies Supabase Auth Bearer token for protected /api routes (AC-CORE-10).
 * Returns 401 when missing/invalid and 503 DB_PAUSED if Supabase is inactive (OQ-01).
 */
export async function requireAuthenticatedUser(
  request: Request,
  env: Record<string, string | undefined> = process.env,
): Promise<AuthOutcome> {
  const url = env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !anonKey || !serviceKey) {
    return {
      ok: false,
      status: 503,
      error: "Supabase environment variables are not configured.",
    };
  }

  const authHeader = request.headers.get("authorization");
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return { ok: false, status: 401, error: "Authentication required." };
  }
  const jwt = authHeader.slice("Bearer ".length).trim();
  if (!jwt) {
    return { ok: false, status: 401, error: "Empty authorization token." };
  }

  try {
    const anonClient = createClient(url, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data, error } = await anonClient.auth.getUser(jwt);
    if (error || !data.user) {
      return { ok: false, status: 401, error: "Invalid or expired session." };
    }

    const serviceClient = createClient(url, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: profile } = await serviceClient
      .from("profiles")
      .select("role, daily_job_cap")
      .eq("id", data.user.id)
      .maybeSingle();

    return {
      ok: true,
      ctx: {
        user: data.user,
        role: profile?.role === "admin" ? "admin" : "user",
        dailyJobCap: typeof profile?.daily_job_cap === "number" ? profile.daily_job_cap : 3,
        serviceClient,
      },
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/ECONNREFUSED|ENOTFOUND|fetch failed|paused|timeout/i.test(msg)) {
      return { ok: false, status: 503, code: "DB_PAUSED", error: "Database appears paused." };
    }
    return { ok: false, status: 500, error: "Authentication check failed." };
  }
}
