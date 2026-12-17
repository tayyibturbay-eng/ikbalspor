import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { kulupPushGonder } from "@/lib/club-push";
import { personeliDogrula } from "@/lib/staff-session";
import { istemciIp, metinTemizle, sinirla, sinirYaniti } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Receipt yoklaması gönderime ~5-7 sn ekler; Vercel'in varsayılan (10 sn)
// zaman aşımına takılmaması için açıkça yükseltilir (Hobi planı üst sınırı).
export const maxDuration = 60;

export async function POST(req: Request) {
  const yetki = await personeliDogrula(req);
  if (!yetki.ok) {
    return NextResponse.json(
      { ok: false, error: yetki.hata },
      { status: yetki.durum }
    );
  }

  const limit = sinirla(`push:${istemciIp(req)}`, 40, 10 * 60 * 1000);
  if (!limit.izinli) {
    return sinirYaniti(
      limit,
      "Çok kısa sürede fazla bildirim gönderimi. Lütfen bekleyip tekrar deneyin."
    );
  }

  const kimlikLimit = sinirla(`push-kim:${yetki.kim}`, 20, 10 * 60 * 1000);
  if (!kimlikLimit.izinli) {
    return sinirYaniti(
      kimlikLimit,
      "Bu hesapla çok kısa sürede fazla bildirim gönderildi. Lütfen bekleyip tekrar deneyin."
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

  const parsedGroups = Array.isArray(govde.ageGroups)
    ? govde.ageGroups
        .map((g) => metinTemizle(g, 40))
        .filter(Boolean)
        .slice(0, 16)
    : [];
  const ageGroups = parsedGroups.length > 0 ? parsedGroups : ["Tümü"];

  // Tek/birkaç sporcuya hedefli bildirim (belge talebi, onay, ret vb.).
  // UUID görünen değerler kabul edilir; doluyken yaş grubu filtresi yok sayılır.
  const hedefOyuncular = Array.isArray(govde.playerIds)
    ? govde.playerIds
        .map((v) => (typeof v === "string" ? v.trim().toLowerCase() : ""))
        .filter((v) =>
          /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v)
        )
        .slice(0, 50)
    : [];

  // Kitle ayrımı: "sporcu" | "veli" | "herkes". Gönderilmezse "herkes" →
  // bu alan eklenmeden önceki tüm çağıranların (auto-notify, eski panel)
  // davranışı birebir korunur.
  const kitleHam =
    typeof govde.kitle === "string"
      ? govde.kitle
      : typeof govde.audience === "string"
      ? govde.audience
      : "";
  const kitleNorm = kitleHam.trim().toLocaleLowerCase("tr-TR");
  const kitle: "sporcu" | "veli" | "herkes" =
    kitleNorm === "veli"
      ? "veli"
      : kitleNorm === "sporcu" || kitleNorm === "oyuncu"
      ? "sporcu"
      : "herkes";

  let supabase;
  try {
    supabase = createServerSupabaseClient();
  } catch {
    return NextResponse.json(
      { ok: false, error: "Sunucu Supabase yapılandırması eksik." },
      { status: 503 }
    );
  }

  if (govde.announce === true) {
    const gonderen = metinTemizle(govde.senderName, 60) || yetki.kim;
    const satirlar = ageGroups.map((g) => ({
      sender_name: gonderen,
      age_group: g,
      body,
      message_text: body,
      created_at: new Date().toISOString(),
      // Pano kaydı da seçilen ses/ikonu taşısın (web bildirim listesi bunları gösteriyor).
      ...(typeof govde.sound === "string" && govde.sound ? { sound_key: govde.sound } : {}),
      ...(typeof govde.iconUrl === "string" && govde.iconUrl ? { icon_url: govde.iconUrl } : {}),
      ...(typeof govde.imageUrl === "string" && govde.imageUrl ? { image_url: govde.imageUrl } : {}),
    }));
    const { error: panoHata } = await supabase
      .from("club_messages")
      .insert(satirlar);
    if (panoHata) {
      return NextResponse.json(
        { ok: false, error: "Duyuru panoya kaydedilemedi." },
        { status: 502 }
      );
    }
  }

  const ttlHam = Number(govde.ttlSeconds);
  const sonuc = await kulupPushGonder({
    supabase,
    ageGroups,
    kitle,
    playerIds: hedefOyuncular.length > 0 ? hedefOyuncular : undefined,
    title,
    body,
    imageUrl: typeof govde.imageUrl === "string" ? govde.imageUrl : undefined,
    iconUrl: typeof govde.iconUrl === "string" ? govde.iconUrl : undefined,
    soundKey: typeof govde.sound === "string" ? govde.sound : undefined,
    ttlSaniye: Number.isFinite(ttlHam) && ttlHam > 0 ? ttlHam : undefined,
  });

  if (sonuc.error) {
    return NextResponse.json(
      {
        ok: false,
        error: sonuc.error,
        sentCount: sonuc.sentCount,
        total: sonuc.total,
        removedInvalid: sonuc.removedInvalid,
        failed: sonuc.failed,
        rejected: sonuc.rejected,
      },
      { status: 502 }
    );
  }

  return NextResponse.json({
    ok: true,
    sentCount: sonuc.sentCount,
    total: sonuc.total,
    removedInvalid: sonuc.removedInvalid,
    failed: sonuc.failed,
    rejected: sonuc.rejected,
    delivered: sonuc.delivered ?? 0,
    undelivered: sonuc.undelivered ?? 0,
    pendingReceipt: sonuc.pendingReceipt ?? 0,
    ...(sonuc.uyari ? { uyari: sonuc.uyari } : {}),
  });
}