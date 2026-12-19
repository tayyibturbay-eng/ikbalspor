import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  STAFF_CEREZ_ADI,
  STAFF_OTURUM_SAAT,
  staffCerezDegeriOluştur,
} from "@/lib/staff-session";
import { OYUNCU_CEREZ_ADI, oyuncuOturDegeriOlustur } from "@/lib/player-session";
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

  // Giriş doğrulaması YALNIZCA veritabanındaki RPC'de yapılır (bcrypt pin_hash
  // + cihaz kilidi). p_role ve p_device_id imzaya dahil edilmeli: DB fonksiyonu
  // (p_code, p_pin, p_role, p_device_id) imzalıdır, eksik adlandırılmış parametre
  // PGRST202 üretip doğrulamayı sessizce bozuyordu.
  const { data: rpcData, error: rpcError } = await supabase.rpc(
    "verify_pin_login_rpc",
    {
      p_code: code,
      p_pin: pin,
      p_role: "player",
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
      const playerId = String(guvenli.id || "");
      const playerCode = String(guvenli.player_code || "");

      // FAZ 2: sporcu yazma işlemlerinde kimlik artık bu imzalı token'dan
      // alınacak. Eskiden istemci player_id'yi localStorage'dan gönderiyordu,
      // yani yayındaki anahtarla herhangi biri BAŞKA sporcunun adına yoklama
      // ve tahmin yazabiliyordu (PlayerQrTab.tsx:204, MatchPredictionCard.tsx:539).
      // Token olmadan da giriş çalışmaya devam eder; yalnızca yeni yazma uçları
      // token ister (kademeli geçiş — bkz. supabase/migrations/...faz2.sql SIRA 1).
      let playerSession: string | null = null;
      if (/^[0-9a-f-]{36}$/i.test(playerId)) {
        try {
          playerSession = oyuncuOturDegeriOlustur(playerId, playerCode);
        } catch (e) {
          console.error("pin-login: sporcu oturumu üretilemedi", e instanceof Error ? e.message : e);
        }
      }

      // Y2 SİNYALİ (19.12 güvenlik denetimi): giriş PIN'i veli telefonunun
      // son 4 hanesiyle AYNIYSA (kulübün varsayılan PIN kuralı) yanıtta
      // varsayilanPin:true döner. İSTEMCİ (mobil v25) bunu görünce "PIN'ini
      // değiştir" uyarısı gösterecek — doğrulama mantığına dokunulmaz,
      // sinyal best-effort'tur (telefon okunamazsa sessizce false).
      let varsayilanPin = false;
      try {
        const { data: telSatiri } = await supabase
          .from("players")
          .select("parent_phone")
          .eq("id", playerId)
          .maybeSingle();
        const son4 = String(
          (telSatiri as { parent_phone?: string } | null)?.parent_phone || ""
        )
          .replace(/\D/g, "")
          .slice(-4);
        varsayilanPin = son4.length === 4 && pin === son4;
      } catch {
        /* sinyal yoksa giriş yine geçerli */
      }

      // Tek NextResponse örneği döndürülür: ayrı bir yanıt üretmek üzerinde
      // ayarlanan çerezi düşürür.
      const yanit = NextResponse.json({
        ok: true,
        player: guvenli,
        ...(playerSession ? { playerSession } : {}),
        ...(varsayilanPin ? { varsayilanPin: true } : {}),
      });
      if (playerSession) {
        yanit.cookies.set(
          OYUNCU_CEREZ_ADI,
          playerSession,
          cerezSecenekleri(process.env.NODE_ENV === "production")
        );
      }
      return yanit;
    }
    // Cihaz kilidi ayrı bir durum kodudur (kullanıcının ne yapacağını bilmesi gerekir).
    if (sonuc.kod === "device_locked") {
      return hata(
        423,
        "Bu sporcu hesabı farklı bir cihaza bağlı. Yeni cihazdan giriş için kulüp yönetiminden cihaz kilidini açtırın.",
        "device_locked"
      );
    }
    // "kod yok" ve "PIN hatalı" AYNI yanıtı verir: geçerli sporcu kodlarının
    // dışarıdan sayılması (enumeration) engellenir.
    return hata(401, "Sporcu kodu veya PIN hatalı.", "wrong_pin");
  }

  // Buraya yalnızca RPC hata döndürdüğünde ulaşılır.
  // PGRST202 → fonksiyon tanımsız; 42883 → pgcrypto kurulu değil.
  // Düz metin PIN okuyan yedek yol güvenlik nedeniyle KALDIRILDI: doğrulama
  // yapılamıyorsa giriş kapatılır, eski/güvensiz akışa sessizce düşülmez.
  console.error("pin-login: verify_pin_login_rpc çağrılamadı", {
    kod: (rpcError as { code?: string }).code,
  });
  return hata(
    503,
    "Giriş doğrulaması sunucu tarafında çalışmıyor. Kulüp yönetiminin Supabase SQL panelinde supabase/migrations/20261201120000_guvenlik_faz1.sql dosyasını çalıştırması gerekiyor.",
    "config"
  );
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

  // Antrenör doğrulaması da veritabanındaki tek RPC'den geçer (bcrypt pin_hash).
  const { data: rpcData, error: rpcError } = await supabase.rpc(
    "verify_pin_login_rpc",
    { p_code: code, p_pin: pin, p_role: "coach" }
  );

  if (rpcError) {
    console.error("pin-login: antrenör doğrulaması çağrılamadı", {
      kod: (rpcError as { code?: string }).code,
    });
    return hata(
      503,
      "Giriş doğrulaması sunucu tarafında çalışmıyor. Kulüp yönetiminin Supabase SQL panelinde supabase/migrations/20261201120000_guvenlik_faz1.sql dosyasını çalıştırması gerekiyor.",
      "config"
    );
  }

  const sonuc = (rpcData ?? {}) as {
    ok?: boolean;
    error?: string;
    kod?: string;
    coach?: Record<string, unknown> | null;
  };

  // Bulunamadı / pasif / hatalı şifre AYNI yanıtı verir: geçerli antrenör
  // kodlarının dışarıdan sayılması (enumeration) engellenir.
  if (!sonuc.ok || !sonuc.coach) {
    return hata(
      401,
      "Antrenör kodu veya şifresi hatalı. Hesabınız pasifse kulüp yönetimiyle görüşün.",
      "wrong_pin"
    );
  }

  const {
    pin: _p,
    pin_hash: _ph,
    ...guvenliAntrenor
  } = sonuc.coach;

  // Tarayıcı HttpOnly cookie ile alır. React Native'de cookie jar olmadığı için
  // aynı değer gövdede de döner; mobil bunu `x-staff-session` başlığıyla gönderir
  // (personeliDogrula her iki kaynağı da kabul ediyor).
  const staffSession = staffCerezDegeriOluştur("coach", code);
  const yanit = NextResponse.json({ ok: true, coach: guvenliAntrenor, staffSession });
  yanit.cookies.set(
    STAFF_CEREZ_ADI,
    staffSession,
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
    // await ŞART: `return sporcuGirisi(...)` yazılırsa promise reddi bu try/catch'e
    // yakalanmaz ve Vercel boş gövdeli 500 döner (canlıda ölçüldü).
    if (rol === "player") return await sporcuGirisi(req, govde);
    if (rol === "coach") return await antrenorGirisi(req, govde);
    return hata(
      400,
      "Geçersiz giriş rolü. Yönetici girişi e-posta ve şifre ile yapılır; buradan yalnızca sporcu (PIN) ve antrenör girişi yapılır."
    );
  } catch (e) {
    // Yapılandırma hataları 400 gibi gösterilmez: kullanıcı hatası değil, sunucu
    // hatasıdır ve kulüp yönetiminin müdahalesi gerekir.
    const mesaj = e instanceof Error ? e.message : String(e);
    console.error("pin-login: beklenmeyen hata", mesaj);
    if (mesaj.includes("Supabase")) {
      return hata(
        503,
        "Giriş servisi sunucu yapılandırması eksik. Kulüp yönetimi Vercel ortam değişkenlerini " +
          "(NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY) kontrol edip yeniden deploy etmeli.",
        "config"
      );
    }
    return hata(400, "İstek çözümlenemedi. Lütfen sayfayı yenileyip tekrar deneyin.");
  }
}

export async function DELETE() {
  const yanit = NextResponse.json({ ok: true });
  const secenekler = {
    ...cerezSecenekleri(process.env.NODE_ENV === "production"),
    maxAge: 0,
  };
  yanit.cookies.set(STAFF_CEREZ_ADI, "", secenekler);
  yanit.cookies.set(OYUNCU_CEREZ_ADI, "", secenekler);
  return yanit;
}
