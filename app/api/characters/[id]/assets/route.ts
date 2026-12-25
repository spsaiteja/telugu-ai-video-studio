import { NextResponse } from "next/server";
import { z } from "zod";
import {
  ALL_EXPRESSIONS,
  canUserManageCharacter,
  MAX_CHARACTER_PNG_BYTES,
  MOUTH_STATES,
  validateCharacterPng,
} from "@/lib/character-pack";
import { DEFAULT_STORAGE_CAP_BYTES } from "@/lib/job-machine";
import { createStorageAdapter, MAX_SIGNED_URL_SECONDS } from "@/lib/storage";
import { requireAuthenticatedUser } from "@/lib/supabase-auth";

export const dynamic = "force-dynamic";

const SlotSchema = z.object({
  expression: z.enum(ALL_EXPRESSIONS),
  mouth: z.enum(MOUTH_STATES),
});

/**
 * Upload a transparent PNG sprite for a user-owned custom character (or admin-managed global character).
 * Enforces AC-CHAR-1 (RGBA/tRNS transparency, >=256x256, matching dimensions, 5 MB max) and storage cap.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireAuthenticatedUser(request);
  if (!auth.ok) {
    return NextResponse.json({ ok: false, error: auth.error, code: auth.code }, { status: auth.status });
  }

  const { id: characterId } = await context.params;
  if (!z.string().uuid().safeParse(characterId).success) {
    return NextResponse.json({ ok: false, error: "Invalid character ID." }, { status: 400 });
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ ok: false, error: "Expected multipart form data." }, { status: 400 });
  }

  const parsedSlot = SlotSchema.safeParse({
    expression: form.get("expression"),
    mouth: form.get("mouth"),
  });
  if (!parsedSlot.success) {
    return NextResponse.json({ ok: false, error: "Invalid expression or mouth slot." }, { status: 400 });
  }

  const file = form.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json({ ok: false, error: "PNG file is required." }, { status: 400 });
  }
  if (file.size === 0 || file.size > MAX_CHARACTER_PNG_BYTES) {
    return NextResponse.json(
      { ok: false, error: "PNG file must be between 1 byte and 5 MB." },
      { status: 400 },
    );
  }

  const { user, role, serviceClient } = auth.ctx;
  const [{ data: character }, { data: storageUsed }, { data: capRow }] = await Promise.all([
    serviceClient
      .from("characters")
      .select("id, slug, owner_user_id")
      .eq("id", characterId)
      .maybeSingle(),
    serviceClient.rpc("storage_used"),
    serviceClient.from("app_flags").select("value").eq("key", "storage_cap_bytes").maybeSingle(),
  ]);

  if (!character) {
    return NextResponse.json({ ok: false, error: "Character not found." }, { status: 404 });
  }
  if (!canUserManageCharacter({ owner_user_id: character.owner_user_id as string | null }, user.id, role)) {
    return NextResponse.json({ ok: false, error: "Forbidden." }, { status: 403 });
  }

  const capVal = capRow?.value as { bytes?: number } | number | null;
  const storageCapBytes =
    typeof capVal === "number"
      ? capVal
      : typeof capVal?.bytes === "number"
        ? capVal.bytes
        : DEFAULT_STORAGE_CAP_BYTES;
  if (Number(storageUsed ?? 0) + file.size > storageCapBytes) {
    return NextResponse.json(
      { ok: false, code: "STORAGE_FULL", error: "Storage cap reached. Delete old videos or assets first." },
      { status: 507 },
    );
  }

  const { expression, mouth } = parsedSlot.data;

  // Match dimensions against existing slots for this character
  const { data: existingAssets } = await serviceClient
    .from("character_assets")
    .select("width, height, expression, mouth")
    .eq("character_id", characterId);

  const otherAsset = (existingAssets ?? []).find(
    (a) => !(a.expression === expression && a.mouth === mouth) && a.width && a.height,
  );
  const expectedDims = otherAsset
    ? { width: Number(otherAsset.width), height: Number(otherAsset.height) }
    : null;

  const bytes = new Uint8Array(await file.arrayBuffer());
  let info;
  try {
    info = validateCharacterPng(bytes, expectedDims);
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "Invalid PNG." },
      { status: 400 },
    );
  }

  const ownerUserId = character.owner_user_id as string | null;
  const storageKey = ownerUserId
    ? `characters/users/${ownerUserId}/${character.slug as string}/${expression}_${mouth}.png`
    : `characters/${character.slug as string}/${expression}_${mouth}.png`;

  const storage = createStorageAdapter();
  await storage.uploadPrivate({
    key: storageKey,
    body: bytes,
    contentType: "image/png",
    upsert: true,
  });

  const { data: row, error } = await serviceClient
    .from("character_assets")
    .upsert(
      {
        character_id: characterId,
        expression,
        mouth,
        storage_key: storageKey,
        width: info.width,
        height: info.height,
      },
      { onConflict: "character_id,expression,mouth" },
    )
    .select("*")
    .single();

  if (error) {
    return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  }

  const signedUrl = await storage.createSignedGetUrl(storageKey, MAX_SIGNED_URL_SECONDS);
  return NextResponse.json({ ok: true, asset: { ...row, signed_url: signedUrl } }, { status: 200 });
}
