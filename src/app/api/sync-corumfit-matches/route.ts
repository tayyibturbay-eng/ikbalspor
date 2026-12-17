import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { personeliDogrula } from "@/lib/staff-session";
import { istemciIp, sinirla, sinirYaniti } from "@/lib/rate-limit";
import { corumfitSenkronuCalistir } from "@/lib/corumfit-sync";

export const runtime = "nodejs";
export const maxDuration = 300;
export const dynamic = "force-dynamic";

/**
 * HTTP sarmalayıcı: auth + rate-limit + gövde okuma. Parse/yazım çekirdeği
 * 2026-12-16'da src/lib/corumfit-sync.ts'e taşındı (aynı davranış) ki
 * /api/admin/mac-yenile aynı fonksiyonu sunucu tarafından çağırabilsin.
 */
export async function POST(req: Request) {
  const yetki = await personeliDogrula(req);
  if (!yetki.ok) {
    return NextResponse.json(
      { ok: false, error: yetki.hata },
      { status: yetki.durum }
    );
  }

  const limit = sinirla(`corumfit:${istemciIp(req)}`, 6, 10 * 60 * 1000);
  if (!limit.izinli) {
    return sinirYaniti(
      limit,
      "Senkronizasyon için çok fazla deneme yapıldı. Lütfen biraz bekleyin."
    );
  }

  const govde = (await req.json().catch(() => null)) as Record<
    string,
    unknown
  > | null;

  const tumLiglerIsteniyor =
    govde?.allLeagues === true || govde?.tumLigler === true;

  const sadeceIkbal =
    typeof govde?.onlyIkbal === "boolean" ? govde.onlyIkbal : true;

  const html =
    typeof govde?.html === "string" ? govde.html.slice(0, 2_000_000) : "";

  const url = typeof govde?.url === "string" ? govde.url.trim() : "";

  const sonuc = await corumfitSenkronuCalistir({
    html,
    url,
    tumLiglerIsteniyor,
    sadeceIkbal,
    supabase: createServerSupabaseClient(),
  });

  if (!sonuc.ok) {
    return NextResponse.json(
      { ok: false, error: sonuc.error },
      { status: sonuc.errorDurum ?? 400 }
    );
  }

  return NextResponse.json(sonuc);
}
