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

  // Mobil uygulama duyuruyu hem kulüp panosuna yazdırıp hem push göndermek
  // istiyor. Panoya satırı da burada (sunucu) yazıyoruz: istemcinin
  // club_messages tablosuna doğrudan yazmasına gerek kalmıyor.
  if (govde.announce === true) {
    const gonderen = metinTemizle(govde.senderName, 60) || yetki.kim;
    const gruplar = ageGroups.length > 0 ? ageGroups : ["Tümü"];
    const satirlar = gruplar.map((g) => ({
      sender_name: gonderen,
      age_group: g,
      body,
      message_text: body,
      created_at: new Date().toISOString(),
    }));
    const { error: panoHata } = await supabase.from("club_messages").insert(satirlar);
    if (panoHata) {
      return NextResponse.json(
        { ok: false, error: "Duyuru panoya kaydedilemedi." },
        { status: 502 }
      );
    }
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
