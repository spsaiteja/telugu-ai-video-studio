import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";
const CHAR_GLOBAL = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CHAR_A = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const CHAR_B = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

const mockAuthState = {
  userId: USER_A,
  role: "user" as "user" | "admin",
  serviceClient: null as unknown as SupabaseClient,
};

const mockStorage = {
  name: "supabase" as const,
  uploadPrivate: vi.fn(async () => ({ key: "k", bytes: 100 })),
  createSignedGetUrl: vi.fn(async (key: string) => `https://signed.example/${key}`),
  createSignedUploadUrl: vi.fn(async () => ({ signedUrl: "https://up", token: "t", path: "p" })),
  remove: vi.fn(async () => undefined),
};

vi.mock("@/lib/supabase-auth", () => ({
  requireAuthenticatedUser: vi.fn(async () => ({
    ok: true,
    ctx: {
      user: { id: mockAuthState.userId },
      role: mockAuthState.role,
      dailyJobCap: 3,
      serviceClient: mockAuthState.serviceClient,
    },
  })),
}));

vi.mock("@/lib/storage", () => ({
  MAX_SIGNED_URL_SECONDS: 3600,
  createStorageAdapter: vi.fn(() => mockStorage),
}));

import { GET as listCharacters, POST as createCharacter } from "@/app/api/characters/route";
import { DELETE as deleteCharacter, PATCH as patchCharacter } from "@/app/api/characters/[id]/route";
import { POST as uploadCharacterAsset } from "@/app/api/characters/[id]/assets/route";

function makePng(colorType: 2 | 6, width = 512, height = 512): Uint8Array {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdrLen = Buffer.alloc(4);
  ihdrLen.writeUInt32BE(13, 0);
  const ihdrType = Buffer.from("IHDR", "ascii");
  const ihdrData = Buffer.alloc(13);
  ihdrData.writeUInt32BE(width, 0);
  ihdrData.writeUInt32BE(height, 4);
  ihdrData.writeUInt8(8, 8);
  ihdrData.writeUInt8(colorType, 9);
  const crc = Buffer.alloc(4);
  const iend = Buffer.from([0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);
  return new Uint8Array(Buffer.concat([sig, ihdrLen, ihdrType, ihdrData, crc, iend]));
}

function makeDb(opts: {
  characters?: Array<Record<string, unknown>>;
  assets?: Array<Record<string, unknown>>;
  ownerCharCount?: number;
  storageUsed?: number;
  storageCap?: number;
}) {
  const chars = opts.characters ?? [
    { id: CHAR_GLOBAL, slug: "banti", name_en: "Banti", name_te: "బంటి", approved: true, owner_user_id: null },
    { id: CHAR_A, slug: "u_111111_raju", name_en: "Raju", name_te: "రాజు", approved: false, owner_user_id: USER_A },
    { id: CHAR_B, slug: "u_222222_gopi", name_en: "Gopi", name_te: "గోపి", approved: true, owner_user_id: USER_B },
  ];
  const assets = opts.assets ?? [];
  let insertedChar: Record<string, unknown> | null = null;
  let deletedCharId: string | null = null;

  const client = {
    rpc: vi.fn(async (fn: string) => {
      if (fn === "storage_used") return { data: opts.storageUsed ?? 0 };
      return { data: 0 };
    }),
    from: vi.fn((table: string) => {
      if (table === "app_flags") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: { value: { bytes: opts.storageCap ?? 800 * 1024 * 1024 } } }),
            }),
          }),
        };
      }
      if (table === "characters") {
        return {
          select: (_cols: string, selOpts?: { count?: string; head?: boolean }) => {
            if (selOpts?.head) {
              return {
                eq: async () => ({ count: opts.ownerCharCount ?? 0, error: null }),
              };
            }
            return {
              order: async () => ({ data: chars, error: null }),
              eq: (_col: string, id: string) => ({
                maybeSingle: async () => ({
                  data: chars.find((c) => c.id === id) ?? null,
                  error: null,
                }),
              }),
            };
          },
          insert: (payload: Record<string, unknown>) => {
            insertedChar = payload;
            return {
              select: () => ({
                single: async () => ({
                  data: { id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", ...payload },
                  error: null,
                }),
              }),
            };
          },
          update: (payload: Record<string, unknown>) => ({
            eq: (_col: string, id: string) => ({
              select: () => ({
                single: async () => ({
                  data: { ...(chars.find((c) => c.id === id) ?? {}), ...payload },
                  error: null,
                }),
              }),
            }),
          }),
          delete: () => ({
            eq: async (_col: string, id: string) => {
              deletedCharId = id;
              return { error: null };
            },
          }),
        };
      }
      if (table === "character_assets") {
        return {
          select: () => ({
            in: async () => ({ data: assets, error: null }),
            eq: async (_col: string, charId: string) => ({
              data: assets.filter((a) => a.character_id === charId),
              error: null,
            }),
          }),
          upsert: (payload: Record<string, unknown>) => ({
            select: () => ({
              single: async () => ({ data: { id: "asset-1", ...payload }, error: null }),
            }),
          }),
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    }),
  } as unknown as SupabaseClient;

  return {
    client,
    getInsertedChar: () => insertedChar,
    getDeletedCharId: () => deletedCharId,
  };
}

describe("/api/characters route ownership & security checks", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthState.userId = USER_A;
    mockAuthState.role = "user";
  });

  it("GET /api/characters returns approved global chars + viewer's own only", async () => {
    const db = makeDb({});
    mockAuthState.serviceClient = db.client;

    const res = await listCharacters(new Request("http://localhost/api/characters"));
    const body = (await res.json()) as { ok: boolean; characters: Array<{ id: string }> };

    expect(res.status).toBe(200);
    expect(body.characters.map((c) => c.id)).toEqual([CHAR_GLOBAL, CHAR_A]);
  });

  it("POST /api/characters forces owner_user_id and approved=false, and enforces 10-char cap", async () => {
    const dbOk = makeDb({ ownerCharCount: 2 });
    mockAuthState.serviceClient = dbOk.client;

    const okRes = await createCharacter(
      new Request("http://localhost/api/characters", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name_en: "Raju", name_te: "రాజు", voice_id: "piper_venkatesh" }),
      }),
    );
    expect(okRes.status).toBe(201);
    expect(dbOk.getInsertedChar()?.owner_user_id).toBe(USER_A);
    expect(dbOk.getInsertedChar()?.approved).toBe(false);

    const dbFull = makeDb({ ownerCharCount: 10 });
    mockAuthState.serviceClient = dbFull.client;

    const fullRes = await createCharacter(
      new Request("http://localhost/api/characters", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name_en: "Extra", name_te: "ఎక్స్‌ట్రా" }),
      }),
    );
    expect(fullRes.status).toBe(429);
  });

  it("PATCH /api/characters/[id] blocks non-owner, blocks global edits by user, and enforces 4 PNGs before approval", async () => {
    const db = makeDb({ assets: [] });
    mockAuthState.serviceClient = db.client;

    const crossUserRes = await patchCharacter(
      new Request(`http://localhost/api/characters/${CHAR_B}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name_en: "Hacked" }),
      }),
      { params: Promise.resolve({ id: CHAR_B }) },
    );
    expect(crossUserRes.status).toBe(403);

    const globalRes = await patchCharacter(
      new Request(`http://localhost/api/characters/${CHAR_GLOBAL}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name_en: "Hacked" }),
      }),
      { params: Promise.resolve({ id: CHAR_GLOBAL }) },
    );
    expect(globalRes.status).toBe(403);

    const incompleteRes = await patchCharacter(
      new Request(`http://localhost/api/characters/${CHAR_A}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ approved: true }),
      }),
      { params: Promise.resolve({ id: CHAR_A }) },
    );
    expect(incompleteRes.status).toBe(400);
  });

  it("DELETE /api/characters/[id] blocks cross-user delete and cleans up owner PNGs", async () => {
    const db = makeDb({
      assets: [{ id: "a1", character_id: CHAR_A, storage_key: "characters/users/u/raju/neutral_closed.png" }],
    });
    mockAuthState.serviceClient = db.client;

    const crossRes = await deleteCharacter(
      new Request(`http://localhost/api/characters/${CHAR_B}`, { method: "DELETE" }),
      { params: Promise.resolve({ id: CHAR_B }) },
    );
    expect(crossRes.status).toBe(403);
    expect(mockStorage.remove).not.toHaveBeenCalled();

    const ownRes = await deleteCharacter(
      new Request(`http://localhost/api/characters/${CHAR_A}`, { method: "DELETE" }),
      { params: Promise.resolve({ id: CHAR_A }) },
    );
    expect(ownRes.status).toBe(200);
    expect(mockStorage.remove).toHaveBeenCalledWith(["characters/users/u/raju/neutral_closed.png"]);
    expect(db.getDeletedCharId()).toBe(CHAR_A);
  });

  it("POST /api/characters/[id]/assets blocks cross-user, opaque PNGs, and storage cap overflow", async () => {
    const makeForm = (bytes: Uint8Array) => {
      const form = new FormData();
      form.append("expression", "neutral");
      form.append("mouth", "closed");
      form.append("file", new File([Buffer.from(bytes)], "sprite.png", { type: "image/png" }));
      return form;
    };

    const db = makeDb({ storageUsed: 0, storageCap: 800 * 1024 * 1024 });
    mockAuthState.serviceClient = db.client;

    const crossRes = await uploadCharacterAsset(
      new Request(`http://localhost/api/characters/${CHAR_B}/assets`, {
        method: "POST",
        body: makeForm(makePng(6)),
      }),
      { params: Promise.resolve({ id: CHAR_B }) },
    );
    expect(crossRes.status).toBe(403);

    const opaqueRes = await uploadCharacterAsset(
      new Request(`http://localhost/api/characters/${CHAR_A}/assets`, {
        method: "POST",
        body: makeForm(makePng(2)),
      }),
      { params: Promise.resolve({ id: CHAR_A }) },
    );
    expect(opaqueRes.status).toBe(400);

    const dbFull = makeDb({ storageUsed: 900, storageCap: 905 });
    mockAuthState.serviceClient = dbFull.client;
    const capRes = await uploadCharacterAsset(
      new Request(`http://localhost/api/characters/${CHAR_A}/assets`, {
        method: "POST",
        body: makeForm(makePng(6)),
      }),
      { params: Promise.resolve({ id: CHAR_A }) },
    );
    expect(capRes.status).toBe(507);
  });
});
