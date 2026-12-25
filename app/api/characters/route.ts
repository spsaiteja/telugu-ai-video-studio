import { NextResponse } from "next/server";
import { z } from "zod";
import {
  ALLOWED_VOICE_IDS,
  buildUserCharacterSlug,
  clampVoiceSpeed,
  filterSelectableCharacters,
  MAX_CUSTOM_CHARACTERS_PER_USER,
  validateCharacterPack,
  type CharacterAssetSlot,
} from "@/lib/character-pack";
import { createStorageAdapter, MAX_SIGNED_URL_SECONDS } from "@/lib/storage";
import { requireAuthenticatedUser } from "@/lib/supabase-auth";

export const dynamic = "force-dynamic";

const CreateUserCharacterSchema = z.object({
  name_en: z.string().trim().min(1).max(40),
  name_te: z.string().trim().min(1).max(40),
  description: z.string().trim().max(200).optional(),
  voice_id: z.enum(ALLOWED_VOICE_IDS).default("piper_padmavathi"),
  voice_pitch_semitones: z.number().min(-4).max(4).default(0),
  voice_speed: z.number().min(0.8).max(1.25).default(1.0),
  license_note: z.string().trim().max(300).optional(),
});

/**
 * User-facing character picker & list endpoint (AC-CHAR-2 + custom characters).
 * - Regular users receive approved global characters PLUS their own custom characters.
 * - Admins receive all characters.
 */
export async function GET(request: Request) {
  const auth = await requireAuthenticatedUser(request);
  if (!auth.ok) {
    return NextResponse.json({ ok: false, error: auth.error, code: auth.code }, { status: auth.status });
  }

  const { user, role, serviceClient } = auth.ctx;
  const { data: chars, error } = await serviceClient
    .from("characters")
    .select(
      "id, slug, name_en, name_te, description, voice_id, voice_pitch_semitones, voice_speed, approved, license_note, owner_user_id",
    )
    .order("slug", { ascending: true });

  if (error) {
    return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  }

  const visible =
    role === "admin"
      ? chars ?? []
      : filterSelectableCharacters(chars ?? [], user.id);

  const charIds = visible.map((c) => c.id as string);
  const { data: assets } = charIds.length
    ? await serviceClient
        .from("character_assets")
        .select("id, character_id, expression, mouth, storage_key, width, height")
        .in("character_id", charIds)
    : { data: [] };

  let storage: ReturnType<typeof createStorageAdapter> | null = null;
  try {
    storage = createStorageAdapter();
  } catch {
    storage = null;
  }

  const assetsByChar = new Map<string, Array<Record<string, unknown>>>();
  const thumbnailByChar = new Map<string, string>();

  for (const a of assets ?? []) {
    const cid = a.character_id as string;
    let signedUrl: string | null = null;
    if (storage) {
      try {
        signedUrl = await storage.createSignedGetUrl(
          a.storage_key as string,
          MAX_SIGNED_URL_SECONDS,
        );
      } catch {
        signedUrl = null;
      }
    }
    if (a.expression === "neutral" && a.mouth === "closed" && signedUrl) {
      thumbnailByChar.set(cid, signedUrl);
    }
    const list = assetsByChar.get(cid) ?? [];
    list.push({ ...a, signed_url: signedUrl });
    assetsByChar.set(cid, list);
  }

  return NextResponse.json(
    {
      ok: true,
      characters: visible.map((c) => {
        const cid = c.id as string;
        const ownerUserId = (c.owner_user_id as string | null) ?? null;
        const charAssets = assetsByChar.get(cid) ?? [];
        const isOwner = ownerUserId === user.id;
        return {
          ...c,
          owner_user_id: ownerUserId,
          is_owner: isOwner,
          is_custom: ownerUserId !== null,
          thumbnail_url: thumbnailByChar.get(cid) ?? null,
          ...(isOwner || role === "admin"
            ? {
                assets: charAssets,
                pack_validation: validateCharacterPack(
                  charAssets as unknown as CharacterAssetSlot[],
                ),
              }
            : {}),
        };
      }),
    },
    { status: 200, headers: { "Cache-Control": "no-store" } },
  );
}

/**
 * Create a new private custom character owned by the authenticated user.
 * Starts as `approved = false` until the 4 required transparent PNGs are uploaded & validated.
 */
export async function POST(request: Request) {
  const auth = await requireAuthenticatedUser(request);
  if (!auth.ok) {
    return NextResponse.json({ ok: false, error: auth.error, code: auth.code }, { status: auth.status });
  }

  const parsed = CreateUserCharacterSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: "Invalid character details.", details: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const { user, serviceClient } = auth.ctx;
  const { count: existingCount } = await serviceClient
    .from("characters")
    .select("id", { count: "exact", head: true })
    .eq("owner_user_id", user.id);

  if ((existingCount ?? 0) >= MAX_CUSTOM_CHARACTERS_PER_USER) {
    return NextResponse.json(
      {
        ok: false,
        error: `Custom character limit reached (${MAX_CUSTOM_CHARACTERS_PER_USER} max per user). Delete an unused character first.`,
      },
      { status: 429 },
    );
  }

  const suffix = Math.random().toString(36).slice(2, 6);
  const slug = buildUserCharacterSlug(parsed.data.name_en, user.id, suffix);

  const { data: created, error } = await serviceClient
    .from("characters")
    .insert({
      slug,
      name_en: parsed.data.name_en,
      name_te: parsed.data.name_te,
      description: parsed.data.description ?? null,
      voice_id: parsed.data.voice_id,
      voice_pitch_semitones: parsed.data.voice_pitch_semitones,
      voice_speed: clampVoiceSpeed(parsed.data.voice_speed),
      license_note: parsed.data.license_note ?? "User-provided custom character artwork",
      approved: false,
      owner_user_id: user.id,
    })
    .select(
      "id, slug, name_en, name_te, description, voice_id, voice_pitch_semitones, voice_speed, approved, license_note, owner_user_id",
    )
    .single();

  if (error || !created) {
    return NextResponse.json(
      { ok: false, error: error?.message ?? "Failed to create character." },
      { status: 500 },
    );
  }

  return NextResponse.json(
    {
      ok: true,
      character: {
        ...created,
        is_owner: true,
        is_custom: true,
        thumbnail_url: null,
        assets: [],
        pack_validation: validateCharacterPack([]),
      },
    },
    { status: 201 },
  );
}
