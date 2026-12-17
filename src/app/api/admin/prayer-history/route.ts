import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { personeliDogrula } from "@/lib/staff-session";
import { istemciIp, sinirla, sinirYaniti } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Geçmiş yoklamalarını toplu temizleme: İNAKTİF (is_active=false) tüm
 * prayer_sessions oturumlarını ve onların prayer_attendance kayıtlarını
 * kalıcı olarak siler. Aktif QR oturumuna dokunmaz.
 *
 * Neden ayrı bir uç? /api/admin/record kasıtlı olarak tek satır silmeye izin
 * verir (filtre.id UUID zorunlu, toplu silme yok). "Tüm geçmişi temizle"
 * yüzlerce tekil DELETE isteği demek (istemci başına 240 istek/10 dk limitiyle
 * de çarpışır); bu yüzden dar bir sunucu kapısı olarak burada, tek istekte ve
 * service_role ile yapılır. Desen: /api/admin/player-device-lock — aynı yetki
 * (personeliDogrula), aynı rol bekçisi, aynı iz bırakma.
 *
 * Çağıranlar: mobil StaffQrScreen ("Tüm Geçmiş Yoklamaları Temizle", yönetici
 * onaylı) — web paneli ileride aynı ucu kullanabilir.
 */

function reddet(durum: number, error: string, kod?: string) {
  return NextResponse.json({ ok: false, error, ...(kod ? { kod } : {}) }, { status: durum });
}

export async function POST(req: Request) {
  const yetki = await personeliDogrula(req);
  if (!yetki.ok) return reddet(yetki.durum, yetki.hata, "forbidden");

  // 17.12 KULLANICI KARARI: panel personeli (kod+PIN çerezi — antrenör dahil)
  // geçmiş yoklamaları temizleyebilir. A-4 korunuyor: bearer yolunda meta
  // rolü AÇIKÇA coach/antrenör olan hesap yine reddedilir.
  if (yetki.kaynak === "bearer") {
    const rol = (yetki.rol || "").toLowerCase();
    if (rol === "coach" || rol === "antrenor") {
      return reddet(403, "Geçmiş yoklamaları bearer antrenör hesaplarıyla temizlenemez.", "forbidden");
    }
  }

  const limit = sinirla(`yoklama-temizle:${istemciIp(req)}`, 5, 10 * 60 * 1000);
  if (!limit.izinli) {
    return sinirYaniti(limit, "Çok fazla toplu temizleme denemesi. Lütfen biraz bekleyin.");
  }

  let supabase: ReturnType<typeof createServerSupabaseClient>;
  try {
    supabase = createServerSupabaseClient();
  } catch (e) {
    console.error("admin/prayer-history: sunucu istemcisi kurulamadı", e instanceof Error ? e.message : e);
    return reddet(503, "Sunucu yapılandırması eksik.", "config");
  }

  // 1) Kapsamı belirle: yalnız inaktif oturumlar. Sayıları onay metninde ve
  //    logda kullanacağız.
  const { data: oturumlar, error: okumaHatasi } = await supabase
    .from("prayer_sessions")
    .select("id")
    .eq("is_active", false);
  if (okumaHatasi) {
    console.error("admin/prayer-history: okuma reddedildi", {
      kod: okumaHatasi.code || "?",
      mesaj: (okumaHatasi.message || "").slice(0, 300),
    });
    return reddet(502, "Yoklama geçmişi okunamadı.", "write_failed");
  }

  const oturumIdleri = (oturumlar ?? []).map((s) => String(s.id));
  if (oturumIdleri.length === 0) {
    return NextResponse.json({ ok: true, silinenOturum: 0, silinenKatilim: 0 });
  }

  const { count: katilimSayisi } = await supabase
    .from("prayer_attendance")
    .select("id", { count: "exact", head: true })
    .in("session_id", oturumIdleri);

  // 2) Önce katılım satırları, sonra oturumlar — yarım kalırsa yetim kayıt
  //    yerine silinmemiş oturum kalır (panel/liste onu hâlâ gösterir).
  const { error: silAtt } = await supabase
    .from("prayer_attendance")
    .delete()
    .in("session_id", oturumIdleri);
  if (silAtt) {
    console.error("admin/prayer-history: katılım silme reddedildi", {
      kod: silAtt.code || "?",
      mesaj: (silAtt.message || "").slice(0, 300),
    });
    return reddet(502, `Katılım kayıtları silinemedi${silAtt.code ? ` (${silAtt.code})` : ""}.`, "write_failed");
  }

  const { error: silOturum } = await supabase
    .from("prayer_sessions")
    .delete()
    .in("id", oturumIdleri);
  if (silOturum) {
    console.error("admin/prayer-history: oturum silme reddedildi", {
      kod: silOturum.code || "?",
      mesaj: (silOturum.message || "").slice(0, 300),
    });
    return reddet(502, `Oturumlar silinemedi${silOturum.code ? ` (${silOturum.code})` : ""}.`, "write_failed");
  }

  // 3) İz bırak; log yazamamak temizliği geri almaz (player-device-lock deseni).
  try {
    await supabase.from("activity_logs").insert({
      actor: yetki.kim,
      action: "Geçmiş Yoklamaları Temizleme",
      details: `${oturumIdleri.length} oturum, ${katilimSayisi ?? 0} katılım kaydı silindi.`,
    });
  } catch {
    // log kritik değil
  }

  return NextResponse.json({
    ok: true,
    silinenOturum: oturumIdleri.length,
    silinenKatilim: katilimSayisi ?? 0,
  });
}
