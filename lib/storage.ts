import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { resolveStorageBackend, type StorageBackend } from "@/lib/config";

export const DEFAULT_MEDIA_BUCKET = "telugu-studio-media";
export const MAX_SIGNED_URL_SECONDS = 3600;
/** Conservative MVP app cap: 800 MB of Supabase Free 1 GB storage. */
export const DEFAULT_SUPABASE_STORAGE_CAP_BYTES = 800 * 1024 * 1024;

export interface UploadObjectInput {
  key: string;
  body: Uint8Array | Buffer;
  contentType: string;
  upsert?: boolean;
}

export interface SignedUploadTarget {
  signedUrl: string;
  token: string;
  path: string;
}

export interface StorageBackendAdapter {
  readonly name: StorageBackend;
  uploadPrivate(input: UploadObjectInput): Promise<{ key: string; bytes: number }>;
  createSignedGetUrl(key: string, expiresInSeconds?: number): Promise<string>;
  createSignedUploadUrl(key: string): Promise<SignedUploadTarget>;
  remove(keys: string[]): Promise<void>;
}

export interface StorageClientFactoryOptions {
  supabaseUrl?: string;
  serviceRoleKey?: string;
  bucket?: string;
  maxUploadBytes?: number;
}

export class StorageConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StorageConfigurationError";
  }
}

export class StorageLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StorageLimitError";
  }
}

export function clampSignedUrlTtl(requested?: number): number {
  const ttl = requested ?? MAX_SIGNED_URL_SECONDS;
  if (!Number.isFinite(ttl) || ttl <= 0) {
    return MAX_SIGNED_URL_SECONDS;
  }
  return Math.min(Math.floor(ttl), MAX_SIGNED_URL_SECONDS);
}

/**
 * Supabase Storage implementation (OQ-09 owner decision: MVP default, no credit card).
 * Uses server-side client ONLY inside Next.js API routes — never passed to Sandbox workers.
 */
export class SupabaseStorageAdapter implements StorageBackendAdapter {
  readonly name = "supabase" as const;
  private readonly client: SupabaseClient;
  private readonly bucket: string;
  private readonly maxUploadBytes: number;

  constructor(client: SupabaseClient, bucket = DEFAULT_MEDIA_BUCKET, maxUploadBytes = 50 * 1024 * 1024) {
    this.client = client;
    this.bucket = bucket;
    this.maxUploadBytes = maxUploadBytes;
  }

  async uploadPrivate(input: UploadObjectInput): Promise<{ key: string; bytes: number }> {
    const bytes = input.body.byteLength;
    if (bytes > this.maxUploadBytes) {
      throw new StorageLimitError(
        `Upload size (${bytes} bytes) exceeds per-object cap (${this.maxUploadBytes} bytes).`,
      );
    }

    const { error } = await this.client.storage.from(this.bucket).upload(input.key, input.body, {
      contentType: input.contentType,
      upsert: input.upsert ?? true,
    });

    if (error) {
      throw new Error(`Supabase Storage upload failed: ${error.message}`);
    }

    return { key: input.key, bytes };
  }

  async createSignedGetUrl(key: string, expiresInSeconds?: number): Promise<string> {
    const ttl = clampSignedUrlTtl(expiresInSeconds);
    const { data, error } = await this.client.storage
      .from(this.bucket)
      .createSignedUrl(key, ttl);

    if (error || !data?.signedUrl) {
      throw new Error(
        `Supabase Storage signed URL failed: ${error?.message ?? "no URL returned"}`,
      );
    }

    return data.signedUrl;
  }

  async createSignedUploadUrl(key: string): Promise<SignedUploadTarget> {
    const { data, error } = await this.client.storage
      .from(this.bucket)
      .createSignedUploadUrl(key, { upsert: true });

    if (error || !data?.signedUrl) {
      throw new Error(
        `Supabase Storage signed upload URL failed: ${error?.message ?? "no URL returned"}`,
      );
    }

    return {
      signedUrl: data.signedUrl,
      token: data.token,
      path: data.path,
    };
  }

  async remove(keys: string[]): Promise<void> {
    if (keys.length === 0) return;
    const { error } = await this.client.storage.from(this.bucket).remove(keys);
    if (error) {
      throw new Error(`Supabase Storage remove failed: ${error.message}`);
    }
  }
}

export function createStorageAdapter(
  env: Record<string, string | undefined> = process.env,
  options: StorageClientFactoryOptions = {},
): StorageBackendAdapter {
  const backend = resolveStorageBackend(env.STORAGE_BACKEND);

  if (backend === "r2") {
    throw new StorageConfigurationError(
      "Cloudflare R2 is disabled for MVP (owner decision OQ-09: requires a credit card). Use STORAGE_BACKEND=supabase.",
    );
  }

  const supabaseUrl = options.supabaseUrl ?? env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = options.serviceRoleKey ?? env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceRoleKey) {
    throw new StorageConfigurationError(
      "Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY for Supabase Storage.",
    );
  }

  const bucket = options.bucket ?? env.SUPABASE_STORAGE_BUCKET ?? DEFAULT_MEDIA_BUCKET;
  const client = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  return new SupabaseStorageAdapter(client, bucket, options.maxUploadBytes);
}
