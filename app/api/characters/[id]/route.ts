import { NextResponse } from "next/server";
import { z } from "zod";
import {
  ALLOWED_VOICE_IDS,
  canUserManageCharacter,
  clampVoiceSpeed,
  validateCharacterPack,
  type CharacterAssetSlot,
} from "@/lib/character-pack";
import { createStorageAdapter } from "@/lib/storage";
import { requireAuthenticatedUser } from "@/lib/supabase-auth";

export const dynamic = "force-dynamic";

const UpdateUserCharacterSchema = z.object({
  name_en: z.string().trim().min(1).max(40).optional(),
  name_te: z.string().trim().min(1).max(40).optional(),
  description: z.string().trim().max(200).nullable().optional(),
  voice_id: z.enum(ALLOWED_VOICE_IDS).optional(),
  voice_pitch_semitones: z.number().min(-4).max(4).optional(),
  voice_speed: z.number().min(0.8).max(1.25).optional(),
  license_note: z.string().trim().max(300).nullable().optional(),
  approved: z.boolean().optional(),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireAuthenticatedUser(request);
  if (!auth.ok) {
    return NextResponse.json({ ok: false, error: auth.error, code: auth.code }, { status: auth.status });
  }

  const { id } = await context.params;
  if (!z.string().uuid().safeParse(id).success) {
    return NextResponse.json({ ok: false, error: "Invalid character ID." }, { status: 400 });
  }

  const parsed = UpdateUserCharacterSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: "Invalid character update payload.", details: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const { user, role, serviceClient } = auth.ctx;
  const { data: existing } = await serviceClient
    .from("characters")
    .select("id, owner_user_id")
    .eq("id", id)
    .maybeSingle();

  if (!existing) {
    return NextResponse.json({ ok: false, error: "Character not found." }, { status: 404 });
  }
  if (!canUserManageCharacter({ owner_user_id: existing.owner_user_id as string | null }, user.id, role)) {
    return NextResponse.json({ ok: false, error: "Forbidden." }, { status: 403 });
  }

  const { approved, voice_speed, ...rest } = parsed.data;

  // Enforce complete validated PNG pack (AC-CHAR-1) before enabling/approving any character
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
          error: "Character pack is incomplete or has mismatched dimensions.",
          validation,
        },
        { status: 400 },
      );
    }
  }

  const updatePayload: Record<string, unknown> = { ...rest };
  if (voice_speed !== undefined) updatePayload.voice_speed = clampVoiceSpeed(voice_speed);
  if (approved !== undefined) updatePayload.approved = approved;

  const { data: updated, error } = await serviceClient
    .from("characters")
    .update(updatePayload)
    .eq("id", id)
    .select(
      "id, slug, name_en, name_te, description, voice_id, voice_pitch_semitones, voice_speed, approved, license_note, owner_user_id",
    )
    .single();

  if (error) {
    return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  }

  return NextResponse.json({ ok: true, character: updated }, { status: 200 });
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireAuthenticatedUser(request);
  if (!auth.ok) {
    return NextResponse.json({ ok: false, error: auth.error, code: auth.code }, { status: auth.status });
  }

  const { id } = await context.params;
  if (!z.string().uuid().safeParse(id).success) {
    return NextResponse.json({ ok: false, error: "Invalid character ID." }, { status: 400 });
  }

  const { user, role, serviceClient } = auth.ctx;
  const { data: existing } = await serviceClient
    .from("characters")
    .select("id, owner_user_id")
    .eq("id", id)
    .maybeSingle();

  if (!existing) {
    return NextResponse.json({ ok: false, error: "Character not found." }, { status: 404 });
  }
  if (!canUserManageCharacter({ owner_user_id: existing.owner_user_id as string | null }, user.id, role)) {
    return NextResponse.json({ ok: false, error: "Forbidden." }, { status: 403 });
  }

  // Best-effort cleanup of stored PNG sprites before deleting DB row (cascades character_assets)
  const { data: assets } = await serviceClient
    .from("character_assets")
    .select("storage_key")
    .eq("character_id", id);

  if (assets && assets.length > 0) {
    try {
      const storage = createStorageAdapter();
      await storage.remove(assets.map((a) => a.storage_key as string));
    } catch {
      // Non-fatal: still delete DB record so orphaned rows don't trap the user
    }
  }

  const { error } = await serviceClient.from("characters").delete().eq("id", id);
  if (error) {
    return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  }

  return NextResponse.json({ ok: true, deletedId: id }, { status: 200 });
}
