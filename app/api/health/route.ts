import { NextResponse } from "next/server";
import { getAppRuntimeConfig } from "@/lib/config";

export const dynamic = "force-dynamic";

export async function GET() {
  const config = getAppRuntimeConfig();

  return NextResponse.json(
    {
      ok: true,
      status: "ok",
      phase: 0,
      commit: config.commitSha,
      environment: config.environment,
      storage_backend: config.storageBackend,
      worker_backend: config.workerBackend,
      cron_enabled: config.cronEnabled,
      sandbox_persistent: config.sandboxPersistent,
      timestamp: new Date().toISOString(),
    },
    {
      status: 200,
      headers: {
        "Cache-Control": "no-store",
      },
    },
  );
}
