import { createHmac, timingSafeEqual } from "crypto";
import { gizliSir } from "./staff-session";
import {
  OYUNCU_CEREZ_ADI as OYUNCU_CEREZ_ADI_CONTRACT,
  OYUNCU_OTURUM_BASLIGI,
} from "./session-contract";

/**
 * Sporcu oturumu imzası.
 *
 * Neden: sporcu panelindeki yazma işlemleri (QR yoklama, maç tahmini, ödül
 * talebi) `player_id` değerini localStorage'dan alıyordu. localStorage
 * kullanıcıyı doğrulamaz; yayındaki Supabase anahtarıyla anyone şu isteği
 * atabiliyordu:
 *    POST /rest/v1/prayer_attendance {"player_id": "<baska_sporcu>"}
 * Yani yoklama sahteciliği ve puan hırsızlığı mümkündü. Çözüm: giriş RPC'si
 * başarılı olduğunda sunucu, sporcunun KİMLİĞİNİ taşıyan imzalı bir token
 * üretir; yazma uçları player_id'yi gövdeden değil bu token'dan alır.
 *
 * Personel oturumuyla (staff-session.ts) aynı gizli anahtar ve aynı yapı
 * kullanılır; ama rol alanı ayrıdır ki bir antrenör token'ı sporcu yazma
 * ucuyla karışmasın.
 */

// Çerez/başlık adı session-contract.ts'ın tek kopyasından gelir (edge
// middleware de oradan okur); re-export yalnız mevcut import edenleri korur.
export const OYUNCU_CEREZ_ADI = OYUNCU_CEREZ_ADI_CONTRACT;
export const OYUNCU_OTURUM_SAAT = 12;

type OyuncuOturum = {
  /** rol damgası: personel token'ıyla karışmasını engeller */
  t: "player";
  /** players.id */
  p: string;
  /** players.player_code (gösterim ve log için) */
  c: string;
  /** epoch ms */
  exp: number;
};

function imzala(govde: string): string {
  return createHmac("sha256", gizliSir()).update(govde).digest("base64url");
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function oyuncuOturDegeriOlustur(playerId: string, playerCode: string): string {
  if (!UUID.test(playerId)) {
    throw new Error("Sporcu oturumu için geçerli players.id gerekir.");
  }
  const payload: OyuncuOturum = {
    t: "player",
    p: playerId,
    c: playerCode.slice(0, 32),
    exp: Date.now() + OYUNCU_OTURUM_SAAT * 60 * 60 * 1000,
  };
  const govde = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${govde}.${imzala(govde)}`;
}

export function oyuncuOturumDogrula(deger?: string | null): OyuncuOturum | null {
  if (!deger) return null;
  const nokta = deger.lastIndexOf(".");
  if (nokta <= 0) return null;
  const govde = deger.slice(0, nokta);
  const imza = deger.slice(nokta + 1);

  const beklenen = Buffer.from(imzala(govde));
  const gelen = Buffer.from(imza);
  if (beklenen.length !== gelen.length || !timingSafeEqual(beklenen, gelen)) return null;

  try {
    const payload = JSON.parse(Buffer.from(govde, "base64url").toString("utf8")) as OyuncuOturum;
    if (payload.t !== "player") return null;
    if (typeof payload.exp !== "number" || payload.exp < Date.now()) return null;
    if (typeof payload.p !== "string" || !UUID.test(payload.p)) return null;
    return payload;
  } catch {
    return null;
  }
}

export type SporcuDogrulama =
  | { ok: true; playerId: string; playerCode: string }
  | { ok: false; durum: number; hata: string };

/**
 * Yazma uçlarında kullanılır: gövdedeki player_id İPTAL edilir, kimlik
 * yalnızca bu başlıktan/çerezden alınır.
 * Başlık adı mobil ile ortak: x-player-session (React Native'de cookie jar yok).
 */
export async function sporcuyuDogrula(req: Request): Promise<SporcuDogrulama> {
  const baslik = req.headers.get(OYUNCU_OTURUM_BASLIGI);
  const cerez = req.headers.get("cookie")
    ?.split(";")
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${OYUNCU_CEREZ_ADI}=`))
    ?.slice(OYUNCU_CEREZ_ADI.length + 1);

  const oturum = oyuncuOturumDogrula(baslik || undefined) || oyuncuOturumDogrula(cerez);
  if (!oturum) {
    return {
      ok: false,
      durum: 401,
      hata: "Bu işlem için sporcu olarak giriş yapmış olmalısınız.",
    };
  }
  return { ok: true, playerId: oturum.p, playerCode: oturum.c };
}
