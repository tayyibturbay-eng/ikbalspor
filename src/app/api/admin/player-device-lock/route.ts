import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { personeliDogrula } from "@/lib/staff-session";
import { istemciIp, sinirla, sinirYaniti } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Cihaz kilidi sıfırlama: players.bound_device_id := null.
 *
 * Neden ayrı bir uç? /api/admin/record'un jenerik kapısı bound_device_id'yi
 * KANIT_KOLONLAR'da (kimlik kolonları) bilinçli olarak HER istemci yazımında
 * düşürür — kolonu beyaz listeye eklemek, "cihazı yeniden bağlama" yetkisini
 * de jenerik kapıdan geçerli kılardı (bağlama yalnızca pin-login RPC'sinde
 * yapılır, bkz. 20261201140000_guvenlik_faz1_1 migration'ı). Sıfırlama tek
 * kolonlu ve sabit değerli (null) meşru bir yönetim işlemi olduğundan jenerik
 * süzgeç GEVŞETİLMEDEN burada dar bir sunucu kapısıyla yazılır.
 * Desen: /api/admin/media — aynı yetki (personeliDogrula), aynı kalıp.
 *
 * Belirti geçmişi (2026-12-17): mobil personel ekranı jenerik kapıya
 * { veri: { device_id: null } } gönderiyordu; hem kolon adı yanlış
 * (gerçek kolon: bound_device_id) hem de kolon kimlik süzgecinde — kapı
 * "Yazılacak geçerli alan kalmadı. Atılan alanlar: device_id" ile reddediyordu.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function reddet(durum: number, error: string, kod?: string) {
  return NextResponse.json({ ok: false, error, ...(kod ? { kod } : {}) }, { status: durum });
}

export async function POST(req: Request) {
  const yetki = await personeliDogrula(req);
  if (!yetki.ok) return reddet(yetki.durum, yetki.hata, "forbidden");

  // 17.12 KULLANICI KARARI: panel personeli (kod+PIN çerezi — antrenör dahil)
  // cihaz kilidini sıfırlayabilir; telefonunu değiştiren sporcuya yerinde
  // yardım bunun için gerekiyor. A-4 korunuyor: bearer yolunda meta rolü
  // AÇIKÇA coach/antrenör olan hesap yine reddedilir.
  if (yetki.kaynak === "bearer") {
    const rol = (yetki.rol || "").toLowerCase();
    if (rol === "coach" || rol === "antrenor") {
      return reddet(403, "Cihaz kilidi bearer antrenör hesaplarıyla sıfırlanamaz.", "forbidden");
    }
  }

  const limit = sinirla(`cihaz-kilidi:${istemciIp(req)}`, 30, 10 * 60 * 1000);
  if (!limit.izinli) {
    return sinirYaniti(limit, "Çok fazla cihaz sıfırlama denemesi. Lütfen biraz bekleyin.");
  }

  const govde = (await req.json().catch(() => null)) as { player_id?: unknown } | null;
  const playerID = String(govde?.player_id ?? "");
  if (!UUID.test(playerID)) {
    return reddet(400, "Sıfırlama için UUID tipinde 'player_id' zorunlu.", "bad_filter");
  }

  let supabase: ReturnType<typeof createServerSupabaseClient>;
  try {
    supabase = createServerSupabaseClient();
  } catch (e) {
    console.error("admin/player-device-lock: sunucu istemcisi kurulamadı", e instanceof Error ? e.message : e);
    return reddet(503, "Sunucu yapılandırması eksik.", "config");
  }

  // Doğrudan yazım: hedef tek kolon, değer sabit null. service_role anahtarı
  // olmadan (yalnız anon) RLS bu güncellemeyi reddeder — admin/record ile aynı
  // yapılandırma gereksinimi geçerli.
  const { data, error } = await supabase
    .from("players")
    .update({ bound_device_id: null })
    .eq("id", playerID)
    .select("id")
    .maybeSingle();

  if (error) {
    console.error("admin/player-device-lock: yazma reddedildi", {
      kod: error.code || "?",
      mesaj: (error.message || "").slice(0, 300),
    });
    return reddet(
      502,
      `Veritabanı sıfırlamayı reddetti${error.code ? ` (${error.code})` : ""}.`,
      "write_failed"
    );
  }
  if (!data) {
    return reddet(404, "Sporcu bulunamadı.", "not_found");
  }

  // Kim, kimi çözdü — iz bırak; log yazamamak sıfırlamayı geri almaz.
  try {
    await supabase.from("activity_logs").insert({
      actor: yetki.kim,
      action: "Cihaz Kilidi Sıfırlama",
      details: `player_id=${playerID}`,
    });
  } catch {
    // log kritik değil
  }

  return NextResponse.json({ ok: true });
}
