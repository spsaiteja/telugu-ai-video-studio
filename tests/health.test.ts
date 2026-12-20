import { describe, expect, it } from "vitest";
import { GET } from "@/app/api/health/route";

describe("GET /api/health", () => {
  it("returns 200 with ok=true, non-persistent sandbox, no cron, and no secrets", async () => {
    const response = await GET();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");

    const body = (await response.json()) as Record<string, unknown>;
    expect(body.ok).toBe(true);
    expect(body.status).toBe("ok");
    expect(body.phase).toBe(0);
    expect(body.storage_backend).toBe("supabase");
    expect(body.worker_backend).toBe("sandbox");
    expect(body.cron_enabled).toBe(false);
    expect(body.sandbox_persistent).toBe(false);
    expect(typeof body.timestamp).toBe("string");

    const serialized = JSON.stringify(body);
    expect(serialized).not.toMatch(/SERVICE_ROLE|API_KEY|SECRET|TOKEN/i);
  });
});
