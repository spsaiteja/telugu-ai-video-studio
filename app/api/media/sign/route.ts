import { NextResponse } from "next/server";
import { createStorageAdapter, MAX_SIGNED_URL_SECONDS } from "@/lib/storage";
import { requireAuthenticatedUser } from "@/lib/supabase-auth";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requireAuthenticatedUser(request);
  if (!auth.ok) {
    return NextResponse.json({ ok: false, error: auth.error, code: auth.code }, { status: auth.status });
  }

  const { searchParams } = new URL(request.url);
  const assetId = searchParams.get("assetId")?.trim();
  if (!assetId) {
    return NextResponse.json({ ok: false, error: "assetId is required." }, { status: 400 });
  }

  const { user, role, serviceClient } = auth.ctx;
  const { data: asset } = await serviceClient
    .from("media_assets")
    .select("id, user_id, storage_key, mime")
    .eq("id", assetId)
    .maybeSingle();

  if (!asset) {
    return NextResponse.json({ ok: false, error: "Media asset not found." }, { status: 404 });
  }
  if (asset.user_id !== user.id && role !== "admin") {
    return NextResponse.json({ ok: false, error: "Forbidden." }, { status: 403 });
  }

  const storage = createStorageAdapter();
  const signedUrl = await storage.createSignedGetUrl(
    asset.storage_key as string,
    MAX_SIGNED_URL_SECONDS,
  );

  return NextResponse.json(
    {
      ok: true,
      assetId: asset.id,
      mime: asset.mime,
      signed_url: signedUrl,
      expires_in_seconds: MAX_SIGNED_URL_SECONDS,
    },
    { status: 200, headers: { "Cache-Control": "no-store" } },
  );
}
