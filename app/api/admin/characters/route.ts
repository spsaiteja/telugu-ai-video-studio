import { NextResponse } from "next/server";
import { z } from "zod";
import {
  ALLOWED_VOICE_IDS,
  clampVoiceSpeed,
  validateCharacterPack,
  type CharacterAssetSlot,
} from "@/lib/character-pack";
import { createStorageAdapter, MAX_SIGNED_URL_SECONDS } from "@/lib/storage";
import { requireAuthenticatedUser } from "@/lib/supabase-auth";

export const dynamic = "force-dynamic";

const UpdateCharacterSchema = z.object({
  id: z.string().uuid(),
  voice_id: z.enum(ALLOWED_VOICE_IDS).optional(),
  voice_pitch_semitones: z.number().min(-4).max(4).optional(),
  voice_speed: z.number().min(0.8).max(1.25).optional(),
  license_note: z.string().trim().max(300).optional(),
  approved: z.boolean().optional(),
});

export async function GET(request: Request) {
  const auth = await requireAuthenticatedUser(request);
  if (!auth.ok) {
    return NextResponse.json({ ok: false, error: auth.error, code: auth.code }, { status: auth.status });
  }
  if (auth.ctx.role !== "admin") {
    return NextResponse.json({ ok: false, error: "Admin role required." }, { status: 403 });
  }

  const { serviceClient } = auth.ctx;
  const [{ data: chars, error }, { data: assets }] = await Promise.all([
    serviceClient.from("characters").select("*").order("slug", { ascending: true }),
    serviceClient.from("character_assets").select("*"),
  ]);

  if (error) {
    return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  }

  let storage: ReturnType<typeof createStorageAdapter> | null = null;
  try {
    storage = createStorageAdapter();
  } catch {
    storage = null;
  }

  const assetsByChar = new Map<string, Array<Record<string, unknown>>>();
  for (const a of assets ?? []) {
    const cid = a.character_id as string;
    let signedUrl: string | null = null;
    if (storage) {
      try {
        signedUrl = await storage.createSignedGetUrl(a.storage_key as string, MAX_SIGNED_URL_SECONDS);
      } catch {
        signedUrl = null;
      }
    }
    const list = assetsByChar.get(cid) ?? [];
    list.push({ ...a, signed_url: signedUrl });
    assetsByChar.set(cid, list);
  }

  return NextResponse.json(
    {
      ok: true,
      characters: (chars ?? []).map((c) => {
        const list = assetsByChar.get(c.id as string) ?? [];
        const validation = validateCharacterPack(list as unknown as CharacterAssetSlot[]);
        return { ...c, assets: list, pack_validation: validation };
      }),
    },
    { status: 200, headers: { "Cache-Control": "no-store" } },
  );
}

export async function PATCH(request: Request) {
  const auth = await requireAuthenticatedUser(request);
  if (!auth.ok) {
    return NextResponse.json({ ok: false, error: auth.error, code: auth.code }, { status: auth.status });
  }
  if (auth.ctx.role !== "admin") {
    return NextResponse.json({ ok: false, error: "Admin role required." }, { status: 403 });
  }

  const parsed = UpdateCharacterSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: "Invalid character update payload.", details: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const { serviceClient } = auth.ctx;
  const { id, approved, voice_speed, ...rest } = parsed.data;

  // Enforce AC-CHAR-1 before approving any character!
  if (approved === true) {
    const { data: assets } = await serviceClient
      .from("character_assets")
      .select("expression, mouth, width, height")
      .eq("character_id", id);
    const validation = validateCharacterPack((assets ?? []) as CharacterAssetSlot[]);
    if (!validation.readyForApproval) {
      return NextResponse.json(
        {
          ok: false,
          error: "Character pack incomplete or invalid; cannot approve yet.",
          pack_validation: validation,
        },
        { status: 400 },
      );
    }
  }

  const updateData: Record<string, unknown> = { ...rest };
  if (approved !== undefined) updateData.approved = approved;
  if (voice_speed !== undefined) updateData.voice_speed = clampVoiceSpeed(voice_speed);

  const { data: updated, error } = await serviceClient
    .from("characters")
    .update(updateData)
    .eq("id", id)
    .select("*")
    .single();

  if (error) {
    return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  }

  return NextResponse.json({ ok: true, character: updated }, { status: 200 });
}
