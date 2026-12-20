/**
 * CORUMFİT FİXTÜR SENKRONU — çekirdek.
 *
 * 2026-12-16 refactor: parse + yazım mantığı /api/sync-corumfit-matches
 * route'undan BURAYA taşındı (kod satır satır korundu) ki /api/admin/
 * mac-yenile aynı fonksiyonu doğrudan çağırabilsin. Route artık yalnız
 * auth + rate-limit + HTTP sarmalayıcısıdır; davranış birebir aynıdır.
 *
 * 2026-12-16 U14 düzeltmesi: parser'ın "A GRUBU" başlığından yakaladığı
 * group_name artık tasks_assignments.lig_grubu kolonuna normalize edilip
 * yazılır ("A GRUBU" → "A Grubu"). age_group etiketi (ligEtiketiNormalizeEt)
 * ESKİSİ GİBİ grup bilgisini içermez — iki uç birlikte: puan-durumu.ts
 * artık önce lig_grubu etiketine bakar.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { resolveDefaultShuttleForLocation } from "@/lib/club-utils";
import { skorBildirimleriniGonder } from "@/lib/mac-sonucu-bildirimi";

export type CozumSatir = {
  title: string;
  event_date: string;
  match_time: string | null;
  home_team: string;
  away_team: string;
  home_goals: number | null;
  away_goals: number | null;
  week: number | null;
  group_name: string | null;
  league_name: string | null;
  location: string | null;
};

type KaynakSayfa = {
  html: string;
  url?: string;
  defaultLeague?: string | null;
  defaultWeek?: number | null;
};

function entityCoz(s: string): string {
  return s
    .replace(/&nbsp;/gi, " ")
    .replace(/&#(\d+);/g, (_, code: string) =>
      String.fromCharCode(Number(code))
    )
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'");
}

function htmlMetin(s: string): string {
  return entityCoz(s.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
}

const TR_AYLAR: Record<string, string> = {
  ocak: "01",
  subat: "02",
  mart: "03",
  nisan: "04",
  mayis: "05",
  haziran: "06",
  temmuz: "07",
  agustos: "08",
  eylul: "09",
  ekim: "10",
  kasim: "11",
  aralik: "12",
  şubat: "02",
  mayıs: "05",
  ağustos: "08",
  eylül: "09",
  kasım: "11",
  aralık: "12",
};

const GUN_ADLARI = new Set([
  "pazartesi",
  "sali",
  "salı",
  "carsamba",
  "çarşamba",
  "persembe",
  "perşembe",
  "cuma",
  "cumartesi",
  "pazar",
]);

function ayNoBul(rawAy: string): string | null {
  const low = rawAy.trim().toLocaleLowerCase("tr-TR").replace(/\.+$/, "");
  return TR_AYLAR[low] ?? null;
}

function sezonYiliBul(ayNo: string): string {
  const ay = Number(ayNo);
  const simdi = new Date();
  const yil = simdi.getFullYear();
  const buAy = simdi.getMonth() + 1;

  if (buAy >= 8) {
    return ay >= 8 ? String(yil) : String(yil + 1);
  }
  return ay >= 8 ? String(yil - 1) : String(yil);
}

function tarihCoz(raw: string): string | null {
  const s = raw.trim().toLocaleLowerCase("tr-TR");

  let m = s.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) {
    return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  }

  m = s.match(/(\d{1,2})[.\/](\d{1,2})[.\/](\d{2,4})/);
  if (m) {
    const yy = m[3].length === 2 ? `20${m[3]}` : m[3];
    return `${yy}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  }

  m = s.match(
    /(\d{1,2})\s+([a-zçğıöşü]+)\.?(?:\s+(\d{4})|\s+[a-zçğıöşü]+)?/i
  );
  if (m) {
    const ayNo = ayNoBul(m[2]);
    if (ayNo) {
      const yil = m[3] ? m[3] : sezonYiliBul(ayNo);
      return `${yil}-${ayNo}-${m[1].padStart(2, "0")}`;
    }
  }

  return null;
}

function skorCoz(raw: string): [number, number] | null {
  const m = raw.trim().match(/^(\d{1,2})\s*[-:x–]\s*(\d{1,2})$/i);
  if (!m) return null;
  return [Number(m[1]), Number(m[2])];
}

function golSayisiCoz(raw: string): number | null {
  const t = raw.trim();
  if (!/^\d{1,2}$/.test(t)) return null;
  return Number(t);
}

function saatCoz(raw: string): string | null {
  const m = raw.trim().match(/^([01]?\d|2[0-3])[:.]([0-5]\d)$/);
  return m ? `${m[1].padStart(2, "0")}:${m[2]}` : null;
}

const HEADER_KELIMELER = new Set([
  "takım",
  "takim",
  "1. takim adi",
  "2. takim adı",
  "1. takym adı",
  "2. takym adı",
  "maç",
  "mac",
  "skor",
  "gol",
  "saat",
  "saha",
  "hafta",
  "tarih",
  "grup",
  "fikstür",
  "fikstur",
  "hakem",
  "yayın",
  "yayin",
]);

function takimMi(raw: string): boolean {
  const s = raw.trim();
  if (s.length < 2 || s.length > 60) return false;
  if (/\d\s*[-:x–]\s*\d/.test(s)) return false;
  if (!/[a-zA-ZçğıöşüÇĞİÖŞÜ]/.test(s)) return false;
  const low = s.toLocaleLowerCase("tr-TR");
  if (GUN_ADLARI.has(low)) return false;
  if (HEADER_KELIMELER.has(low)) return false;
  if (/^\d{1,2}\s+[a-zçğıöşü]+/i.test(low) && ayNoBul(low.split(/\s+/)[1])) {
    return false;
  }
  return true;
}

function kumeAdiTemizle(raw: string): string {
  return decodeURIComponent(raw.replace(/\+/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

export function ligEtiketiNormalizeEt(
  leagueName: string | null,
  groupName: string | null
): string {
  const ham = `${leagueName || ""} ${groupName || ""}`
    .toLocaleUpperCase("tr-TR")
    .replace(/NİHAT\s+ARMUTCU\s*/gi, "")
    .replace(/\([^)]*\)/g, " ")
    .replace(/\b[A-ZÇĞİÖŞÜ0-9]+\s*GRUBU\b/gi, " ")
    .replace(/\b\d+\s*\.\s*HAFTA\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (/\bU14\b/.test(ham)) return "U14 LİGİ";
  if (/\bU15\b/.test(ham)) return "U15 LİGİ";
  if (/\bU17\b/.test(ham)) return "U17 LİGİ";
  if (/\bU19\b/.test(ham)) return "U19 LİGİ";
  if (/\bU13\b/.test(ham)) return "U13 LİGİ";
  if (/\bU11\b/.test(ham)) return "U11 LİGİ";
  if (/SÜPER\s+AMATÖR/.test(ham)) return "SÜPER AMATÖR LİGİ";
  if (/1\s*\.\s*AMATÖR/.test(ham)) return "1. AMATÖR KÜME";

  return ham || "AMATÖR LİG";
}

/**
 * Parser'ın group_name alanından KISA grup etiketi üretir:
 * "A GRUBU" → "A Grubu", "1. GRUP" gibi başka yazımlar eşleşmezse null.
 * Yaş grubu başlıkları (örn. "U14 GRUBU") grup Değildir → null: grup
 * harfi rakamla başlamaz.
 *
 * FİNAL MUAFİYETİ (20.12): A/B'den ilk 2'nin yükseldiği 4'lü Fİnal turu da
 * AYRI bir gruptur ("FİNAL GRUBU" / "4'LÜ FİNAL GRUBU" / çıplak "FİNAL"
 * başlıkları) ve "Final Grubu" olarak etiketlenir — tek harfli [X] GRUBU
 * kalıbına girmediği için eskiden null dönüyor, final maçları lig_grubu
 * NULL kalıp puan durumunu bağlantı grafiğine düşürüyordu (U14'te A+B+Final
 * tek karışık tablo). finalGrubuMu sunum kuralı bu etiketi arar.
 * "F GRUBU" tek harf kalıbından gelir ve "F Grubu" YAZAR — final için
 * kullanılan etiket "Final Grubu"dur; ikisini karıştırmayın.
 */
export function ligGrubuNormalizeEt(groupName: string | null): string | null {
  if (!groupName) return null;
  const buyuk = groupName.toLocaleUpperCase("tr-TR");
  // FİNAL/FINAL kelimesi tek başına veya "GRUBU" ile → final grubu.
  if (/(?:^|[^\p{L}])F[İI]NAL(?=$|[^\p{L}]|\s+GRUBU)/u.test(buyuk)) {
    return "Final Grubu";
  }
  const m = buyuk.match(/(?:^|[^\p{L}])([A-ZÇĞİÖŞÜ])\s*GRUBU(?:$|[^\p{L}])/u);
  if (!m) return null;
  const harf = m[1];
  return `${harf}${harf.toLocaleLowerCase("tr-TR").slice(1)} Grubu`;
}

function ligAdiBul(html: string, pageUrl?: string): string | null {
  if (pageUrl) {
    try {
      const u = new URL(pageUrl);
      const qKume = u.searchParams.get("kume_adi");
      if (qKume && qKume.trim()) {
        return qKume.replace(/\s+/g, " ").trim();
      }
    } catch {
      // yoksay
    }
  }

  const m = html.match(/[?&]kume_adi=([^&"']+)/i);
  if (!m) return null;
  try {
    return kumeAdiTemizle(m[1]) || null;
  } catch {
    return m[1].trim() || null;
  }
}

function haftaNoUrlBul(pageUrl?: string): number | null {
  if (!pageUrl) return null;
  try {
    const u = new URL(pageUrl);
    const h = u.searchParams.get("hafta");
    if (h && /^\d{1,2}$/.test(h.trim())) {
      return Number(h.trim());
    }
  } catch {
    // yoksay
  }
  return null;
}

function ikbalMaciMi(satir: CozumSatir): boolean {
  const home = satir.home_team.toLocaleLowerCase("tr-TR");
  const away = satir.away_team.toLocaleLowerCase("tr-TR");
  return home.includes("ikbal") || away.includes("ikbal");
}

function sayfaFiksturunuCozumle(sayfa: KaynakSayfa): CozumSatir[] {
  const satirlar: CozumSatir[] = [];
  const leagueName =
    sayfa.defaultLeague || ligAdiBul(sayfa.html, sayfa.url) || null;
  const urlHafta = sayfa.defaultWeek ?? haftaNoUrlBul(sayfa.url);

  const parcalar = sayfa.html.split(
    /(<div[^>]*class=["'][^"']*fiksturbaslik[^"']*["'][^>]*>[\s\S]*?<\/div>|<tr[\s\S]*?<\/tr>)/gi
  );

  let aktifGrup: string | null = null;
  let aktifHafta: number | null = urlHafta;

  for (const parca of parcalar) {
    if (!parca) continue;

    if (/class=["'][^"']*fiksturbaslik[^"']*["']/i.test(parca)) {
      const baslik = htmlMetin(parca);
      if (baslik) {
        const grupMatch = baslik.match(/([A-ZÇĞİÖŞÜ0-9]+\s*GRUBU)/i);
        aktifGrup = grupMatch ? grupMatch[1].trim() : baslik;
        const haftaMatch = baslik.match(/(\d{1,2})\s*\.\s*hafta/i);
        if (haftaMatch) {
          aktifHafta = Number(haftaMatch[1]);
        }
      }
      continue;
    }

    if (!/^<tr[\s>]/i.test(parca)) continue;

    const hucreler = (parca.match(/<t[dh][\s\S]*?<\/t[dh]>/gi) || []).map((h) =>
      htmlMetin(h)
    );
    if (hucreler.length < 4) continue;

    let eventDate: string | null = null;
    let matchTime: string | null = null;
    let location: string | null = null;
    let homeTeam: string | null = null;
    let awayTeam: string | null = null;
    let homeGoals: number | null = null;
    let awayGoals: number | null = null;

    if (hucreler.length >= 7) {
      eventDate = tarihCoz(hucreler[0]);
      matchTime = saatCoz(hucreler[1]);
      location =
        hucreler[2] && takimMi(hucreler[2]) ? hucreler[2].slice(0, 60) : null;
      homeTeam = takimMi(hucreler[3]) ? hucreler[3].slice(0, 60) : null;
      homeGoals = golSayisiCoz(hucreler[4]);
      awayGoals = golSayisiCoz(hucreler[5]);
      awayTeam = takimMi(hucreler[6]) ? hucreler[6].slice(0, 60) : null;
    }

    if (!eventDate || !homeTeam || !awayTeam) {
      let skor: [number, number] | null = null;
      const takimlar: string[] = [];

      for (const hucre of hucreler) {
        if (!hucre) continue;
        if (!eventDate) {
          const t = tarihCoz(hucre);
          if (t) {
            eventDate = t;
            continue;
          }
        }
        if (!matchTime) {
          const st = saatCoz(hucre);
          if (st) {
            matchTime = st;
            continue;
          }
        }
        if (!skor) {
          const sk = skorCoz(hucre);
          if (sk) {
            skor = sk;
            continue;
          }
        }
        if (takimlar.length < 2 && takimMi(hucre)) {
          takimlar.push(hucre);
          continue;
        }
        if (
          !location &&
          (hucre.toLocaleLowerCase("tr-TR").includes("saha") ||
            hucre.toLocaleLowerCase("tr-TR").includes("stadyum"))
        ) {
          location = hucre.slice(0, 60);
        }
      }

      if (!eventDate || takimlar.length < 2) continue;
      homeTeam = takimlar[0].slice(0, 60);
      awayTeam = takimlar[1].slice(0, 60);
      if (skor) {
        homeGoals = skor[0];
        awayGoals = skor[1];
      }
    }

    if (!eventDate || !homeTeam || !awayTeam) continue;

    satirlar.push({
      title: `${homeTeam} - ${awayTeam}`.slice(0, 120),
      event_date: eventDate,
      match_time: matchTime,
      home_team: homeTeam,
      away_team: awayTeam,
      home_goals: homeGoals,
      away_goals: awayGoals,
      week: aktifHafta,
      group_name: aktifGrup,
      league_name: leagueName,
      location,
    });
  }

  return satirlar;
}

function fiksturuCozumle(sayfalar: KaynakSayfa[]): CozumSatir[] {
  const tumSatirlar: CozumSatir[] = [];
  for (const sayfa of sayfalar) {
    tumSatirlar.push(...sayfaFiksturunuCozumle(sayfa));
  }

  const gorulen = new Set<string>();
  return tumSatirlar.filter((s) => {
    const normalizedLeague = ligEtiketiNormalizeEt(s.league_name, s.group_name);
    const k = `${normalizedLeague}__${s.title}__${s.event_date}__${
      s.match_time ?? ""
    }`;
    if (gorulen.has(k)) return false;
    gorulen.add(k);
    return true;
  });
}

function ligUrlListesiCikar(html: string, baseUrl: string): string[] {
  const hrefler =
    html.match(/href=["']([^"']*id=fikstur[^"']*kume_id=\d+[^"']*)["']/gi) || [];
  const benzersiz = new Map<string, string>();

  for (const rawTag of hrefler) {
    const m = rawTag.match(/href=["']([^"']+)["']/i);
    if (!m) continue;
    const temizHref = entityCoz(m[1]).replace(/&amp;/g, "&").trim();
    try {
      const tamUrl = new URL(temizHref, baseUrl);
      const kumeId = tamUrl.searchParams.get("kume_id") || tamUrl.toString();
      if (!benzersiz.has(kumeId)) {
        benzersiz.set(kumeId, tamUrl.toString());
      }
    } catch {
      continue;
    }
  }

  return Array.from(benzersiz.values()).slice(0, 25);
}

function haftaUrlListesiCikar(html: string, baseUrl: string): string[] {
  const hrefler =
    html.match(/href=["']([^"']*id=fikstur[^"']*hafta=\d+[^"']*)["']/gi) || [];
  const benzersiz = new Map<string, string>();

  for (const rawTag of hrefler) {
    const m = rawTag.match(/href=["']([^"']+)["']/i);
    if (!m) continue;
    const temizHref = entityCoz(m[1]).replace(/&amp;/g, "&").trim();
    try {
      const tamUrl = new URL(temizHref, baseUrl);
      const kumeId = tamUrl.searchParams.get("kume_id") || "";
      const hafta = tamUrl.searchParams.get("hafta") || tamUrl.toString();
      const anahtar = `${kumeId}__${hafta}`;
      if (!benzersiz.has(anahtar)) {
        benzersiz.set(anahtar, tamUrl.toString());
      }
    } catch {
      continue;
    }
  }

  return Array.from(benzersiz.values()).slice(0, 40);
}

/**
 * Tek nazik tekrar: Corumfit zaman zaman geçici 5xx / ani kapanma veriyor
 * (16.12.2026'da saatlerce HTTP 500). İlk deneme boş dönerse 2,5 sn bekleyip
 * ONE deneme daha yapılır; hâlâ yoksa null.
 */
// SSRF KAPISI (19.12 denetim Y3): sunucu, personelin/panelden gelen URL'yi
// olduğu gibi çekemez — yalnız corumfit host'ları. Tüm geçiş noktası
// sayfaCek/sayfaCekTek olduğu için (lig/hafta alt URL'leri dahil) kapı burada;
// yönlendirmeler de elle ve her sıçramada aynı host kontrolüyle izlenir.
const CORUMFIT_HOSTLARI = new Set(["corumfit.org", "www.corumfit.org"]);

export function corumfitUrlGecerli(aday: string): boolean {
  try {
    const u = new URL(aday);
    return (
      (u.protocol === "https:" || u.protocol === "http:") &&
      CORUMFIT_HOSTLARI.has(u.hostname.toLowerCase())
    );
  } catch {
    return false;
  }
}

export async function sayfaCek(targetUrl: string): Promise<string | null> {
  if (!corumfitUrlGecerli(targetUrl)) return null;
  const ilk = await sayfaCekTek(targetUrl);
  if (ilk) return ilk;
  await new Promise((r) => setTimeout(r, 2500));
  return sayfaCekTek(targetUrl);
}

async function sayfaCekTek(targetUrl: string): Promise<string | null> {
  try {
    const ab = new AbortController();
    const timer = setTimeout(() => ab.abort(), 12_000);
    // redirect:manual — 3xx hedefi beyaz listeden geçerse EN FAZLA 2 sıçrama
    // izlenir; listeyi ihlal eden Location anında reddedilir.
    let res = await fetch(targetUrl, {
      signal: ab.signal,
      headers: { "User-Agent": "IkbalSpor-FixtureSync/1.0" },
      cache: "no-store",
      redirect: "manual",
    });
    let hedef = targetUrl;
    for (let s1 = 0; s1 < 2 && res.status >= 300 && res.status < 400; s1++) {
      const loc = res.headers.get("location");
      if (!loc) {
        clearTimeout(timer);
        return null;
      }
      let sonraki: URL;
      try {
        sonraki = new URL(loc, hedef);
      } catch {
        clearTimeout(timer);
        return null;
      }
      if (!corumfitUrlGecerli(sonraki.toString())) {
        clearTimeout(timer);
        return null;
      }
      hedef = sonraki.toString();
      res = await fetch(hedef, {
        signal: ab.signal,
        headers: { "User-Agent": "IkbalSpor-FixtureSync/1.0" },
        cache: "no-store",
        redirect: "manual",
      });
    }
    clearTimeout(timer);
    if (!res.ok) return null;

    const buf = await res.arrayBuffer();
    const contentType = (res.headers.get("content-type") || "").toLowerCase();
    const latinProbe = new TextDecoder("latin1")
      .decode(buf.slice(0, 2048))
      .toLowerCase();

    const isTrLegacy =
      contentType.includes("1254") ||
      contentType.includes("8859-9") ||
      latinProbe.includes("windows-1254") ||
      latinProbe.includes("iso-8859-9");

    if (isTrLegacy) {
      try {
        return new TextDecoder("windows-1254").decode(buf);
      } catch {
        return new TextDecoder("latin1").decode(buf);
      }
    }
    return new TextDecoder("utf-8").decode(buf);
  } catch {
    return null;
  }
}

export type CorumfitSenkronSonuc = {
  ok: boolean;
  /** true ise kullanıcıya gösterilecek hata mesajı error'dadır. */
  error?: string;
  errorDurum?: number;
  found: number;
  matchedCount: number;
  insertedCount: number;
  updated: number;
  skipped: number;
  scannedLeagues: number;
  scannedWeeks: number;
  onlyIkbal: boolean;
  errors: string[];
  message: string;
  /**
   * 2026-12-17 "maç bitti" skor bildirimlerinin insan-okur özeti
   * (src/lib/mac-sonucu-bildirimi.ts). Bildirim adımı başarısız olsa bile
   * senkron bozulmaz; neden burada okunur.
   */
  skorBildirimleri?: string[];
};

export type CorumfitSenkronGirdi = {
  /** Doğrudan yapıştırılan HTML (boşsa url'den çekilir). */
  html?: string;
  url?: string;
  tumLiglerIsteniyor: boolean;
  sadeceIkbal: boolean;
  supabase: SupabaseClient;
};

/**
 * Corumfit fikstürünü çek/parse et ve tasks_assignments'a işle.
 * Eski route davranışının birebir aynısıdır (mesaj metinleri dahil);
 * tek YENİLİK: insert'e normalize edilmiş lig_grubu yazılır.
 */
export async function corumfitSenkronuCalistir(
  girdi: CorumfitSenkronGirdi
): Promise<CorumfitSenkronSonuc> {
  const supabase = girdi.supabase;

  const html = girdi.html || "";
  const url = girdi.url || "";

  let kaynakHtml = html;
  if (!kaynakHtml) {
    if (!/^https?:\/\//i.test(url)) {
      return {
        ok: false,
        error:
          "Geçerli bir fikstür adresi girin veya HTML içeriğini yapıştırın.",
        errorDurum: 400,
        found: 0,
        matchedCount: 0,
        insertedCount: 0,
        updated: 0,
        skipped: 0,
        scannedLeagues: 0,
        scannedWeeks: 0,
        onlyIkbal: girdi.sadeceIkbal,
        errors: [],
        message: "",
      };
    }
    const fetched = await sayfaCek(url);
    if (!fetched) {
      return {
        ok: false,
        error:
          "Fikstür kaynağına ulaşılamadı veya zaman aşımına uğradı. Hiçbir veri silinmedi — mevcut maçların güvende. Kaynak site çökükse bu düğmeye tekrar basmana gerek yok; site açılınca tek 'Maç Yenile' her şeyi tazeleyecektir. Alternatif: sayfayı tarayıcıdan kopyalayıp HTML alanına yapıştırabilirsin.",
        errorDurum: 502,
        found: 0,
        matchedCount: 0,
        insertedCount: 0,
        updated: 0,
        skipped: 0,
        scannedLeagues: 0,
        scannedWeeks: 0,
        onlyIkbal: girdi.sadeceIkbal,
        errors: [],
        message: "",
      };
    }
    kaynakHtml = fetched;
  }

  const kaynakSayfalar: KaynakSayfa[] = [
    {
      html: kaynakHtml,
      url: /^https?:\/\//i.test(url) ? url : undefined,
      defaultLeague: ligAdiBul(kaynakHtml, url || undefined),
      defaultWeek: haftaNoUrlBul(url || undefined),
    },
  ];

  let tarananLigSayisi = 0;
  let tarananHaftaSayisi = 0;

  if (girdi.tumLiglerIsteniyor && /^https?:\/\//i.test(url)) {
    const ligUrlListesi = ligUrlListesiCikar(kaynakHtml, url);
    const ziyaretEdilen = new Set<string>([url]);

    for (const ligUrl of ligUrlListesi) {
      if (ziyaretEdilen.has(ligUrl)) continue;
      ziyaretEdilen.add(ligUrl);

      const ligHtml = await sayfaCek(ligUrl);
      if (!ligHtml) continue;

      tarananLigSayisi += 1;
      const ligAdi = ligAdiBul(ligHtml, ligUrl);
      kaynakSayfalar.push({
        html: ligHtml,
        url: ligUrl,
        defaultLeague: ligAdi,
        defaultWeek: haftaNoUrlBul(ligUrl),
      });

      const haftaUrlleri = haftaUrlListesiCikar(ligHtml, ligUrl);
      for (const haftaUrl of haftaUrlleri) {
        if (ziyaretEdilen.has(haftaUrl)) continue;
        ziyaretEdilen.add(haftaUrl);

        const haftaHtml = await sayfaCek(haftaUrl);
        if (!haftaHtml) continue;

        tarananHaftaSayisi += 1;
        kaynakSayfalar.push({
          html: haftaHtml,
          url: haftaUrl,
          defaultLeague: ligAdi || ligAdiBul(haftaHtml, haftaUrl),
          defaultWeek: haftaNoUrlBul(haftaUrl),
        });
      }
    }
  } else if (/^https?:\/\//i.test(url)) {
    const haftaUrlleri = haftaUrlListesiCikar(kaynakHtml, url);
    const aktifLigAdi = ligAdiBul(kaynakHtml, url);
    const ziyaretEdilen = new Set<string>([url]);

    for (const haftaUrl of haftaUrlleri) {
      if (ziyaretEdilen.has(haftaUrl)) continue;
      ziyaretEdilen.add(haftaUrl);

      const haftaHtml = await sayfaCek(haftaUrl);
      if (!haftaHtml) continue;

      tarananHaftaSayisi += 1;
      kaynakSayfalar.push({
        html: haftaHtml,
        url: haftaUrl,
        defaultLeague: aktifLigAdi || ligAdiBul(haftaHtml, haftaUrl),
        defaultWeek: haftaNoUrlBul(haftaUrl),
      });
    }
  }

  const allFound = fiksturuCozumle(kaynakSayfalar);
  if (allFound.length === 0) {
    return {
      ok: false,
      error:
        "Gönderilen içerikte çözümlenebilir fikstür satırı bulunamadı (tarih + iki takım + isteğe bağlı skor beklenir). Ham HTML'yi doğrudan yapıştırmayı deneyin.",
      errorDurum: 422,
      found: 0,
      matchedCount: 0,
      insertedCount: 0,
      updated: 0,
      skipped: 0,
      scannedLeagues: tarananLigSayisi,
      scannedWeeks: tarananHaftaSayisi,
      onlyIkbal: girdi.sadeceIkbal,
      errors: [],
      message: "",
    };
  }

  const hedefMaclar = girdi.sadeceIkbal
    ? allFound.filter((satir) => ikbalMaciMi(satir))
    : allFound;
  const digerMacSayisi = allFound.length - hedefMaclar.length;

  // SAYFALI DÖKÜM (19.12 denetim O5): PostgREST varsayılanı 1000 satırla
  // sınırlar; sayfasız okuma 1000+ maçta mevcutHarita'yı eksik kurar ve VAR
  // satırlarını "yeni" sayıp çift insert'lerdi (16.12 sınıfı kaza). Aynı
  // kalıp sync-corumfit-matches.tamDokum'da zaten çözülmüştü — burada da
  // uygulanır; okuma tamamen başarısızsa HİÇBİR ŞEY YAZILMAZ (eksik harita
  // = çift satır riski; eski kod bu hatayı sessiz yutuyordu).
  const sayfalıMevcut = async (
    kolonlar: string
  ): Promise<{ rows: unknown[]; hata: { message: string } | null }> => {
    const tum: unknown[] = [];
    for (let bas = 0; ; bas += 500) {
      const { data, error } = await supabase
        .from("tasks_assignments")
        .select(kolonlar)
        .order("id")
        .range(bas, bas + 499);
      if (error) return { rows: tum, hata: error };
      const sayfa = (data ?? []) as unknown[];
      tum.push(...sayfa);
      if (sayfa.length < 500) break;
    }
    return { rows: tum, hata: null };
  };
  let mevcutGetiri = await sayfalıMevcut(
    "id, title, event_date, age_group, home_goals, score, lig_grubu"
  );
  if (mevcutGetiri.hata && /lig_grubu/.test(mevcutGetiri.hata.message || "")) {
    // Kolon canlıda yok: etiketsiz devam et (aşağıdaki insert akışıyla uyumlu).
    // lig_grubu alanı yoksa map'te grupVar false kalır (opsiyonel alan).
    mevcutGetiri = await sayfalıMevcut(
      "id, title, event_date, age_group, home_goals, score"
    );
  }
  if (mevcutGetiri.hata) {
    return {
      ok: false,
      error:
        `Mevcut maç kayıtları okunamadı (${mevcutGetiri.hata.message}) — çift ` +
        "satır oluşmasını önlemek için bu turda hiçbir veri yazılmadı.",
      errorDurum: 502,
      found: allFound.length,
      matchedCount: 0,
      insertedCount: 0,
      updated: 0,
      skipped: 0,
      scannedLeagues: 0,
      scannedWeeks: 0,
      onlyIkbal: girdi.sadeceIkbal,
      errors: [],
      message: "",
    };
  }
  const mevcut = mevcutGetiri.rows;
  const mevcutHarita = new Map<
    string,
    { id: string; skorVar: boolean; grupVar: boolean }
  >(
    ((mevcut || []) as Array<{
      id: string;
      title: string;
      event_date: string;
      age_group: string | null;
      home_goals: number | string | null;
      score: string | null;
      lig_grubu?: string | null;
    }>).map((t) => [
      `${(t.title || "").trim().toLocaleLowerCase("tr-TR")}__${(
        t.event_date || ""
      ).slice(0, 10)}__${ligEtiketiNormalizeEt(
        t.age_group,
        null
      ).toLocaleLowerCase("tr-TR")}`,
      {
        id: t.id,
        skorVar: t.home_goals !== null && t.home_goals !== undefined,
        grupVar: !!(t.lig_grubu || "").trim(),
      },
    ])
  );

  let insertedCount = 0;
  let updated = 0;
  let grupBackfill = 0;
  // Canlı şemada lig_grubu kolonu yoksa (migration henüz çalışmamış) insert
  // etiket ALANINDAN arındırılıp yeniden denenir: akış hiç kilitlenmez,
  // yalnız grup etiketleri o tur için boş kalır.
  let ligGrubuKolonuYok = false;
  let mevcutAtlanan = 0;
  const hatalar: string[] = [];
  // 17.12 düzenlemesi: yeni satırlar döngüde TEK TEK insert edilmek yerine
  // burada toplanır ve döngü sonunda 500'lük dilimlerle tek çok-satırlı
  // insert olarak yazılır (eskisi ~374 maç = ~374 HTTP isteğiydi).
  const eklenecekSatirlar: { title: string; govde: Record<string, unknown> }[] =
    [];

  for (const satir of hedefMaclar) {
    if (!satir.league_name) {
      hatalar.push(`${satir.title}: lig adı tespit edilemedi`);
      continue;
    }

    const kategoriEtiketi = ligEtiketiNormalizeEt(
      satir.league_name,
      satir.group_name
    );

    const anahtar = `${satir.title.trim().toLocaleLowerCase("tr-TR")}__${
      satir.event_date
    }__${kategoriEtiketi.toLocaleLowerCase("tr-TR")}`;
    const mevcutKayit = mevcutHarita.get(anahtar);

    if (mevcutKayit) {
      // 2026-12-17 GRUBU BACKFİLLİ: 12-16 öncesinden gelen eski satırlar
      // lig_grubu=NULL kalıyordu (bu dal yalnız skoru güncellüyordu) ve
      // "hepsiGruplu" kuralı o yüzden U14'te düşüyordu → Corumfit yeniden
      // çekildiğinde eksik grup etiketi artık YAZILIR.
      const yeniGrup = ligGrubuKolonuYok
        ? null
        : ligGrubuNormalizeEt(satir.group_name);
      const skorEksik = !mevcutKayit.skorVar && satir.home_goals !== null;
      const grupEksik = !!yeniGrup && !mevcutKayit.grupVar;
      if (skorEksik || grupEksik) {
        const guncelle: Record<string, unknown> = {};
        if (skorEksik) {
          guncelle.home_goals = satir.home_goals;
          guncelle.away_goals = satir.away_goals;
          guncelle.score = `${satir.home_goals} - ${satir.away_goals ?? 0}`;
        }
        if (grupEksik) guncelle.lig_grubu = yeniGrup;
        let { error } = await supabase
          .from("tasks_assignments")
          .update(guncelle as never)
          .eq("id", mevcutKayit.id);
        if (error && /lig_grubu/.test(error.message || "")) {
          ligGrubuKolonuYok = true;
          delete guncelle.lig_grubu;
          if (Object.keys(guncelle).length > 0) {
            const ikinci = await supabase
              .from("tasks_assignments")
              .update(guncelle as never)
              .eq("id", mevcutKayit.id);
            error = ikinci.error ?? null;
          } else {
            error = null;
          }
        }
        if (!error) {
          updated += 1;
          if (grupEksik && !skorEksik) grupBackfill += 1;
        } else hatalar.push(`${satir.title}: ${error.message}`);
      } else {
        mevcutAtlanan += 1;
      }
      continue;
    }

    const locationText = satir.location || "Belirtilmedi";
    const hasShuttle = resolveDefaultShuttleForLocation(locationText);

    const govde: Record<string, unknown> = {
      title: satir.title,
      task_type: "maç",
      age_group: kategoriEtiketi.slice(0, 100),
      event_date: satir.event_date,
      match_time: satir.match_time || "14:00",
      home_team: satir.home_team,
      away_team: satir.away_team,
      home_goals: satir.home_goals,
      away_goals: satir.away_goals,
      score:
        satir.home_goals !== null
          ? `${satir.home_goals} - ${satir.away_goals ?? 0}`
          : null,
      week: satir.week,
      location: locationText,
      has_shuttle: hasShuttle,
      notes: hasShuttle
        ? "Corumfit senkronizasyonuyla eklendi"
        : "Corumfit senkronizasyonuyla eklendi (Nazmi Avluca — Servis Yok)",
    };
    if (!ligGrubuKolonuYok) {
      govde.lig_grubu = ligGrubuNormalizeEt(satir.group_name);
    }
    eklenecekSatirlar.push({ title: satir.title, govde });
  }

  // ——— TOPLU INSERT (17.12 düzenlemesi) ———
  // Plain insert korunur (upsert DEĞİL): satırlarda id yok, PK default,
  // on_conflict yok → çakışma davranışı birebir eski ile aynı.
  // Anlam korunumu:
  //  - lig_grubu kolonu canlıda yoksa bayrak kalkar, kolon KALAN tüm
  //    satırlardan düşürülüp dilim etiketsiz yeniden denenir (eskisi gibi),
  //  - kısmi başarı korunur: bir dilim hata verirse PostgREST o dilimin
  //    tamamını geri almış olur (tek SQL tümceyi), bu yüzden dilim satır
  //    satır yeniden denenir; yalnız gerçekten bozuk satırlar hatalar'a
  //    düşer, iyi satırlar yazılmaya devam eder.
  //  - insertedCount gerçek yazılan satır sayısını sayar.
  if (eklenecekSatirlar.length > 0) {
    const tekSatirEkle = async (kayit: {
      title: string;
      govde: Record<string, unknown>;
    }) => {
      let { error } = await supabase
        .from("tasks_assignments")
        .insert(kayit.govde as never);
      if (error && /lig_grubu/.test(error.message || "")) {
        ligGrubuKolonuYok = true;
        delete kayit.govde.lig_grubu;
        const ikinci = await supabase
          .from("tasks_assignments")
          .insert(kayit.govde as never);
        error = ikinci.error ?? null;
      }
      if (error) {
        hatalar.push(`${kayit.title}: ${error.message}`);
      } else {
        insertedCount += 1;
      }
    };
    const DILIM_BOYU = 500;
    for (let i = 0; i < eklenecekSatirlar.length; i += DILIM_BOYU) {
      const dilim = eklenecekSatirlar.slice(i, i + DILIM_BOYU);
      let { error } = await supabase
        .from("tasks_assignments")
        .insert(dilim.map((s) => s.govde) as never);
      if (error && /lig_grubu/.test(error.message || "")) {
        // Kolon canlıda yok: etiketi düşür, TEK SEFER etiketsiz dene ve
        // sonraki dilimlerde kolonu hiç gönderme (migration bekleniyor).
        ligGrubuKolonuYok = true;
        for (let j = i; j < eklenecekSatirlar.length; j++) {
          delete eklenecekSatirlar[j].govde.lig_grubu;
        }
        error = (
          await supabase
            .from("tasks_assignments")
            .insert(dilim.map((s) => s.govde) as never)
        ).error;
      }
      if (error) {
        // Dilimin hiçbiri yazılmadı: satır satır dene, iyi satırlar düşmesin.
        for (const kayit of dilim) await tekSatirEkle(kayit);
      } else {
        insertedCount += dilim.length;
      }
    }
  }

  const toplamAtlanan = digerMacSayisi + mevcutAtlanan + hatalar.length;
  const taramaDetaylari = [
    tarananLigSayisi > 0 ? `${tarananLigSayisi} alt lig` : null,
    tarananHaftaSayisi > 0 ? `${tarananHaftaSayisi} hafta sayfası` : null,
  ]
    .filter(Boolean)
    .join(", ");
  const taramaOzeti = taramaDetaylari ? ` (${taramaDetaylari} tarandı)` : "";
  const filtreNotu =
    girdi.sadeceIkbal && digerMacSayisi > 0
      ? ` ${digerMacSayisi} diğer takım maçı filtrelendi.`
      : "";
  const hataNotu =
    hatalar.length > 0 ? ` Hatalar: ${hatalar.slice(0, 3).join(" | ")}` : "";
  const kolonNotu = ligGrubuKolonuYok
    ? " UYARI: lig_grubu kolonu canlı veritabanında YOK (migration çalıştırılmamış) — maçlar etiketsiz eklendi; küme bilgisi için 20261216120000_tasks_lig_grubu.sql'i çalıştırıp tekrar yenile."
    : "";

  // ——— MAÇ BİTTİ → SKOR BİLDİRİMİ (2026-12-17) ———
  // Sonucu sonradan dolan/el girişi yapılan İkbal maçları için tek seferlik
  // push (tekrar-önleme activity_logs izinde). Helper kendi hatasını yutar
  // ve throw etmez: bildirim katmanı senkronu asla kıramaz. Hem bu route
  // hem /api/admin/mac-yenile buradan geçtiği için iki giriş de kapsanır.
  const skorBildirimleri = await skorBildirimleriniGonder(supabase);
  const skorBildirimNotu =
    skorBildirimleri.length > 0 ? ` ${skorBildirimleri.join(" ")}` : "";

  const grupNotu =
    grupBackfill > 0
      ? ` ${grupBackfill} eski satırda eksik grup etiketi tamamlandı.`
      : "";
  const message =
    `Corumfit tarandı${taramaOzeti}: ${allFound.length} maç bulundu, ${hedefMaclar.length} İkbal maçı incelendi, ` +
    `${insertedCount} yeni maç eklendi, ${updated} skor güncellendi.${grupNotu} ` +
    `(${toplamAtlanan} kayıt atlandı)${filtreNotu}${hataNotu}${skorBildirimNotu}`;

  return {
    ok: true,
    found: allFound.length,
    matchedCount: hedefMaclar.length,
    insertedCount,
    updated,
    skipped: toplamAtlanan,
    scannedLeagues: tarananLigSayisi,
    scannedWeeks: tarananHaftaSayisi,
    onlyIkbal: girdi.sadeceIkbal,
    errors: hatalar,
    message,
    skorBildirimleri,
  };
}
