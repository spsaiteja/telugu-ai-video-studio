import { NextResponse } from "next/server";
import { z } from "zod";
import {
  ALL_EXPRESSIONS,
  MOUTH_STATES,
  validateCharacterPng,
} from "@/lib/character-pack";
import { createStorageAdapter, MAX_SIGNED_URL_SECONDS } from "@/lib/storage";
import { requireAuthenticatedUser } from "@/lib/supabase-auth";

export const dynamic = "force-dynamic";

const MAX_PNG_BYTES = 5 * 1024 * 1024; // 5 MB per expression PNG

const MetaSchema = z.object({
  characterId: z.string().uuid(),
  expression: z.enum(ALL_EXPRESSIONS),
  mouth: z.enum(MOUTH_STATES),
});

export async function POST(request: Request) {
  const auth = await requireAuthenticatedUser(request);
  if (!auth.ok) {
    return NextResponse.json({ ok: false, error: auth.error, code: auth.code }, { status: auth.status });
  }
  if (auth.ctx.role !== "admin") {
    return NextResponse.json({ ok: false, error: "Admin role required." }, { status: 403 });
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ ok: false, error: "Expected multipart form data." }, { status: 400 });
  }

  const parsedMeta = MetaSchema.safeParse({
    characterId: form.get("characterId"),
    expression: form.get("expression"),
    mouth: form.get("mouth"),
  });
  if (!parsedMeta.success) {
    return NextResponse.json({ ok: false, error: "Invalid character asset metadata." }, { status: 400 });
  }

  const file = form.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json({ ok: false, error: "PNG file is required." }, { status: 400 });
  }
  if (file.size === 0 || file.size > MAX_PNG_BYTES) {
    return NextResponse.json({ ok: false, error: "PNG file must be between 1 byte and 5 MB." }, { status: 400 });
  }

  const { serviceClient } = auth.ctx;
  const { characterId, expression, mouth } = parsedMeta.data;

  const { data: character } = await serviceClient
    .from("characters")
    .select("id, slug")
    .eq("id", characterId)
    .maybeSingle();

  if (!character) {
    return NextResponse.json({ ok: false, error: "Character not found." }, { status: 404 });
  }

  // Match dimensions against any existing uploaded asset for this character (AC-CHAR-1)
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

  const storageKey = `characters/${character.slug as string}/${expression}_${mouth}.png`;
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
