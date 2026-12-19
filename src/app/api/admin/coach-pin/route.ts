import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { personeliDogrula, yoneticiMi } from "@/lib/staff-session";
import { istemciIp, sinirla, sinirYaniti } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/admin/coach-pin — { coach_id, new_pin }
 *
 * Yalnız YÖNETİCİ (yoneticiMi): e-posta yönetimi veya coaches.is_admin=true
 * koç çerezi. Antrenör şifresi yazımı koç meslektaşa kapalı — şifreyi bilinen
 * bir değere çekip o antrenörün kimliğine bürünme yolu olmasın.
 *
 * NEDEN YENİ UÇ (19.12 güvenlik denetimi Y1): panel bu işi bugüne dek
 * admin_reset_coach_pin_rpc ile istemciden yapıyordu; RPC'nin tek kapısı
 * "auth.uid() null olmasın"dı — Supabase'e KAYIT OLABİLEN HERKES herhangi bir
 * antrenörün şifresini sıfırlayabilirdi. RPC'nin EXECUTE yetkisi
 * anon/authenticated/public'ten geri alındı
 * (supabase/migrations/20261219180000_yonetici_rolu_ve_pin_kaleleri.sql);
 * yazım artık bu uçtan, service-role'e ayrılmış set_coach_pin_rpc ile yapılır
 * (kasa kolonlarına API anahtarıyla doğrudan yazma yok — crypt SQL içinde).
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Antrenör şifresi alfanümerik olabilir (eski RPC ile aynı sınırlar: 4-32).
const SIFRE = /^[\x21-\x7E ]{4,32}$/;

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
  const yonetici = await yoneticiMi(yetki, "Antrenör şifresi değiştirme");
  if (!yonetici.ok) {
    return reddet(yonetici.durum, yonetici.hata, "forbidden");
  }

  const limit = sinirla(`coach-pin:${istemciIp(req)}`, 20, 10 * 60 * 1000);
  if (!limit.izinli) {
    return sinirYaniti(
      limit,
      "Antrenör şifresi için çok fazla deneme. Lütfen biraz bekleyin."
    );
  }

  const govde = (await req.json().catch(() => null)) as {
    coach_id?: unknown;
    new_pin?: unknown;
  } | null;

  const coachId = String(govde?.coach_id ?? "").trim().toLowerCase();
  if (!UUID.test(coachId)) {
    return reddet(400, "Geçerli bir 'coach_id' gerekir.", "bad_request");
  }
  const yeniSifre = String(govde?.new_pin ?? "").trim();
  if (!SIFRE.test(yeniSifre)) {
    return reddet(
      400,
      "Antrenör şifresi 4-32 karakter olmalıdır.",
      "bad_pin"
    );
  }

  let supabase: ReturnType<typeof createServerSupabaseClient>;
  try {
    supabase = createServerSupabaseClient();
  } catch (e) {
    console.error(
      "admin/coach-pin: sunucu istemcisi kurulamadı",
      e instanceof Error ? e.message : e
    );
    return reddet(503, "Sunucu yapılandırması eksik.", "config");
  }

  const { data: antrenor } = await supabase
    .from("coaches")
    .select("id, full_name")
    .eq("id", coachId)
    .maybeSingle();
  if (!antrenor) {
    return reddet(404, "Antrenör kaydı bulunamadı.", "not_found");
  }

  // Kasa yazımı: admin_reset_coach_pin_rpc'nin upsert'inin auth.uid()'suz,
  // yalnız service-role'e grant'li hali (crypt kasa kolonlarıyla RPC içinde
  // temas eder; bu uç kasa kolonlarının hiçbirini okumaz/ret dönmez).
  const { data: kasaSonuc, error: kasaHatasi } = await supabase.rpc(
    "set_coach_pin_rpc",
    {
      p_coach_id: coachId,
      p_new_pin: yeniSifre,
    }
  );
  if (!kasaHatasi && kasaSonuc && (kasaSonuc as { ok?: boolean }).ok === false) {
    return reddet(
      400,
      String((kasaSonuc as { error?: string }).error || "Şifre güncellenemedi."),
      String((kasaSonuc as { kod?: string }).kod || "write_failed")
    );
  }
  if (kasaHatasi) {
    console.error("admin/coach-pin: kasa yazılamadı", {
      sqlstate: (kasaHatasi as { code?: string }).code || "bilinmeyen",
      mesaj: kasaHatasi.message?.slice(0, 200),
    });
    return reddet(
      502,
      `Şifre güncellenemedi (veritabanı hatası ${
        (kasaHatasi as { code?: string }).code || "?"
      }).`,
      "write_failed"
    );
  }

  try {
    await supabase.from("activity_logs").insert({
      actor: yetki.kim,
      action: "Antrenör Şifre Değiştirme",
      details: `${
        (antrenor as { full_name?: string }).full_name || coachId
      } için antrenör şifresi güncellendi.`,
    });
  } catch (e) {
    console.error(
      "admin/coach-pin: denetim kaydı yazılamadı",
      e instanceof Error ? e.message : e
    );
  }

  return NextResponse.json({ ok: true });
}
