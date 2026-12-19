import { createHmac, timingSafeEqual } from "crypto";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  DEV_ANAHTAR,
  GIZLI_SIR_MINIMUM_UZUNLUK,
  STAFF_CEREZ_ADI as STAFF_CEREZ_ADI_CONTRACT,
  STAFF_OTURUM_BASLIGI,
  gizliSirNormalizeEt,
} from "@/lib/session-contract";

// Çerez/başlık adı ve imzalama sözleşmesinin TEK KAYNAĞI session-contract.ts'tır
// (edge middleware de oradan okur). Buradaki re-export yalnız mevcut import
// edenleri kırmamak içindir.
export const STAFF_CEREZ_ADI = STAFF_CEREZ_ADI_CONTRACT;
export const STAFF_OTURUM_SAAT = 12;

/**
 * Oturum imzalama anahtarı.
 *
 * GÜVENLİK NOTU: daha önce SESSION_SECRET yoksa anahtar SUPABASE_SERVICE_ROLE_KEY,
 * o da yoksa NEXT_PUBLIC_SUPABASE_ANON_KEY üzerinden türetiliyordu. Anon/publishable
 * anahtar JS paketinde herkese açık yayınlandığı için bu, herhangi bir ziyaretçinin
 * `ikbal_staff` çerezini "admin" olarak taklit edebilmesi demekti. Bu artık kasıtlı
 * olarak REDDEDİLİYOR: üretimde SESSION_SECRET zorunludur.
 *
 * Vercel'de tanımlayın: SESSION_SECRET=<en az 32 karakter rastgele değer>
 *   openssl rand -base64 48
 */
/**
 * Oturum imzasının gizli anahtarı. staff-session ve player-session
 * (src/lib/player-session.ts) aynı anahtarı paylaşır; production'da
 * tanımsızsa KESENLİKLE üretim yapılmaz (throw) — eskiden herkese açık anon
 * anahtardan türetiliyor ve bu da sahte oturum üretmeyi mümkün kılıyordu.
 */
export function gizliSir(): string {
  // Uzunluk eşiği, normalizasyon ve dev anahtarı session-contract.ts'ten gelir;
  // edge doğrulaması (middleware.ts) aynı kuralları aynı modülden okur — sinsi
  // drift artık mümkün değil. Üretimde null tek anlamı taşır: SECRET geçersiz.
  const s = gizliSirNormalizeEt(process.env.SESSION_SECRET);
  if (s.length >= GIZLI_SIR_MINIMUM_UZUNLUK) return s;

  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "SESSION_SECRET eksik veya " +
        GIZLI_SIR_MINIMUM_UZUNLUK +
        " karakterden kısa. Personel oturumu üretilmiyor; " +
        "Vercel proje ayarlarından SESSION_SECRET tanımlayın (openssl rand -base64 48)."
    );
  }

  // Yalnızca yerel geliştirme: sabit, açıkça işaretli bir anahtar.
  return DEV_ANAHTAR;
}

function imzala(govde: string): string {
  return createHmac("sha256", gizliSir()).update(govde).digest("base64url");
}

export type StaffOturum = { r: "admin" | "coach"; c: string; exp: number };

export function staffCerezDegeriOluştur(rol: "admin" | "coach", kod: string): string {
  const payload: StaffOturum = {
    r: rol,
    c: kod.slice(0, 32),
    exp: Date.now() + STAFF_OTURUM_SAAT * 60 * 60 * 1000,
  };
  const govde = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${govde}.${imzala(govde)}`;
}

export function staffCerezDogrula(deger?: string): StaffOturum | null {
  if (!deger) return null;
  const nokta = deger.lastIndexOf(".");
  if (nokta <= 0) return null;
  const govde = deger.slice(0, nokta);
  const imza = deger.slice(nokta + 1);

  const beklenen = Buffer.from(imzala(govde));
  const gelen = Buffer.from(imza);
  if (beklenen.length !== gelen.length || !timingSafeEqual(beklenen, gelen)) return null;

  try {
    const payload = JSON.parse(Buffer.from(govde, "base64url").toString("utf8")) as StaffOturum;
    if (typeof payload.exp !== "number" || payload.exp < Date.now()) return null;
    if (payload.r !== "admin" && payload.r !== "coach") return null;
    return payload;
  } catch {
    return null;
  }
}

export type PersonelDogrulama =
  | {
      ok: true;
      kaynak: "cookie" | "bearer";
      kim: string;
      /** Bearer yolunda Supabase meta rolü (küçük harf); cookie yolunda r. */
      rol?: string;
    }
  | { ok: false; durum: number; hata: string };

export async function personeliDogrula(req: Request): Promise<PersonelDogrulama> {
  const cookieHeader = req.headers.get("cookie") || "";
  const eslesme = cookieHeader
    .split(/;\s*/)
    .find((c) => c.startsWith(`${STAFF_CEREZ_ADI}=`));
  const cerezDeger = eslesme ? decodeURIComponent(eslesme.slice(STAFF_CEREZ_ADI.length + 1)) : undefined;
  const mobilDeger = req.headers.get(STAFF_OTURUM_BASLIGI)?.trim() || undefined;
  const cerez = staffCerezDogrula(cerezDeger) || staffCerezDogrula(mobilDeger);
  if (cerez)
    return { ok: true, kaynak: "cookie", kim: `${cerez.r}:${cerez.c}`, rol: cerez.r };

  const auth = req.headers.get("authorization") || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (token) {
    try {
      const supabase = createServerSupabaseClient();
      const { data, error } = await supabase.auth.getUser(token);
      if (!error && data.user) {
        // ESKİ DAVRANIŞ: geçerli her Supabase kullanıcısı personel sayılıyordu.
        // Supabase Auth'a kayıt olabilen biri bu yüzden personel olabiliyordu.
        // Artık hesap ya STAFF_EMAILS listesinde olmalı ya da rolü açıkça işaretli.
        const ePosta = (data.user.email || "").toLowerCase();
        const izinliListe = (process.env.STAFF_EMAILS || "")
          .split(",")
          .map((e) => e.trim().toLowerCase())
          .filter(Boolean);
        const metaRol = String(
          data.user.app_metadata?.rol ?? data.user.user_metadata?.rol ?? ""
        ).toLowerCase();
        const rolIzinli = ["admin", "yonetici", "coach", "antrenor", "staff", "personel"].includes(
          metaRol
        );

        if (izinliListe.length > 0 ? !izinliListe.includes(ePosta) : !rolIzinli) {
          return {
            ok: false,
            durum: 403,
            hata:
              "Bu hesap kulüp personeli olarak tanımlı değil. Yönetim: Vercel ortam değişkeni STAFF_EMAILS içine bu e-posta adresini ekleyin.",
          };
        }
        return {
          ok: true,
          kaynak: "bearer",
          kim: ePosta || data.user.id,
          rol: metaRol || undefined,
        };
      }
    } catch {
      // doğrulama başarısız
    }
  }

  return { ok: false, durum: 401, hata: "Bu işlem için yetkili kulüp personeli olmalısınız." };
}

/**
 * DİYKEY ROL KAPISI — yoneticiMi (19.12 güvenlik denetimi O1 + ürün kararı).
 *
 * ESKİ DURUM: "çerez = panel oturumu → yönetim" — kulüpte tek çerez üreten
 * rota antrenör girişi olduğu için HER antrenör çerezi fiilen admin'di
 * (maç sıfırla/yenile, toplu silme, PIN yazma, yönetici bonusu dâhil).
 *
 * YENİ KURAL:
 *  - bearer (e-posta + STAFF_EMAILS / işaretli rol) → yönetici; meta rolü
 *    açıkça antrenör olan hesap reddedilir (A-4 korunur);
 *  - çerez r="admin" → yönetici (bugünkü üreteciler "coach" basar; ileriyi
 *    kapsayan dal);
 *  - çerez r="coach" → coaches.is_admin CANLI kontrol edilir (çerez üretim
 *    anındaki rol değil — yetki düşürme yeniden girişi beklemeden işler).
 *
 * 17.12 ürün kararı KORUNUR: cihaz kilidi sıfırlama, yoklama geçmişi
 * temizleme, skor girişi gibi antrenör işlevleri bu kapıdan GEÇMEZ — onlar
 * personeliDogrula (her personel) ile çalışmaya devam eder. Bu kapı yalnız
 * YÖNETİM uçlarındaki (sifirla/mac-yenile/mac-geri-yukle/yonetici-bonus/PIN)
 * adminMi kopyalarının yerini alır.
 *
 * GEÇİŞ EMNİYETİ: coaches.is_admin kolonu migration'sa henüz yoksa (SQL
 * çalıştırılmamış) kapı ESKİ davranışla açar — kod, SQL'i beklemez; SQL
 * çalıştıktan sonra default true = bugünkü davranış; yönetici panelden
 * kapattıkça sıkılaşır. Kolon var ama satır/hata okunamadı → KAPALI (fail-closed).
 */
export async function yoneticiMi(
  yetki: PersonelDogrulama,
  islemAdi = "Bu işlem"
): Promise<{ ok: true } | { ok: false; durum: number; hata: string }> {
  if (!yetki.ok) return { ok: false, durum: yetki.durum, hata: yetki.hata };
  const ret = (): { ok: false; durum: number; hata: string } => ({
    ok: false,
    durum: 403,
    hata: `${islemAdi} yalnızca YÖNETİCİ yetkisiyle yapılabilir. Antrenör hesabın için kulüp yöneticinden izin iste.`,
  });

  if (yetki.kaynak === "bearer") {
    const rol = (yetki.rol || "").toLowerCase();
    if (["coach", "antrenor", "antrenör"].includes(rol)) return ret();
    return { ok: true };
  }

  // Çerez yolu
  if ((yetki.rol || "") === "admin") return { ok: true };
  const kod = yetki.kim.slice(yetki.kim.indexOf(":") + 1).trim();
  if (!kod) return ret();
  try {
    const supabase = createServerSupabaseClient();
    // pin-login'in lower(trim()) eşleşmesine yakın duruş: PostgREST filtrede
    // FONKSİYON İFADESİ desteklemez ("lower(trim(col))" sorgu hatası üretirdi
    // ve fail-closed kapı tüm koçları kilitlerdi). İLİKE + kaçış: koddaki
    // \ % _ joker karakterleri literal'lenir; satır yoksa/çiftse RED.
    const kaçışlı = kod.replace(/[\\%_]/g, (c) => `\\${c}`);
    const { data, error } = await supabase
      .from("coaches")
      .select("is_admin")
      .ilike("coach_code", kaçışlı)
      .maybeSingle();
    if (error) {
      const mesaj = String(error.message || "");
      if (/is_admin/.test(mesaj)) return { ok: true }; // migration bekliyor → eski davranış
      return ret();
    }
    if (!data) return ret(); // çerez geçerli ama antrenör satırı yok (silinmiş)
    if (data.is_admin === false) return ret();
    return { ok: true };
  } catch {
    return ret();
  }
}