import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import {
  clampSignedUrlTtl,
  createStorageAdapter,
  MAX_SIGNED_URL_SECONDS,
  StorageConfigurationError,
  StorageLimitError,
  SupabaseStorageAdapter,
} from "@/lib/storage";

function createMockSupabaseStorage() {
  const upload = vi.fn().mockResolvedValue({ error: null });
  const createSignedUrl = vi
    .fn()
    .mockResolvedValue({ data: { signedUrl: "https://example.supabase.co/signed/test" }, error: null });

  const client = {
    storage: {
      from: vi.fn().mockReturnValue({ upload, createSignedUrl }),
    },
  } as unknown as SupabaseClient;

  return { client, upload, createSignedUrl };
}

describe("SupabaseStorageAdapter & storage policy (OQ-09)", () => {
  it("clamps signed URL TTL to <= 1 hour", () => {
    expect(clampSignedUrlTtl(undefined)).toBe(MAX_SIGNED_URL_SECONDS);
    expect(clampSignedUrlTtl(0)).toBe(MAX_SIGNED_URL_SECONDS);
    expect(clampSignedUrlTtl(7200)).toBe(MAX_SIGNED_URL_SECONDS);
    expect(clampSignedUrlTtl(900)).toBe(900);
  });

  it("uploads private objects and generates short-lived signed URLs", async () => {
    const { client, upload, createSignedUrl } = createMockSupabaseStorage();
    const adapter = new SupabaseStorageAdapter(client, "telugu-studio-media", 1024);

    const res = await adapter.uploadPrivate({
      key: "poc/smoke/test.mp4",
      body: Buffer.from("mp4-bytes"),
      contentType: "video/mp4",
    });
    expect(res.bytes).toBe(9);
    expect(upload).toHaveBeenCalledOnce();

    const url = await adapter.createSignedGetUrl("poc/smoke/test.mp4", 99999);
    expect(url).toContain("https://example.supabase.co/signed/");
    expect(createSignedUrl).toHaveBeenCalledWith("poc/smoke/test.mp4", MAX_SIGNED_URL_SECONDS);
  });

  it("rejects oversized uploads exceeding app cap", async () => {
    const { client } = createMockSupabaseStorage();
    const adapter = new SupabaseStorageAdapter(client, "telugu-studio-media", 4);
    await expect(
      adapter.uploadPrivate({
        key: "poc/smoke/big.mp4",
        body: Buffer.from("123456"),
        contentType: "video/mp4",
      }),
    ).rejects.toBeInstanceOf(StorageLimitError);
  });

  it("refuses R2 for MVP per owner decision OQ-09", () => {
    expect(() => createStorageAdapter({ STORAGE_BACKEND: "r2" })).toThrow(
      StorageConfigurationError,
    );
  });

  it("throws clear configuration error when Supabase env vars are missing", () => {
    expect(() => createStorageAdapter({ STORAGE_BACKEND: "supabase" })).toThrow(
      StorageConfigurationError,
    );
  });
});
