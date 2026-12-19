import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { personeliDogrula, yoneticiMi } from "@/lib/staff-session";
import { istemciIp, sinirla, sinirYaniti } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/admin/player-pin — { player_id, new_pin }
 *
 * 17.12 Mobil denetim bulgusu: mobil personel "sporcu PIN'i" alanını
 * admin/record'a gönderiyordu ama KANIT_KOLONLAR whitelist'i `pin`'i sessizce
 * düşürüyor → "Başarılı" yazıyor, sporcu asla girişemiyordu. Web paneli bu işi
 * admin_reset_player_pin_rpc ile yapıyor; O RPC auth.uid() (e-posta oturumu)
 * istediği için mobil personel çereziyle çağrılamaz. Bu uç aynı işi
 * personeliDogrula + service_role (kasa doğrudan yazma yetkisi FAZ1.1) ile
 * yapar: doğrula → player_credentials upsert → denetim kaydı.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PIN = /^[0-9]{4,8}$/;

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

  const limit = sinirla(`player-pin:${istemciIp(req)}`, 30, 10 * 60 * 1000);
  if (!limit.izinli) {
    return sinirYaniti(limit, "PIN sıfırlama için çok fazla deneme. Lütfen bekleyin.");
  }

  const govde = (await req.json().catch(() => null)) as {
    player_id?: unknown;
    new_pin?: unknown;
  } | null;

  const playerId = String(govde?.player_id ?? "").trim().toLowerCase();
  if (!UUID.test(playerId)) {
    return reddet(400, "Geçerli bir 'player_id' gerekir.", "bad_request");
  }
  const newPin = String(govde?.new_pin ?? "").trim();
  if (!PIN.test(newPin)) {
    return reddet(
      400,
      "Yeni PIN 4-8 haneli rakamlardan oluşmalıdır.",
      "bad_pin"
    );
  }

  let supabase: ReturnType<typeof createServerSupabaseClient>;
  try {
    supabase = createServerSupabaseClient();
  } catch (e) {
    console.error(
      "admin/player-pin: sunucu istemcisi kurulamadı",
      e instanceof Error ? e.message : e
    );
    return reddet(503, "Sunucu yapılandırması eksik.", "config");
  }

  const { data: sporcu } = await supabase
    .from("players")
    .select("id, full_name")
    .eq("id", playerId)
    .maybeSingle();
  if (!sporcu) {
    return reddet(404, "Sporcu kaydı bulunamadı.", "not_found");
  }

  // Dikey rol (19.12 O1): MEVCUT sporcunun PIN'ini değiştirme yönetici işi —
  // koç, bir sporcunun PIN'ini bilinen bir değere çekip o hesabı ele
  // geçiremesin. YENİ sporcunun ilk PIN'i (kasa satırı henüz yok) her
  // personele açık kalır: koçun "sporcu ekle + PIN" akışı (mobil
  // StaffPlayersScreen) bilinçli olarak çalışmaya devam eder.
  const yonetici = await yoneticiMi(yetki, "Mevcut sporcunun PIN'ini değiştirme");
  if (!yonetici.ok) {
    const { data: mevcutKasa } = await supabase
      .from("player_credentials")
      .select("player_id")
      .eq("player_id", playerId)
      .maybeSingle();
    if (mevcutKasa) {
      return reddet(yonetici.durum, yonetici.hata, "forbidden");
    }
  }

  // Kasa yazımı: admin_reset_player_pin_rpc'nin yaptığı upsert'in birebir
  // kendisi (crypt + pin_changed), auth.uid() yerine personel çereziyle.
  const { data: kasaSonuc, error: kasaHatasi } = await supabase.rpc(
    "set_player_pin_rpc",
    {
      p_player_id: playerId,
      p_new_pin: newPin,
    }
  );

  // RPC exception yerine jsonb bayrakla da reddedebilir (bad_pin/not_found).
  if (!kasaHatasi && kasaSonuc && (kasaSonuc as { ok?: boolean }).ok === false) {
    return reddet(
      400,
      String((kasaSonuc as { error?: string }).error || "PIN güncellenemedi."),
      String((kasaSonuc as { kod?: string }).kod || "write_failed")
    );
  }

  if (kasaHatasi) {
    // set_player_pin_rpc service_role'e grant'lidir ve pin_changed guard'ı
    // YOKTUR (guard update_player_pin_rpc'de); yine de hata olursa söyle.
    console.error("admin/player-pin: kasa yazılamadı", {
      sqlstate: (kasaHatasi as { code?: string }).code || "bilinmeyen",
      mesaj: kasaHatasi.message?.slice(0, 200),
    });
    return reddet(
      502,
      `PIN güncellenemedi (veritabanı hatası ${
        (kasaHatasi as { code?: string }).code || "?"
      }).`,
      "write_failed"
    );
  }

  try {
    await supabase.from("activity_logs").insert({
      actor: yetki.kim,
      action: "Sporcu PIN Sıfırlama",
      details: `${
        (sporcu as { full_name?: string }).full_name || playerId
      } için PIN güncellendi (panelden/mobilden).`,
    });
  } catch (e) {
    console.error(
      "admin/player-pin: denetim kaydı yazılamadı",
      e instanceof Error ? e.message : e
    );
  }

  return NextResponse.json({
    ok: true,
    oyuncu_adi: String((sporcu as { full_name?: string }).full_name || ""),
  });
}
