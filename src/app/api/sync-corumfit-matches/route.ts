import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { personeliDogrula } from "@/lib/staff-session";
import { istemciIp, sinirla, sinirYaniti } from "@/lib/rate-limit";
import { resolveDefaultShuttleForLocation } from "@/lib/club-utils";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type CozumSatir = {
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

function ligEtiketiNormalizeEt(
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

async function sayfaCek(targetUrl: string): Promise<string | null> {
  try {
    const ab = new AbortController();
    const timer = setTimeout(() => ab.abort(), 12_000);
    const res = await fetch(targetUrl, {
      signal: ab.signal,
      headers: { "User-Agent": "IkbalSpor-FixtureSync/1.0" },
      cache: "no-store",
    });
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

export async function POST(req: Request) {
  const yetki = await personeliDogrula(req);
  if (!yetki.ok) {
    return NextResponse.json(
      { ok: false, error: yetki.hata },
      { status: yetki.durum }
    );
  }

  const limit = sinirla(`corumfit:${istemciIp(req)}`, 6, 10 * 60 * 1000);
  if (!limit.izinli) {
    return sinirYaniti(
      limit,
      "Senkronizasyon için çok fazla deneme yapıldı. Lütfen biraz bekleyin."
    );
  }

  const govde = (await req.json().catch(() => null)) as Record<
    string,
    unknown
  > | null;

  const tumLiglerIsteniyor =
    govde?.allLeagues === true || govde?.tumLigler === true;

  const sadeceIkbal =
    typeof govde?.onlyIkbal === "boolean" ? govde.onlyIkbal : true;

  let html =
    typeof govde?.html === "string" ? govde.html.slice(0, 2_000_000) : "";

  const url = typeof govde?.url === "string" ? govde.url.trim() : "";

  if (!html) {
    if (!/^https?:\/\//i.test(url)) {
      return NextResponse.json(
        {
          ok: false,
          error:
            "Geçerli bir fikstür adresi girin veya HTML içeriğini yapıştırın.",
        },
        { status: 400 }
      );
    }
    const fetched = await sayfaCek(url);
    if (!fetched) {
      return NextResponse.json(
        {
          ok: false,
          error:
            "Fikstür kaynağına ulaşılamadı veya zaman aşımına uğradı. Sayfayı tarayıcıdan kopyalayıp HTML alanına yapıştırarak da senkronize edebilirsiniz.",
        },
        { status: 502 }
      );
    }
    html = fetched;
  }

  const kaynakSayfalar: KaynakSayfa[] = [
    {
      html,
      url: /^https?:\/\//i.test(url) ? url : undefined,
      defaultLeague: ligAdiBul(html, url || undefined),
      defaultWeek: haftaNoUrlBul(url || undefined),
    },
  ];

  let tarananLigSayisi = 0;
  let tarananHaftaSayisi = 0;

  if (tumLiglerIsteniyor && /^https?:\/\//i.test(url)) {
    const ligUrlListesi = ligUrlListesiCikar(html, url);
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
    const haftaUrlleri = haftaUrlListesiCikar(html, url);
    const aktifLigAdi = ligAdiBul(html, url);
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
    return NextResponse.json(
      {
        ok: false,
        error:
          "Gönderilen içerikte çözümlenebilir fikstür satırı bulunamadı (tarih + iki takım + isteğe bağlı skor beklenir). Ham HTML'yi doğrudan yapıştırmayı deneyin.",
      },
      { status: 422 }
    );
  }

  const hedefMaclar = sadeceIkbal
    ? allFound.filter((satir) => ikbalMaciMi(satir))
    : allFound;
  const digerMacSayisi = allFound.length - hedefMaclar.length;

  const supabase = createServerSupabaseClient();

  const { data: mevcut } = await supabase
    .from("tasks_assignments")
    .select("id, title, event_date, age_group, home_goals, score");
  const mevcutHarita = new Map<string, { id: string; skorVar: boolean }>(
    ((mevcut || []) as Array<{
      id: string;
      title: string;
      event_date: string;
      age_group: string | null;
      home_goals: number | string | null;
      score: string | null;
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
      },
    ])
  );

  let insertedCount = 0;
  let updated = 0;
  let mevcutAtlanan = 0;
  const hatalar: string[] = [];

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
      if (!mevcutKayit.skorVar && satir.home_goals !== null) {
        const { error } = await supabase
          .from("tasks_assignments")
          .update({
            home_goals: satir.home_goals,
            away_goals: satir.away_goals,
            score: `${satir.home_goals} - ${satir.away_goals ?? 0}`,
          })
          .eq("id", mevcutKayit.id);
        if (!error) updated += 1;
        else hatalar.push(`${satir.title}: ${error.message}`);
      } else {
        mevcutAtlanan += 1;
      }
      continue;
    }

    const locationText = satir.location || "Belirtilmedi";
    const hasShuttle = resolveDefaultShuttleForLocation(locationText);

    const { error } = await supabase.from("tasks_assignments").insert({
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
    });
    if (error) {
      hatalar.push(`${satir.title}: ${error.message}`);
    } else {
      insertedCount += 1;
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
    sadeceIkbal && digerMacSayisi > 0
      ? ` ${digerMacSayisi} diğer takım maçı filtrelendi.`
      : "";
  const hataNotu =
    hatalar.length > 0 ? ` Hatalar: ${hatalar.slice(0, 3).join(" | ")}` : "";

  const message =
    `Corumfit tarandı${taramaOzeti}: ${allFound.length} maç bulundu, ${hedefMaclar.length} İkbal maçı incelendi, ` +
    `${insertedCount} yeni maç eklendi, ${updated} skor güncellendi. ` +
    `(${toplamAtlanan} kayıt atlandı)${filtreNotu}${hataNotu}`;

  return NextResponse.json({
    ok: true,
    found: allFound.length,
    matchedCount: hedefMaclar.length,
    insertedCount,
    updated,
    skipped: toplamAtlanan,
    scannedLeagues: tarananLigSayisi,
    scannedWeeks: tarananHaftaSayisi,
    onlyIkbal: sadeceIkbal,
    errors: hatalar,
    message,
  });
}