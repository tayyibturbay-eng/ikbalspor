import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { personeliDogrula, yoneticiMi } from "@/lib/staff-session";
import { istemciIp, sinirla, sinirYaniti } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/admin/coach-role — { coach_id, is_admin }
 *
 * Yalnız YÖNETİCİ (personeliDogrula + yoneticiMi — coach-pin ile aynı kapı ve
 * aynı 403 şekli): coaches.is_admin ROL KASASI kolonudur (19.12 O1 dikey rol
 * kapısı). /api/admin/record bu kolonu KANIT_KOLONLAR reddiyle her zaman
 * düşürür — genel personel yazma ucu üzerinden kimse kendine/başkasına
 * yöneticilik atayamamalı. K1 (SIRA 3) sonrasında panelin bu kolonu yazabileceği
 * TEK yol bu uçtur: hedef yalnız tek kolon, service-role update, denetim
 * activity_logs'a (aktör + koç + eski→yeni değer).
 *
 * Migration 20261219180000 (canlıda koştu) kolonu `boolean not null default
 * true` olarak ekledi. Kolonun henüz olmadığı bir ortamda update 42703'e düşer;
 * bu uç onu "migration_pending" koduyla açıklar — CoachesTab eski kolon-yok
 * fallback'inin açıklayıcı metnini bu kodla gösterir.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function reddet(durum: number, error: string, kod?: string) {
  return NextResponse.json(
    { ok: false, error, ...(kod ? { kod } : {}) },
    { status: durum }
  );
}

export async function POST(req: Request) {
  const yetki = await personeliDogrula(req);
  if (!yetki.ok) {
    return reddet(
      yetki.durum,
      yetki.durum === 401
        ? "Oturumunuz düşmüş — lütfen yeniden giriş yapın."
        : yetki.hata,
      yetki.durum === 401 ? "staff_session_missing" : "forbidden"
    );
  }
  const yonetici = await yoneticiMi(yetki, "Yönetici rolü değiştirme");
  if (!yonetici.ok) {
    return reddet(yonetici.durum, yonetici.hata, "forbidden");
  }

  const limit = sinirla(`coach-role:${istemciIp(req)}`, 20, 10 * 60 * 1000);
  if (!limit.izinli) {
    return sinirYaniti(
      limit,
      "Rol değişikliği için çok fazla deneme. Lütfen biraz bekleyin."
    );
  }

  const govde = (await req.json().catch(() => null)) as {
    coach_id?: unknown;
    is_admin?: unknown;
  } | null;

  const coachId = String(govde?.coach_id ?? "").trim().toLowerCase();
  if (!UUID.test(coachId)) {
    return reddet(400, "Geçerli bir 'coach_id' gerekir.", "bad_request");
  }
  const yeniRol = govde?.is_admin;
  if (typeof yeniRol !== "boolean") {
    return reddet(400, "'is_admin' alanı true/false olmalıdır.", "bad_request");
  }

  let supabase: ReturnType<typeof createServerSupabaseClient>;
  try {
    supabase = createServerSupabaseClient();
  } catch (e) {
    console.error(
      "admin/coach-role: sunucu istemcisi kurulamadı",
      e instanceof Error ? e.message : e
    );
    return reddet(503, "Sunucu yapılandırması eksik.", "config");
  }

  // Eski değer denetim satırı için okunur (id + ad + rol tek turda — ucuz).
  // Kolon henüz yoksa bu okuma da patlar: is_admin'siz ikinci denemeyle varlık
  // kontrolü yine yapılır, eski değer "?" yazılır; kolon-yok hali asıl
  // update'te "migration_pending" olarak yakalanır.
  type CoachSatiri = { id?: string; full_name?: string; is_admin?: boolean };
  let antrenor: CoachSatiri | null = null;
  let eskiRol: boolean | null = null;
  const ilkOkuma = await supabase
    .from("coaches")
    .select("id, full_name, is_admin")
    .eq("id", coachId)
    .maybeSingle();
  if (ilkOkuma.error && /is_admin/.test(String(ilkOkuma.error.message || ""))) {
    const ikinci = await supabase
      .from("coaches")
      .select("id, full_name")
      .eq("id", coachId)
      .maybeSingle();
    antrenor = (ikinci.data as CoachSatiri | null) ?? null;
  } else {
    antrenor = (ilkOkuma.data as CoachSatiri | null) ?? null;
    if (antrenor && typeof antrenor.is_admin === "boolean") {
      eskiRol = antrenor.is_admin;
    }
  }
  if (!antrenor) {
    return reddet(404, "Antrenör kaydı bulunamadı.", "not_found");
  }

  if (eskiRol === yeniRol) {
    // Değişiklik yok: boş yazma ve boş denetim satırı üretme.
    return NextResponse.json({ ok: true, is_admin: yeniRol, degisiklik: false });
  }

  const { error: yazimHatasi } = await supabase
    .from("coaches")
    .update({ is_admin: yeniRol })
    .eq("id", coachId);
  if (yazimHatasi) {
    const mesaj = String(yazimHatasi.message || "");
    if (/is_admin/.test(mesaj) || yazimHatasi.code === "42703") {
      return reddet(
        502,
        "Sunucuda 'coaches.is_admin' kolonu henüz yok — migration 20261219180000 bekleniyor.",
        "migration_pending"
      );
    }
    console.error("admin/coach-role: rol yazılamadı", {
      sqlstate: (yazimHatasi as { code?: string }).code || "bilinmeyen",
      mesaj: mesaj.slice(0, 200),
    });
    return reddet(
      502,
      `Rol güncellenemedi (veritabanı hatası ${
        (yazimHatasi as { code?: string }).code || "?"
      }).`,
      "write_failed"
    );
  }

  const rolEtiketi = (v: boolean | null) =>
    v === null ? "?" : v ? "yönetici" : "antrenör";
  try {
    await supabase.from("activity_logs").insert({
      actor: yetki.kim,
      action: "Antrenör Rol Değiştirme",
      details: `${
        (antrenor as { full_name?: string }).full_name || coachId
      } (${coachId}) — yönetici rolü: ${rolEtiketi(eskiRol)} → ${rolEtiketi(
        yeniRol
      )}.`,
    });
  } catch (e) {
    console.error(
      "admin/coach-role: denetim kaydı yazılamadı",
      e instanceof Error ? e.message : e
    );
  }

  return NextResponse.json({ ok: true, is_admin: yeniRol, degisiklik: true });
}
