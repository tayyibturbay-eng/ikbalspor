import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { personeliDogrula } from "@/lib/staff-session";
import { istemciIp, metinTemizle, sinirla, sinirYaniti } from "@/lib/rate-limit";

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
  location: string | null;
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
  ocak: "01", subat: "02", mart: "03", nisan: "04", mayis: "05",
  haziran: "06", temmuz: "07", agustos: "08", eylul: "09",
  kasim: "10", aralik: "11",
  şubat: "02", mayıs: "05", ağustos: "08", eylül: "09", kasım: "11", aralık: "12",
};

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
  m = s.match(/(\d{1,2})\s+([a-zçğıöşü]+)\.?\s+(\d{4})/i);
  if (m && TR_AYLAR[m[2]]) {
    return `${m[3]}-${TR_AYLAR[m[2]]}-${m[1].padStart(2, "0")}`;
  }
  return null;
}

function skorCoz(raw: string): [number, number] | null {
  const m = raw.trim().match(/^(\d{1,2})\s*[-:x–]\s*(\d{1,2})$/i);
  if (!m) return null;
  return [Number(m[1]), Number(m[2])];
}

function saatCoz(raw: string): string | null {
  const m = raw.trim().match(/^([01]?\d|2[0-3]):([0-5]\d)/);
  return m ? `${m[1].padStart(2, "0")}:${m[2]}` : null;
}

const HEADER_KELIMELER = [
  "takım", "takim", "maç", "mac", "skor", "saat", "saha", "hafta",
  "tarih", "grup", "fikstür", "fikstur", "hakem", "yayın", "yayin",
];

function takimMi(raw: string): boolean {
  const s = raw.trim();
  if (s.length < 3 || s.length > 60) return false;
  if (/\d\s*[-:x–]\s*\d/.test(s)) return false;
  if (!/[a-zA-ZçğıöşüÇĞİÖŞÜ]/.test(s)) return false;
  const low = s.toLocaleLowerCase("tr-TR");
  return !HEADER_KELIMELER.some((k) => low === k);
}

function fiksturuCozumle(html: string): CozumSatir[] {
  const satirlar: CozumSatir[] = [];
  const trBlok = html.match(/<tr[\s\S]*?<\/tr>/gi) || [];

  for (const blok of trBlok) {
    const hucreler = (blok.match(/<t[dh][\s\S]*?<\/t[dh]>/gi) || []).map(
      (h) => htmlMetin(h)
    );
    if (hucreler.length < 3) continue;

    let eventDate: string | null = null;
    let matchTime: string | null = null;
    let week: number | null = null;
    let skor: [number, number] | null = null;
    const takimlar: string[] = [];
    let location: string | null = null;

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
      if (week === null && /^\d{1,2}$/.test(hucre)) {
        week = Number(hucre);
        continue;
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

    const [home, away] = takimlar;
    satirlar.push({
      title: `${home} - ${away}`.slice(0, 120),
      event_date: eventDate,
      match_time: matchTime,
      home_team: home.slice(0, 60),
      away_team: away.slice(0, 60),
      home_goals: skor ? skor[0] : null,
      away_goals: skor ? skor[1] : null,
      week,
      location,
    });
  }

  // Aynı başlık+tarih mükerrerlerini ayıkla
  const gorulen = new Set<string>();
  return satirlar.filter((s) => {
    const k = `${s.title}__${s.event_date}`;
    if (gorulen.has(k)) return false;
    gorulen.add(k);
    return true;
  });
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

  let html =
    typeof govde?.html === "string" ? govde.html.slice(0, 2_000_000) : "";

  if (!html) {
    const url = typeof govde?.url === "string" ? govde.url.trim() : "";
    if (!/^https?:\/\//i.test(url)) {
      return NextResponse.json(
        { ok: false, error: "Geçerli bir fikstür adresi girin veya HTML içeriğini yapıştırın." },
        { status: 400 }
      );
    }
    try {
      const ab = new AbortController();
      const timer = setTimeout(() => ab.abort(), 12_000);
      const res = await fetch(url, {
        signal: ab.signal,
        headers: { "User-Agent": "IkbalSpor-FixtureSync/1.0" },
        cache: "no-store",
      });
      clearTimeout(timer);
      if (!res.ok) {
        return NextResponse.json(
          {
            ok: false,
            error: `Fikstür kaynağına ulaşılamadı (HTTP ${res.status}). Sayfayı tarayıcıdan kopyalayıp HTML alanına yapıştırarak da senkronize edebilirsiniz.`,
          },
          { status: 502 }
        );
      }
      html = await res.text();
    } catch {
      return NextResponse.json(
        {
          ok: false,
          error: "Fikstür kaynağına bağlantı kurulamadı (zaman aşımı veya DNS hatası). HTML yapıştırma seçeneğini kullanabilirsiniz.",
        },
        { status: 504 }
      );
    }
  }

  const found = fiksturuCozumle(html);
  if (found.length === 0) {
    return NextResponse.json(
      {
        ok: false,
        error:
          "Gönderilen içerikte çözümlenebilir fikstür satırı bulunamadı (tarih + iki takım + isteğe bağlı skor beklenir). Ham HTML'yi doğrudan yapıştırmayı deneyin.",
      },
      { status: 422 }
    );
  }

  const supabase = createServerSupabaseClient();

  const { data: mevcut } = await supabase
    .from("tasks_assignments")
    .select("id, title, event_date, home_goals, score");
  const mevcutHarita = new Map<string, { id: string; skorVar: boolean }>(
    ((mevcut || []) as Array<{
      id: string;
      title: string;
      event_date: string;
      home_goals: number | string | null;
      score: string | null;
    }>).map((t) => [
      `${(t.title || "").trim()}__${(t.event_date || "").slice(0, 10)}`,
      {
        id: t.id,
        skorVar: t.home_goals !== null && t.home_goals !== undefined,
      },
    ])
  );

  let insertedCount = 0;
  let updated = 0;
  const hatalar: string[] = [];

  for (const satir of found) {
    const anahtar = `${satir.title}__${satir.event_date}`;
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
        else hatalar.push(`${satir.title}: skor güncellenemedi`);
      }
      continue;
    }

    const { error } = await supabase.from("tasks_assignments").insert({
      title: satir.title,
      task_type: "maç",
      age_group: "Çorum Süper Amatör Ligi",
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
      location: satir.location || "Belirtilmedi",
      notes: "Corumfit senkronizasyonuyla eklendi",
    });
    if (error) {
      hatalar.push(`${satir.title}: eklenemedi`);
    } else {
      insertedCount += 1;
    }
  }

  const message =
    `Corumfit tarandı: ${found.length} maç bulundu, ${insertedCount} yeni maç eklendi, ` +
    `${updated} skor güncellendi.` +
    (hatalar.length ? ` (${hatalar.length} kayıt atlandı)` : "");

  return NextResponse.json({
    ok: true,
    found: found.length,
    insertedCount,
    updated,
    message,
  });
}
