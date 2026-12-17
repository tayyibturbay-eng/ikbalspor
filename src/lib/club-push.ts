import type { SupabaseClient } from "@supabase/supabase-js";

const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";
const EXPO_RECEIPT_URL = "https://exp.host/--/api/v2/push/getReceipts";
// Makbuzlar Expo'ya FCM/APNs'ten birkaç saniyede döner; iki kısa yoklama
// yapılır, sonrası "bilinmeyen" sayılır (fonksiyon süresini şişirmemek için).
const RECEIPT_PARTI = 300;
const RECEIPT_BEKLEME_MS_1 = 2500;
const RECEIPT_BEKLEME_MS_2 = 4000;
const DUYURU_KANALI = "ikbal-duyuru-default";
const SAL_GRUP = "Çorum Süper Amatör Ligi";

const PARTI_BOYU = 100;
const SAYFA_BOYU = 1000;
const MAKS_HEDEF = 20_000;
const VARSAYILAN_TTL_SANIYE = 24 * 60 * 60;
const MIN_TTL_SANIYE = 60;
const MAKS_TTL_SANIYE = 7 * 24 * 60 * 60;

export const GECERLI_SESLER = new Set([
  "default",
  "whistle_alert",
  "chime_soft",
  "urgent_horn",
]);

export function normalizeYasGrubu(g: unknown): string | null {
  const s = typeof g === "string" ? g.trim().slice(0, 60) : "";
  if (!s) return null;
  const u = s.toLocaleUpperCase("tr-TR").replace(/\s+/g, " ").trim();
  if (
    u === "TÜMÜ" ||
    u === "TUMU" ||
    u === "ALL" ||
    u === "GENEL" ||
    u === "TÜM GRUPLAR"
  ) {
    return "Tümü";
  }
  if (
    u === "SAL" ||
    u.includes("SÜPER AMATÖR") ||
    u.includes("SUPER AMATOR")
  ) {
    return SAL_GRUP;
  }
  if (u.includes("MİNİK") || u.includes("MINIK") || u === "U11" || u === "U-11") {
    return "Minikler";
  }
  const uMatch = /^U[-\s]?(\d{2})$/.exec(u);
  if (uMatch) {
    return `U${uMatch[1]}`;
  }
  return s;
}

export function gecerliGorsel(url: unknown): string | undefined {
  const s = typeof url === "string" ? url.trim() : "";
  if (!s || s.length > 600) return undefined;
  try {
    const u = new URL(s);
    return u.protocol === "https:" ? u.toString() : undefined;
  } catch {
    return undefined;
  }
}

type ExpoYanitSatiri = {
  status?: string;
  message?: string;
  details?: { error?: string };
  ticket?: string;
};

function maskele(yazi: string): string {
  return yazi
    .replace(/Expo(nent)?PushToken\[[^\]]*\]/g, "[cihaz]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200);
}

function gecersizTokenMi(satir: ExpoYanitSatiri): boolean {
  if (satir.status !== "error") return false;
  const kod = satir.details?.error || satir.message || "";
  return /device.?not.?registered|bad.?device.?(name|token)|unregistered|incompatible.?recipient/i.test(
    kod
  );
}

export interface KulupPushIstek {
  supabase: SupabaseClient;
  ageGroups: string[];
  /**
   * Tek/birkaç sporcuya hedefli gönderim (belge talebi, onay, ret vb.).
   * Doluysa yaş grubu filtresi yok sayılır; yalnız bu oyuncuların
   * cihazları seçilir. UUID'ler çağrı tarafında doğrulanmış olmalı.
   */
  playerIds?: string[];
  /**
   * Kitle filtresi: "sporcu" (sporcu olarak kayıtlı cihazlar), "veli" (veli
   * olarak kayıtlı cihazlar) veya "herkes" (filtre yok). Tanımsız/geçersiz
   * değer = "herkes" → bu alan eklenmeden önceki çağıranların davranışı
   * birebir korunur. push_kitle kolonu yoksa (migration henüz uygulanmadıysa)
   * tüm satırlar "sporcu" sayılır; "veli" seçimi o durumda 0 hedef görür.
   * Personel cihazları (admin_push_tokens) bilinçli olarak "sporcu" ve
   * "herkes" gönderimlerini bugünkü gibi almaya devam eder; "veli"
   * gönderimlerine girmez.
   */
  kitle?: "sporcu" | "veli" | "herkes";
  title: string;
  body: string;
  imageUrl?: string;
  iconUrl?: string;
  soundKey?: string;
  ttlSaniye?: number;
}

export interface KulupPushSonuc {
  sentCount: number;
  total: number;
  removedInvalid: number;
  failed: number;
  rejected: number;
  /** Receipt'ta "ok" dönen (cihaza gerçekten teslim edilen) mesaj sayısı. */
  delivered?: number;
  /** Receipt'te hata dönen (ör. MessageDeviceNotRegistered) mesaj sayısı. */
  undelivered?: number;
  /** Bekleme penceresi içinde makbuzu henüz gelmemiş mesaj sayısı. */
  pendingReceipt?: number;
  error?: string;
  uyari?: string;
}

export async function kulupPushGonder(
  istek: KulupPushIstek
): Promise<KulupPushSonuc> {
  const { supabase } = istek;
  const groups = Array.from(
    new Set(
      istek.ageGroups
        .map(normalizeYasGrubu)
        .filter((g): g is string => Boolean(g))
    )
  );
  const tumHedef = groups.length === 0 || groups.includes("Tümü");
  // Oyuncu hedefi doluysa yaş grubu filtresini ezer (belge talebi vb.).
  const hedefOyuncuSeti = new Set((istek.playerIds || []).filter(Boolean));
  const normalizedGroupSet = new Set(
    groups.map((g) => (normalizeYasGrubu(g) || g).toLocaleLowerCase("tr-TR"))
  );

  const soundKey =
    istek.soundKey && GECERLI_SESLER.has(istek.soundKey)
      ? istek.soundKey
      : "default";
  const imageUrl = gecerliGorsel(istek.imageUrl);
  const iconUrl = gecerliGorsel(istek.iconUrl);
  const ttlSaniye = Math.min(
    Math.max(
      MIN_TTL_SANIYE,
      Math.round(istek.ttlSaniye ?? VARSAYILAN_TTL_SANIYE)
    ),
    MAKS_TTL_SANIYE
  );

  type TokenSatiri = {
    expo_push_token?: string | null;
    age_group?: string | null;
    player_id?: string | null;
    push_kitle?: string | null;
  };
  const hamSatirlar: TokenSatiri[] = [];
  let uyari: string | undefined;

  // Kitle filtresi: tanımsız/geçersiz → "herkes" (eski davranış, filtre yok).
  const kitle: "sporcu" | "veli" | "herkes" =
    istek.kitle === "sporcu" || istek.kitle === "veli" ? istek.kitle : "herkes";
  // push_kitle kolonu migration'ı henüz uygulanmadıysa select 42703 verir;
  // o durumda kolonsuz okunur ve her satır "sporcu" sayılır (eski şema =
  // eski davranış; "veli" hedefi 0 cihaz görür, "sporcu"/"herkes" aynen çalışır).
  let kitleKolonuVar = true;
  const kitleUyarMi = (satir: TokenSatiri): boolean => {
    if (kitle === "herkes") return true;
    const satirKitle =
      typeof satir.push_kitle === "string"
        ? satir.push_kitle.trim().toLocaleLowerCase("tr-TR")
        : "sporcu";
    return kitle === "sporcu" ? satirKitle !== "veli" : satirKitle === "veli";
  };

  // postgrest-js tip ayrıştırıcısı literal-dışı veya union select dizisini
  // çözemiyor (GenericStringError/ParserError) → kolonlu/kolonsuz okuma iki
  // AYRI literal çağrı; satırlar TokenSatiri'na cast edilir.
  let sorguHata: { code?: string; message?: string } | null = null;
  let satirlarHam: unknown = null;

  for (let ofset = 0; ; ofset += SAYFA_BOYU) {
    const ilk = kitleKolonuVar
      ? await supabase
          .from("player_push_tokens")
          .select("expo_push_token, age_group, player_id, push_kitle")
          .order("expo_push_token", { ascending: true })
          .range(ofset, ofset + SAYFA_BOYU - 1)
      : await supabase
          .from("player_push_tokens")
          .select("expo_push_token, age_group, player_id")
          .order("expo_push_token", { ascending: true })
          .range(ofset, ofset + SAYFA_BOYU - 1);

    sorguHata = ilk.error as { code?: string; message?: string } | null;
    satirlarHam = ilk.data;

    if (
      sorguHata &&
      kitleKolonuVar &&
      (sorguHata.code === "42703" ||
        /push_kitle/i.test(sorguHata.message || ""))
    ) {
      // Eski şema: kolonsuz aynı sayfayı tekrar oku.
      kitleKolonuVar = false;
      const tekrar = await supabase
        .from("player_push_tokens")
        .select("expo_push_token, age_group, player_id")
        .order("expo_push_token", { ascending: true })
        .range(ofset, ofset + SAYFA_BOYU - 1);
      sorguHata = tekrar.error as { code?: string; message?: string } | null;
      satirlarHam = tekrar.data;
    }

    if (sorguHata) {
      const sqlstate = sorguHata.code || "bilinmeyen";
      console.error({
        kod: sqlstate,
        mesaj: maskele(sorguHata.message || "push hedef sorgusu başarısız"),
      });
      return {
        sentCount: 0,
        total: 0,
        removedInvalid: 0,
        failed: 0,
        rejected: 0,
        error: `Bildirim hedefleri okunamadı (veritabanı hatası ${sqlstate}).`,
      };
    }

    const sayfa = ((satirlarHam || []) as TokenSatiri[]).filter((satir) => {
      if (!kitleUyarMi(satir)) return false;
      if (hedefOyuncuSeti.size > 0) {
        return Boolean(satir.player_id && hedefOyuncuSeti.has(satir.player_id));
      }
      if (tumHedef) return true;
      const normRowGroup = (
        normalizeYasGrubu(satir.age_group) ||
        String(satir.age_group || "")
      ).toLocaleLowerCase("tr-TR");
      return normalizedGroupSet.has(normRowGroup);
    });

    for (const satir of sayfa) hamSatirlar.push(satir);
    if (!kitleKolonuVar && kitle === "veli" && !uyari) {
      uyari =
        "push_kitle kolonu veritabanında yok (20261217120000_veli_push_kolu.sql uygulanmamış); tüm cihazlar sporcu sayıldı — veli hedefli gönderim boş kalır.";
    }
    if (((satirlarHam || []) as TokenSatiri[]).length < SAYFA_BOYU) break;
    if (ofset + SAYFA_BOYU >= MAKS_HEDEF) {
      uyari = `Hedef listesi ${MAKS_HEDEF.toLocaleString("tr-TR")} cihazda sınırlandı; kalan cihazlara bildirim gitmedi.`;
      console.error({
        kod: "hedef_tavan",
        mesaj: `${MAKS_HEDEF}+ hedef: gönderim sınırla kesildi`,
      });
      break;
    }
  }

  const hedefGrubu = new Map<string, string | null>();
  for (const r of hamSatirlar) {
    const t =
      typeof r.expo_push_token === "string" ? r.expo_push_token.trim() : "";
    if (
      (t.startsWith("ExponentPushToken") || t.startsWith("ExpoPushToken")) &&
      !hedefGrubu.has(t)
    ) {
      hedefGrubu.set(t, typeof r.age_group === "string" ? r.age_group : null);
    }
  }

  // Personel cihazları (antrenör/yönetici) admin_push_tokens'a kaydediliyor
  // ama buraya kadar bu tablo hiç okunmuyordu: personel telefonu KULÜP
  // GENELİ dahil hiçbir duyuru alamıyordu (test eden yönetici/antrenör
  // "bildirim gelmiyor" diyordu). Artık kulüp personeli TÜM duyuruları alır
  // — yaş grubu filtresi personel satırlarına uygulanmaz.
  // Kitle ayrımında personel "sporcu tarafı" sayılır: "sporcu" ve "herkes"
  // gönderimlerini bugünkü gibi alır; yalnız "veli" hedefli gönderimlere
  // personel girmez (mesaj veliye özeldir).
  if (kitle !== "veli") {
    for (let ofset = 0; ; ofset += SAYFA_BOYU) {
    const { data: admSayfa, error: admHata } = await supabase
      .from("admin_push_tokens")
      .select("expo_push_token")
      .order("expo_push_token", { ascending: true })
      .range(ofset, ofset + SAYFA_BOYU - 1);

    if (admHata) {
      const sqlstate = admHata.code || "bilinmeyen";
      console.error({
        kod: sqlstate,
        mesaj: maskele(admHata.message || "personel push hedef sorgusu başarısız"),
      });
      if (!uyari) {
        uyari =
          "Personel cihaz kayıtları okunamadı; duyuru yalnızca sporcu cihazlarına gönderildi.";
      }
      break;
    }

    const satirlar = (admSayfa || []) as { expo_push_token?: string | null }[];
    for (const satir of satirlar) {
      const t =
        typeof satir.expo_push_token === "string"
          ? satir.expo_push_token.trim()
          : "";
      if (
        (t.startsWith("ExponentPushToken") || t.startsWith("ExpoPushToken")) &&
        !hedefGrubu.has(t)
      ) {
        hedefGrubu.set(t, null);
      }
    }
    if (satirlar.length < SAYFA_BOYU) break;
    if (hedefGrubu.size >= MAKS_HEDEF) break;
    }
  }

  const tokens = Array.from(hedefGrubu.keys());

  if (tokens.length === 0) {
    return {
      sentCount: 0,
      total: 0,
      removedInvalid: 0,
      failed: 0,
      rejected: 0,
      ...(uyari ? { uyari } : {}),
    };
  }

  // Android 8+ sesi KANAL belirler: mobil uygulama her geçerli ses için
  // `ikbal-duyuru-<ses>` kanalını önceden tanımlar (src/lib/push.ts).
  // iOS'ta ise ses, paketteki dosya adıyla (uzantılı) verilir.
  const kanalId =
    soundKey === "default" ? DUYURU_KANALI : `${DUYURU_KANALI}-${soundKey}`;
  const mesaj = {
    title: istek.title.slice(0, 120),
    body: istek.body.slice(0, 500),
    sound: soundKey === "default" ? "default" : `${soundKey}.wav`,
    channelId: kanalId,
    ttl: ttlSaniye,
    badgeCount: 1,
    // ANDROID BÜYÜK GÖRSEL: FCM/Expo büyük resmi YALNIZ üst düzey imageUrl'den
    // çizer; data.imageUrl yalnız uygulama içi Duyurular listesi içindir.
    ...(imageUrl ? { imageUrl } : {}),
    // Android durum simgesi (small icon) sistem tarafından BEYAZ SİLÜET olarak
    // çizilir; fotoğraf/JPEG ikon göndermek yapısal olarak çalışmaz ve cihazda
    // boş kare üretir. Uygulamanın kendi notification_icon'ı zaten marka
    // logosudur; per-message ikon override'ı bilinçli olarak kaldırıldı.
    color: "#b91c1c",
    data: {
      type: "club_message",
      sound: soundKey,
      ...(imageUrl ? { imageUrl } : {}),
      ...(iconUrl ? { iconUrl } : {}),
    },
  };

  let sentCount = 0;
  let failed = 0;
  let rejected = 0;
  const gecersizHedef = new Set<string>();
  const billette: { ticket: string; hedef: string }[] = [];

  for (let i = 0; i < tokens.length; i += PARTI_BOYU) {
    const dilim = tokens.slice(i, i + PARTI_BOYU);
    const govde = dilim.map((to) => ({ to, ...mesaj }));

    let res: Response;
    try {
      // EXPO_ACCESS_TOKEN tanımlıysa kimlikli gönderim: tanımsız Expo servis
      // ~6 istek/dk oranında sınırlar ve büyük kitlelere bildirim sessizce
      // gecikir/red alır. Vercel'de Expo hesabından alınan access token'ı
      // EXPO_ACCESS_TOKEN olarak tanımla.
      const expoToken = (process.env.EXPO_ACCESS_TOKEN || "").trim();
      res = await fetch(EXPO_PUSH_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          ...(expoToken ? { Authorization: `Bearer ${expoToken}` } : {}),
        },
        body: JSON.stringify(govde),
      });
    } catch (e) {
      failed += dilim.length;
      console.error({
        kod: "push_ag_hatasi",
        mesaj: maskele(e instanceof Error ? e.message : String(e)),
      });
      continue;
    }
    if (!res.ok) {
      failed += dilim.length;
      if (res.status === 429) {
        uyari =
          "Expo push hız sınırına takıldı (HTTP 429). Vercel'e EXPO_ACCESS_TOKEN tanımlarsan sınır kalkar.";
      }
      console.error({
        kod: `push_http_${res.status}`,
        mesaj: `Expo push ${dilim.length} cihazlık partiyi reddetti (HTTP ${res.status})`,
      });
      continue;
    }

    let yanit: { data?: Array<ExpoYanitSatiri | null> };
    try {
      yanit = (await res.json()) as { data?: Array<ExpoYanitSatiri | null> };
    } catch (e) {
      failed += dilim.length;
      console.error({
        kod: "push_yanit_ayristirilemedi",
        mesaj: maskele(e instanceof Error ? e.message : String(e)),
      });
      continue;
    }

    const satirlar = Array.isArray(yanit?.data) ? yanit.data : [];
    if (satirlar.length === 0) {
      failed += dilim.length;
      console.error({
        kod: "push_bos_yanit",
        mesaj: `Expo ${dilim.length} cihazlık partiye boş veri listesi döndürdü`,
      });
      continue;
    }

    satirlar.forEach((satir, idx) => {
      const hedef = dilim[idx];
      if (!satir) {
        if (hedef) failed += 1;
        return;
      }
      if (satir.status === "ok") {
        sentCount += 1;
        if (hedef && typeof satir.ticket === "string" && satir.ticket) {
          billette.push({ ticket: satir.ticket, hedef });
        }
        return;
      }
      if (gecersizTokenMi(satir) && hedef) {
        gecersizHedef.add(hedef);
        return;
      }
      rejected += 1;
      console.error({
        kod: maskele(satir.details?.error || "bilinmeyen"),
        mesaj: maskele(satir.message || "Expo mesajı reddetti"),
      });
    });

    for (let j = satirlar.length; j < dilim.length; j += 1) failed += 1;
  }

  // ---------------------------------------------------------------
  // RECEIPT (teslimat makbuzu) — ticket'ın "ok" olması mesajın Expo'dan
  // çıktığını söyler; FCM/APNs'in reddi (ör. MessageDeviceNotRegistered —
  // silinen uygulama, yeni IMEI/PSM, Android "App idle" temizliği) SADECE
  // makbuzda görünür. Makbuz sorulmadan "gönderildi" sanılan sessiz ölümler
  // buradan yakalanır ve ölü token'lar temizliğe eklenir.
  // ---------------------------------------------------------------
  let delivered = 0;
  let undelivered = 0;
  let pendingReceipt = 0;
  if (billette.length > 0) {
    const expoToken = (process.env.EXPO_ACCESS_TOKEN || "").trim();
    let bekleyen = billette;
    for (const bekleMs of [RECEIPT_BEKLEME_MS_1, RECEIPT_BEKLEME_MS_2]) {
      if (bekleyen.length === 0) break;
      await new Promise((r) => setTimeout(r, bekleMs));
      const kalan: typeof bekleyen = [];
      for (let i = 0; i < bekleyen.length; i += RECEIPT_PARTI) {
        const dilim = bekleyen.slice(i, i + RECEIPT_PARTI);
        let harita: Record<string, ExpoYanitSatiri> | undefined;
        try {
          const res = await fetch(EXPO_RECEIPT_URL, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Accept: "application/json",
              ...(expoToken ? { Authorization: `Bearer ${expoToken}` } : {}),
            },
            body: JSON.stringify({ ids: dilim.map((b) => b.ticket) }),
          });
          if (!res.ok) {
            console.error({
              kod: `receipt_http_${res.status}`,
              mesaj: `Expo receipt sorgusu HTTP ${res.status} (${dilim.length} ticket)`,
            });
            kalan.push(...dilim);
            continue;
          }
          const yanit = (await res.json()) as {
            data?: Record<string, ExpoYanitSatiri>;
          };
          harita = yanit?.data || {};
        } catch (e) {
          console.error({
            kod: "receipt_ag_hatasi",
            mesaj: maskele(e instanceof Error ? e.message : String(e)),
          });
          kalan.push(...dilim);
          continue;
        }
        for (const b of dilim) {
          const makbuz = harita[b.ticket];
          if (!makbuz) {
            kalan.push(b);
            continue;
          }
          if (makbuz.status === "ok") {
            delivered += 1;
            continue;
          }
          undelivered += 1;
          if (gecersizTokenMi(makbuz)) {
            gecersizHedef.add(b.hedef);
          }
          console.error({
            kod: maskele(makbuz.details?.error || "receipt_hatasi"),
            mesaj: maskele(makbuz.message || "Mesaj cihaz tarafından alınmadı (makbuz)"),
          });
        }
      }
      bekleyen = kalan;
    }
    pendingReceipt = bekleyen.length;
    if (delivered === 0 && (undelivered > 0 || pendingReceipt > 0)) {
      uyari =
        uyari ||
        "Expo mesajları kabul etti ama hiçbir cihazın teslim makbuzu 'ok' dönmedi — gönderim gerçekten ulaşmıyor olabilir (Vercel loglarındaki receipt kodlarına bakın).";
    }
  }

  let removedInvalid = 0;
  if (gecersizHedef.size > 0) {
    const invalidList = Array.from(gecersizHedef);
    for (let i = 0; i < invalidList.length; i += PARTI_BOYU) {
      const dilim = invalidList.slice(i, i + PARTI_BOYU);
      // Token her iki tabloda da bulunabilir (aynı cihazda sporcu + personel
      // oturumu); ikisinden de temizle.
      const { error: silmeHata } = await supabase
        .from("player_push_tokens")
        .delete()
        .in("expo_push_token", dilim);
      const { error: admSilmeHata } = await supabase
        .from("admin_push_tokens")
        .delete()
        .in("expo_push_token", dilim);
      const hata = silmeHata || admSilmeHata;
      if (hata) {
        console.error({
          kod: hata.code || "bilinmeyen",
          mesaj: maskele(hata.message || "ölü token temizliği başarısız"),
        });
        uyari = "Ölü cihaz kayıtlarının tamamı temizlenemedi.";
      } else {
        removedInvalid += dilim.length;
      }
    }
  }

  return {
    sentCount,
    total: tokens.length,
    removedInvalid,
    failed,
    rejected,
    delivered,
    undelivered,
    pendingReceipt,
    ...(uyari ? { uyari } : {}),
  };
}