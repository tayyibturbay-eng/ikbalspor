import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { kulupPushGonder } from "@/lib/club-push";
import { personeliDogrula } from "@/lib/staff-session";
import { istemciIp, metinTemizle, sinirla, sinirYaniti } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const yetki = await personeliDogrula(req);
  if (!yetki.ok) {
    return NextResponse.json(
      { ok: false, error: yetki.hata },
      { status: yetki.durum }
    );
  }

  const limit = sinirla(`push:${istemciIp(req)}`, 12, 10 * 60 * 1000);
  if (!limit.izinli) {
    return sinirYaniti(
      limit,
      "Çok kısa sürede fazla bildirim gönderimi. Lütfen bekleyip tekrar deneyin."
    );
  }

  const govde = (await req.json().catch(() => null)) as Record<
    string,
    unknown
  > | null;
  if (!govde) {
    return NextResponse.json(
      { ok: false, error: "Geçersiz istek gövdesi." },
      { status: 400 }
    );
  }

  const title = metinTemizle(govde.title, 120);
  const body = metinTemizle(govde.body, 500);
  if (!title || !body) {
    return NextResponse.json(
      { ok: false, error: "Bildirim başlığı ve metni zorunludur." },
      { status: 400 }
    );
  }

  const ageGroups = Array.isArray(govde.ageGroups)
    ? govde.ageGroups
        .map((g) => metinTemizle(g, 40))
        .filter(Boolean)
        .slice(0, 16)
    : [];

  let supabase;
  try {
    supabase = createServerSupabaseClient();
  } catch {
    return NextResponse.json(
      { ok: false, error: "Sunucu Supabase yapılandırması eksik." },
      { status: 503 }
    );
  }

  const sonuc = await kulupPushGonder({
    supabase,
    ageGroups,
    title,
    body,
    imageUrl: typeof govde.imageUrl === "string" ? govde.imageUrl : undefined,
    iconUrl: typeof govde.iconUrl === "string" ? govde.iconUrl : undefined,
    soundKey: typeof govde.sound === "string" ? govde.sound : undefined,
  });

  return NextResponse.json({
    ok: true,
    sentCount: sonuc.sentCount,
    total: sonuc.total,
    removedInvalid: sonuc.removedInvalid,
  });
}
