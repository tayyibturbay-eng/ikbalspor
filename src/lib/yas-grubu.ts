import { AGE_GROUPS } from "@/types/club";

/**
 * YAŞ GRUBU NORMALİZASYONU — tek kaynak.
 *
 * Neden: gönderim tarafı (`club-push.ts`) `player_push_tokens.age_group`
 * değerini SEÇİLEN gruba eşit olduğu için filtreliyor. Veritabanına "Sal",
 * "U-14", "2012" veya boş yazılırsa o cihaz hiçbir hedefli duyuru alamaz —
 * ve hiçbir yerde hata görünmez. Liste tek kaynağı `AGE_GROUPS`; burada yapılan
 * tek şey varyantları o listeye çekmek.
 *
 * `BELIRTILMEMIS_YAS_GRUBU`: `player_push_tokens.age_group` FAZ 2A'dan beri
 * NOT NULL. Sporcunun yaşı boşsa null yazamayız (23502 ile kayıt düşer — tam da
 * "bildirim gelmiyor" şikâyetinin sebeplerinden biri), bu yüzden hedefli
 * duyurulara kapalı ama KULÜP GENELİ ("Tümü") duyurulara açık bir bekçi değeri
 * kullanıyoruz.
 */

export const BELIRTILMEMIS_YAS_GRUBU = "Belirtilmemiş";
export const SAL_GRUBU = "Çorum Süper Amatör Ligi";
export const BUTUN_GRUPLAR = "Tümü";

const HARITA: Record<string, string> = { Ç: "C", Ğ: "G", İ: "I", Ö: "O", Ş: "S", Ü: "U" };

/** Türkçe harfleri ASCII'ye çevirip boşluk/nokta/tireyi atar (karşılaştırma için). */
function iz(s: string): string {
  return s
    .toLocaleUpperCase("tr-TR")
    .replace(/[ÇĞİÖŞÜ]/g, (c) => HARITA[c] || c)
    .replace(/[^A-Z0-9]/g, "");
}

const KANONIK: Map<string, string> = new Map(
  AGE_GROUPS.map((g) => [iz(g), g] as [string, string])
);

export function yasGrubuNormaliz(etik: unknown): string {
  const ham = typeof etik === "string" ? etik.trim() : "";
  if (!ham) return BELIRTILMEMIS_YAS_GRUBU;

  const a = iz(ham);
  if (!a) return BELIRTILMEMIS_YAS_GRUBU;

  if (a === "TUMU" || a === "ALL") return BUTUN_GRUPLAR;
  if (a === "SAL" || a.includes("AMATOR") || a === "CORUMS") return SAL_GRUBU;

  const kanonik = KANONIK.get(a);
  if (kanonik) return kanonik;

  // "U14/2014" gibi birth_date tabanlı etiketler (bkz. age-groups.ts) burada
  // listeye düşürülür: "U14" -> "U14".
  const u = /^U(\d{1,2})$/.exec(a);
  if (u) {
    const aday = `U${u[1].padStart(2, "0")}`;
    const bulundu = AGE_GROUPS.find((g) => g === aday);
    if (bulundu) return bulundu;
  }

  return BELIRTILMEMIS_YAS_GRUBU;
}

/** Hedefli gönderime kapalı mı? (yalnız "Tümü" duyurularını alır) */
export function hedefeKapali(grup: string): boolean {
  return grup === BELIRTILMEMIS_YAS_GRUBU;
}
