import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  STAFF_CEREZ_ADI,
  STAFF_OTURUM_SAAT,
  staffCerezDegeriOluştur,
} from "@/lib/staff-session";
import { istemciIp, metinTemizle, sinirla, sinirYaniti } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Rol = "player" | "coach";

type IstekGovdesi = {
  role?: unknown;
  code?: unknown;
  pin?: unknown;
  deviceId?: unknown;
};

function hata(
  durum: number,
  mesaj: string,
  kod?: string,
  ek?: Record<string, unknown>
) {
  return NextResponse.json(
    { ok: false, error: mesaj, ...(kod ? { kod } : {}), ...(ek || {}) },
    { status: durum }
  );
}

function isBadRequest(value: unknown, min: number, max: number): string | null {
  if (typeof value !== "string") return "Alan eksik veya geçersiz.";
  const s = value.trim();
  if (s.length < min) return "Alan eksik veya geçersiz.";
  if (s.length > max) return "Alan çok uzun.";
  return null;
}

function cerezSecenekleri(secure: boolean) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure,
    path: "/",
    maxAge: STAFF_OTURUM_SAAT * 60 * 60,
  };
}

/**
 * Katmanlı PIN doğrulaması:
 * 1) pin_hash (bcrypt) varsa → pgcrypto tabanlı `pin_matches` RPC'si denenir.
 * 2) Aksi halde düz `player_pin` / `pin` kolonuyla birebir karşılaştırma.
 * Supabase'e önerilen SQL blokunda her iki yardımcı fonksiyon da veriliyor.
 */
async function gizliPinDogrula(
  supabase: ReturnType<typeof createServerSupabaseClient>,
  pin: string,
  hash?: string | null,
  plain?: string | null
): Promise<{ ok: boolean; yapilandirmaEksigi?: boolean }> {
  const cleanHash = (hash || "").trim();
  if (/^\$2[aby]\$/.test(cleanHash)) {
    const { data, error } = await supabase.rpc("pin_matches", {
      p_pin: pin,
      p_hash: cleanHash,
    });
    if (!error && typeof data === "boolean") return { ok: data };
    if (error && (error as { code?: string }).code !== "PGRST202") {
      return { ok: false };
    }
    // pin_matches RPC yoksa bcrypt doğrulanamaz — düz kolona düş (eski kayıtlar)
    const cleanPlain = (plain || "").trim();
    if (!cleanPlain) return { ok: false, yapilandirmaEksigi: true };
    return { ok: cleanPlain === pin };
  }
  return { ok: (plain || "").trim() === pin };
}

async function sporcuGirisi(req: Request, govde: IstekGovdesi) {
  const kodHata =
    isBadRequest(govde.code, 2, 32) || isBadRequest(govde.pin, 3, 64);
  if (kodHata) return hata(400, kodHata);
  if (govde.deviceId !== undefined && govde.deviceId !== null) {
    const devHata = isBadRequest(govde.deviceId, 4, 128);
    if (devHata) return hata(400, "Cihaz kimliği geçersiz.");
  }

  const code = String(govde.code).trim().toUpperCase();
  const pin = String(govde.pin).trim();
  const deviceId =
    typeof govde.deviceId === "string" ? govde.deviceId.trim() : "";

  const ip = istemciIp(req);
  const limit = sinirla(`pin:player:${ip}:${code}`, 8, 15 * 60 * 1000);
  const globalLimit = sinirla(`pin:player:ip:${ip}`, 40, 60 * 60 * 1000);
  if (!limit.izinli || !globalLimit.izinli) {
    return sinirYaniti(
      !limit.izinli ? limit : globalLimit,
      !limit.izinli
        ? "Bu hesapla çok fazla başarısız deneme yapıldı. Lütfen birkaç dakika sonra tekrar deneyin."
        : "Çok fazla giriş denemesi. Lütfen biraz sonra tekrar deneyin."
    );
  }

  const supabase = createServerSupabaseClient();

  // 1) Tercih: güvenlik-tanımlı RPC (pin_hash + cihaz kilidi tek yerde doğrular)
  const { data: rpcData, error: rpcError } = await supabase.rpc(
    "verify_pin_login_rpc",
    {
      p_code: code,
      p_pin: pin,
      p_device_id: deviceId || null,
    }
  );

  if (!rpcError) {
    const sonuc = (rpcData ?? {}) as {
      ok?: boolean;
      error?: string;
      kod?: string;
      player?: Record<string, unknown> | null;
    };
    if (sonuc.ok && sonuc.player) {
      const { player_pin: _pp, pin_hash: _ph, ...guvenli } = sonuc.player;
      return NextResponse.json({ ok: true, player: guvenli });
    }
    return hata(
      sonuc.kod === "device_locked" ? 423 : 401,
      sonuc.error || "Sporcu kodu veya PIN hatalı.",
      sonuc.kod
    );
  }

  // RPC tanımlı değilse güvenli doğrudan doğrulamaya geç
  if ((rpcError as { code?: string }).code !== "PGRST202") {
    return hata(
      503,
      "Giriş servisi şu anda yanıt vermiyor. Biraz sonra tekrar deneyin — sorun sürerse kulüp yönetimini bilgilendirin."
    );
  }

  // 2) Yedek: doğrudan tablo okuması (SUPABASE_SERVICE_ROLE_KEY yapılandırılmalı)
  const { data: row, error: selectError } = await supabase
    .from("players")
    .select("*")
    .eq("player_code", code)
    .maybeSingle();

  if (selectError) {
    return hata(
      503,
      "Sporcu kayıtlarına şu an ulaşılamıyor. SUPABASE_SERVICE_ROLE_KEY ortam değişkenini ve veritabanı bağlantısını kontrol edin."
    );
  }

  const player = row as
    | (Record<string, unknown> & {
        player_code?: string | null;
        player_pin?: string | null;
        pin_hash?: string | null;
        bound_device_id?: string | null;
        id?: string;
      })
    | null;

  if (!player) {
    return hata(
      404,
      `"${code}" koduyla kayıtlı sporcu bulunamadı. Sporcu kodunuz IKB-101 biçimindedir; emin değilseniz antrenörünüze danışın.`,
      "not_found"
    );
  }

  const pinSonuc = await gizliPinDogrula(
    supabase,
    pin,
    player.pin_hash,
    player.player_pin
  );
  if (!pinSonuc.ok) {
    if (pinSonuc.yapilandirmaEksigi) {
      return hata(
        500,
        "PIN doğrulama yapılandırması eksik: bcrypt pin_hash kayıtları için `pin_matches` fonksiyonu tanımlanmalıdır (Supabase SQL panelinden önerilen SQL'i çalıştırın).",
        "config"
      );
    }
    return hata(
      401,
      "PIN kodu hatalı. Veli telefonunun son 4 hanesi varsayılan PIN olabilir; tekrar deneyin veya yönetiminizden PIN sıfırlayın.",
      "wrong_pin"
    );
  }

  // Cihaz kilidi akışı
  const bound = (player.bound_device_id || "").trim();
  if (bound && deviceId && bound !== deviceId) {
    return hata(
      423,
      "Bu sporcu hesabı farklı bir cihaza bağlı. Yeni cihazdan giriş için kulüp yönetiminden cihaz kilidini açtırın.",
      "device_locked",
      { bound: true }
    );
  }
  if (!bound && deviceId && player.id) {
    // İlk giriş: cihazı bağla (yönetici players.bound_device_id=null yaparak açar)
    await supabase
      .from("players")
      .update({ bound_device_id: deviceId })
      .eq("id", player.id);
  }

  const {
    player_pin: _pp,
    pin_hash: _ph,
    ...guvenliOyuncu
  } = player as Record<string, unknown>;
  return NextResponse.json({ ok: true, player: guvenliOyuncu });
}

async function antrenorGirisi(req: Request, govde: IstekGovdesi) {
  const kodHata =
    isBadRequest(govde.code, 2, 32) || isBadRequest(govde.pin, 3, 64);
  if (kodHata) return hata(400, kodHata);

  const code = String(govde.code).trim().toUpperCase();
  const pin = String(govde.pin).trim();

  const ip = istemciIp(req);
  const limit = sinirla(`pin:coach:${ip}:${code}`, 8, 15 * 60 * 1000);
  const globalLimit = sinirla(`pin:coach:ip:${ip}`, 40, 60 * 60 * 1000);
  if (!limit.izinli || !globalLimit.izinli) {
    return sinirYaniti(
      !limit.izinli ? limit : globalLimit,
      "Çok fazla başarısız antrenör girişi denemesi. Lütfen biraz sonra tekrar deneyin."
    );
  }

  const supabase = createServerSupabaseClient();

  const { data: row, error: selectError } = await supabase
    .from("coaches")
    .select("*")
    .eq("coach_code", code)
    .maybeSingle();

  if (selectError) {
    return hata(
      503,
      "Antrenör kayıtlarına şu an ulaşılamıyor. SUPABASE_SERVICE_ROLE_KEY ortam değişkeninin tanımlı olduğundan emin olun."
    );
  }

  const coach = row as
    | (Record<string, unknown> & {
        pin?: string | null;
        pin_hash?: string | null;
        is_active?: boolean | null;
      })
    | null;

  if (!coach) {
    return hata(
      404,
      `"${code}" antrenör kodu bulunamadı. Kodunuz ANT-1001 biçimindedir; yönetiminizden teyit alabilirsiniz.`,
      "not_found"
    );
  }

  if (coach.is_active === false) {
    return hata(
      403,
      "Antrenör kaydınız pasif durumda. Giriş yapabilmeniz için kulüp yöneticinizden hesabınızı aktif ettirin.",
      "inactive"
    );
  }

  const pinSonuc = await gizliPinDogrula(
    supabase,
    pin,
    coach.pin_hash,
    coach.pin
  );
  if (!pinSonuc.ok) {
    if (pinSonuc.yapilandirmaEksigi) {
      return hata(
        500,
        "PIN doğrulama yapılandırması eksik: bcrypt pin_hash kayıtları için `pin_matches` fonksiyonu tanımlanmalıdır.",
        "config"
      );
    }
    return hata(401, "Antrenör şifresi hatalı.", "wrong_pin");
  }

  const { pin: _p, pin_hash: _ph, ...guvenliAntrenor } = coach as Record<
    string,
    unknown
  >;

  const yanit = NextResponse.json({ ok: true, coach: guvenliAntrenor });
  yanit.cookies.set(
    STAFF_CEREZ_ADI,
    staffCerezDegeriOluştur("coach", code),
    cerezSecenekleri(process.env.NODE_ENV === "production")
  );
  return yanit;
}

export async function POST(req: Request) {
  try {
    const govde = (await req.json().catch(() => null)) as IstekGovdesi | null;
    if (!govde || typeof govde !== "object") {
      return hata(400, "Geçersiz istek gövdesi.");
    }
    const rol = metinTemizle(govde.role, 12).toLowerCase() as Rol;
    if (rol === "player") return sporcuGirisi(req, govde);
    if (rol === "coach") return antrenorGirisi(req, govde);
    return hata(
      400,
      "Geçersiz giriş rolü. Yönetici girişi e-posta ve şifre ile yapılır; buradan yalnızca sporcu (PIN) ve antrenör girişi yapılır."
    );
  } catch {
    return hata(400, "İstek çözümlenemedi. Lütfen sayfayı yenileyip tekrar deneyin.");
  }
}

export async function DELETE() {
  const yanit = NextResponse.json({ ok: true });
  yanit.cookies.set(STAFF_CEREZ_ADI, "", {
    ...cerezSecenekleri(process.env.NODE_ENV === "production"),
    maxAge: 0,
  });
  return yanit;
}
