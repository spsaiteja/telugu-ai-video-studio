import { NextResponse } from "next/server";
import { filterSelectableCharacters } from "@/lib/character-pack";
import { createStorageAdapter, MAX_SIGNED_URL_SECONDS } from "@/lib/storage";
import { requireAuthenticatedUser } from "@/lib/supabase-auth";

export const dynamic = "force-dynamic";

/**
 * User-facing character picker endpoint (AC-CHAR-2).
 * Regular users ONLY receive `approved = true` characters.
 */
export async function GET(request: Request) {
  const auth = await requireAuthenticatedUser(request);
  if (!auth.ok) {
    return NextResponse.json({ ok: false, error: auth.error, code: auth.code }, { status: auth.status });
  }

  const { role, serviceClient } = auth.ctx;
  const { data: chars, error } = await serviceClient
    .from("characters")
    .select("id, slug, name_en, name_te, description, approved")
    .order("slug", { ascending: true });

  if (error) {
    return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  }

  const visible =
    role === "admin" ? chars ?? [] : filterSelectableCharacters(chars ?? []);

  const charIds = visible.map((c) => c.id as string);
  const { data: assets } = charIds.length
    ? await serviceClient
        .from("character_assets")
        .select("character_id, expression, mouth, storage_key")
        .in("character_id", charIds)
        .eq("expression", "neutral")
        .eq("mouth", "closed")
    : { data: [] };

  let storage: ReturnType<typeof createStorageAdapter> | null = null;
  try {
    storage = createStorageAdapter();
  } catch {
    storage = null;
  }

  const thumbnailByChar = new Map<string, string>();
  if (storage) {
    for (const a of assets ?? []) {
      try {
        const url = await storage.createSignedGetUrl(
          a.storage_key as string,
          MAX_SIGNED_URL_SECONDS,
        );
        thumbnailByChar.set(a.character_id as string, url);
      } catch {
        // Non-fatal if an object hasn't been uploaded yet.
      }
    }
  }

  return NextResponse.json(
    {
      ok: true,
      characters: visible.map((c) => ({
        ...c,
        thumbnail_url: thumbnailByChar.get(c.id as string) ?? null,
      })),
    },
    { status: 200, headers: { "Cache-Control": "no-store" } },
  );
}
