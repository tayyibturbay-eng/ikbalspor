// AİDAT HATIRLATMA CRON'u — Vercel Cron her gün 06:00 UTC (= 09:00 TR).
// Koruma: auto-notify / mac-yedek / refleks-odul ile AYNI desen — CRON_SECRET
// tanımsızsa 500; Authorization başlığı `Bearer <secret>` değilse 401.
// (Vercel cron, CRON_SECRET tanımlıysa isteklere bu başlığı otomatik ekler.)
//
// Tablo gerçeği: dues'ta vade tarihi KOLONU yok (satır ödemeye gelince
// yazılıyor; bekleyen aidadın satırı bile olmayabilir). Vade, dönemden
// türetilir — bu yüzden YENİ KOLON/MIGRATION GEREKMİYOR:
//   • Gecikmiş: bir önceki 2 dönemin dues tablosunda "Ödendi" karşılığı
//     olmayan aidatları; ödenene kadar her gün hatırlatılır. Daha eski
//     dönemler kapsam dışıdır (kulüp elle takip eder; bak: GECIKMIS_GERI).
//   • Yaklaşan: içinde bulunulan dönemin aidatı ayın 25'inden itibaren
//     ("ay sonu yaklaşıyor") hatırlatılır — VADE_GUNU.
//   • Tutar: panelin aidat ekranının da okuduğu club_settings."monthly_fee"
//     anahtarı mesaj sonuna eklenir (anahtar yoksa tutar cümlesi atlanır).
// Tekrar-önleme (auto-notify'nin activity_logs deseni): her hatırlatma için
// activity_logs'a `aidat:<sporcu>:<dönem>:<TR-tarih>` izi bırakılır — AYNI
// aidat günde en fazla 1 kez bildirilir. Bir sporcuya günde tek push gider
// (bekleyen dönemler tek mesajda birleştirilir); aynı metni paylaşan
// sporcular tek partide toplanır (Expo çağrısı başına ~6 sn makbuz bekleme
// olduğu için mesaj başına 1 gönderim şart).
// Push mevcut kulupPushGonder helper'ına devredilir (kanal/ses/ölü token
// temizliği onda); DuesTab'ın elle hatırlatması gibi duyuru panosuna düşmez
// — club_messages'a yazılmaz.

import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { kulupPushGonder } from "@/lib/club-push";
import { aidatDonemEtiketi } from "@/lib/aidat";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Birkaç tablo okuması + mesaj başına Expo gönderimi (makbuz bekleme dahil):
// mac-yedek ile aynı 60 sn tavanı.
export const maxDuration = 60;

/** İçinde bulunulan dönem için "ay sonu yaklaşıyor" uyarısının başladığı gün. */
const VADE_GUNU = 25;
/** Gecikmiş taramasının geriye dönük penceresi (ay). Daha eskisi sessiz. */
const GECIKMIS_GERI = 2;
const LOG_EYLEM = "Aidat Hatırlatma";
const LOG_AKTOR = "Sistem (Cron)";

// "Ödenmiş" sayılan statü kümesi — dues_tek_aidat_odeyen indeksi
// (20261215030000_aidat_tekilleme.sql) ve DuesTab.isPaidStatus() ile aynı.
const ODENMIS_STATULER = new Set(["ödendi", "odendi", "paid", "güncel", "guncel"]);

function odenmisMi(status: unknown): boolean {
  return ODENMIS_STATULER.has(
    String(status ?? "")
      .trim()
      .toLocaleLowerCase("tr-TR")
  );
}

type DueRow = {
  player_id?: string | null;
  due_month?: string | null;
  status?: string | null;
  payment_date?: string | null;
  created_at?: string | null;
};

/**
 * Satırın aidat dönemi ("YYYY-AA"). due_month boş eski satırlar için
 * DuesTab.getRecordMonth() ile aynı öncelik sırası (payment_date →
 * created_at). Panelden gelen her insert due_month yazdığı için bu yalnız
 * eski kayıtları kapsayan bir güvenlik ağıdır.
 */
function satirinDonemi(r: DueRow): string | null {
  const dm = String(r.due_month ?? "").trim();
  if (/^\d{4}-\d{2}/.test(dm)) return dm.slice(0, 7);
  const pd = String(r.payment_date ?? "");
  if (/^\d{4}-\d{2}/.test(pd)) return pd.slice(0, 7);
  const ca = String(r.created_at ?? "");
  if (/^\d{4}-\d{2}/.test(ca)) return ca.slice(0, 7);
  return null;
}

/** Türkiye daima UTC+3; saat dilimi kütüphanesi olmadan güvenli hesap
 *  (auto-notify/refleks-odul ile aynı yaklaşım). */
function bugunTR(): { tarih: string; yil: number; ay: number; gun: number } {
  const d = new Date(Date.now() + 3 * 3600 * 1000);
  return {
    tarih: d.toISOString().slice(0, 10),
    yil: d.getUTCFullYear(),
    ay: d.getUTCMonth() + 1,
    gun: d.getUTCDate(),
  };
}

/** Bugünden n ay geriye dönemin "YYYY-AA" anahtarı. */
function donemGeri(yil: number, ay: number, n: number): string {
  const t = ay - 1 - n;
  return `${yil + Math.floor(t / 12)}-${String((t % 12 + 12) % 12 + 1).padStart(2, "0")}`;
}

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return NextResponse.json(
      { ok: false, error: "CRON_SECRET tanımlı değil; Vercel env'e ekle." },
      { status: 500 }
    );
  }
  const auth = req.headers.get("authorization") || "";
  if (auth !== `Bearer ${secret}`) {
    return NextResponse.json({ ok: false, error: "Yetkisiz" }, { status: 401 });
  }

  let supabase: ReturnType<typeof createServerSupabaseClient>;
  try {
    supabase = createServerSupabaseClient();
  } catch (e) {
    console.error(
      "cron/aidat: sunucu istemcisi kurulamadı",
      e instanceof Error ? e.message : e
    );
    return NextResponse.json(
      { ok: false, error: "Sunucu yapılandırması eksik." },
      { status: 503 }
    );
  }

  const { tarih, yil, ay, gun } = bugunTR();
  const guncelDonem = donemGeri(yil, ay, 0);
  // Eskiden yeniye gecikmiş penceresi: [T-2, T-1].
  const gecikmisDonemler = Array.from({ length: GECIKMIS_GERI }, (_, i) =>
    donemGeri(yil, ay, GECIKMIS_GERI - i)
  );
  const tarananDonemler = [guncelDonem, ...gecikmisDonemler];

  // players tablosunda "aktif" bayrağı YOK (kadro = players satırları;
  // auto-notify de aynı varsayım) — tüm sporcular taranır.
  const baslangicTR = `${gecikmisDonemler[0]}-01T00:00:00+03:00`;
  const [
    { data: oyuncuSatirlari, error: oyuncuHata },
    { data: aidatSatirlari, error: aidatHata },
    duesEskiSonuc,
    { data:ayarSatiri },
    { data: bugunIzler },
  ] = await Promise.all([
    supabase.from("players").select("id, full_name"),
    supabase
      .from("dues")
      .select("player_id, due_month, status, payment_date, created_at")
      .in("due_month", tarananDonemler),
    // due_month boş eski satırlar (dönem sonradan payment_date/created_at'tan
    // çözülür) — best-effort; hata olursa tarama yine de birinci sorguyla yürür.
    supabase
      .from("dues")
      .select("player_id, due_month, status, payment_date, created_at")
      .or("due_month.is.null,due_month.eq.")
      .gte("created_at", baslangicTR),
    supabase
      .from("club_settings")
      .select("value")
      .eq("key", "monthly_fee")
      .maybeSingle(),
    supabase
      .from("activity_logs")
      .select("details")
      .eq("action", LOG_EYLEM)
      .like("details", `%${tarih}`),
  ]);

  if (oyuncuHata) {
    const sqlstate = oyuncuHata.code || "bilinmeyen";
    console.error("cron/aidat: sporcular okunamadı", {
      sqlstate,
      mesaj: oyuncuHata.message?.slice(0, 200),
    });
    return NextResponse.json(
      { ok: false, error: `Sporcular okunamadı (veritabanı hatası ${sqlstate}).` },
      { status: 502 }
    );
  }
  if (aidatHata) {
    const sqlstate = aidatHata.code || "bilinmeyen";
    console.error("cron/aidat: aidat kayıtları okunamadı", {
      sqlstate,
      mesaj: aidatHata.message?.slice(0, 200),
    });
    if (sqlstate === "42P01") {
      return NextResponse.json(
        { ok: false, error: "dues tablosu bulunamadı." },
        { status: 503 }
      );
    }
    return NextResponse.json(
      { ok: false, error: `Aidat kayıtları okunamadı (veritabanı hatası ${sqlstate}).` },
      { status: 502 }
    );
  }
  if (duesEskiSonuc.error) {
    console.warn("cron/aidat: due_month boş eski satırlar okunamadı (atlanıyor)", {
      sqlstate: duesEskiSonuc.error.code || "bilinmeyen",
      mesaj: duesEskiSonuc.error.message?.slice(0, 200),
    });
  }

  // Ödenmiş (sporcu, dönem) kümeleri.
  const odenenler = new Set<string>();
  const kaydiIsle = (r: unknown) => {
    const s = (r || {}) as DueRow;
    const pid = String(s.player_id ?? "");
    if (!pid) return;
    const donem = satirinDonemi(s);
    if (donem && odenmisMi(s.status)) odenenler.add(`${pid}|${donem}`);
  };
  (aidatSatirlari ?? []).forEach(kaydiIsle);
  (duesEskiSonuc.data ?? []).forEach(kaydiIsle);

  // Panelin aidat tutarı (club_settings."monthly_fee", admin/page.tsx ile
  // aynı anahtar). Sayıya çevrilemiyorsa tutar cümlesi hiç eklenmez.
  const tutarHam = Number(String(ayarSatiri?.value ?? "").trim());
  const tutarCumlmesi =
    Number.isFinite(tutarHam) && tutarHam > 0
      ? ` Aylık aidat: ${tutarHam.toLocaleString("tr-TR")} TL.`
      : "";

  // Bugün gönderilmiş izler (tekrar-önleme) — details `aidat:<id>:<dönem>:<tarih>`.
  const bugunGonderilen = new Set(
    (bugunIzler ?? [])
      .map((l) => String((l as { details?: string }).details ?? ""))
      .filter(Boolean)
  );

  type Grup = { title: string; body: string; sporcular: string[]; izler: string[] };
  const gruplar = new Map<string, Grup>();
  let bekleyenToplam = 0;
  let atlananZatenGonderildi = 0;

  const yaklasmaBasladi = gun >= VADE_GUNU;

  for (const p of (oyuncuSatirlari ?? []) as { id?: unknown; full_name?: unknown }[]) {
    const pid = String(p?.id ?? "");
    if (!pid) continue;

    // Bugün henüz bildirilmemiş bekleyen dönemler.
    const gidecekGecikmis: string[] = [];
    const izler: string[] = [];
    for (const d of gecikmisDonemler) {
      if (odenenler.has(`${pid}|${d}`)) continue;
      const iz = `aidat:${pid}:${d}:${tarih}`;
      if (bugunGonderilen.has(iz)) continue;
      gidecekGecikmis.push(d);
      izler.push(iz);
    }
    let gidecekYaklasan: string | null = null;
    if (yaklasmaBasladi && !odenenler.has(`${pid}|${guncelDonem}`)) {
      const iz = `aidat:${pid}:${guncelDonem}:${tarih}`;
      if (!bugunGonderilen.has(iz)) {
        gidecekYaklasan = guncelDonem;
        izler.push(iz);
      }
    }

    if (izler.length === 0) {
      const bekleyenVardi =
        gecikmisDonemler.some((d) => !odenenler.has(`${pid}|${d}`)) ||
        (yaklasmaBasladi && !odenenler.has(`${pid}|${guncelDonem}`));
      if (bekleyenVardi) atlananZatenGonderildi += 1;
      continue;
    }
    bekleyenToplam += 1;

    let title: string;
    let body: string;
    if (gidecekGecikmis.length > 0) {
      title = "⚠️ Aidat Hatırlatması";
      body =
        `Gecikmiş aidatın var: ${gidecekGecikmis.map(aidatDonemEtiketi).join(", ")}. ` +
        "Ödemeni bekliyoruz." +
        (gidecekYaklasan
          ? ` ${aidatDonemEtiketi(gidecekYaklasan)} aidatı için ay sonu yaklaşıyor.`
          : "") +
        tutarCumlmesi;
    } else {
      title = "🗓️ Aidat Hatırlatması";
      body =
        `${aidatDonemEtiketi(gidecekYaklasan!)} aidatı için ay sonu yaklaşıyor. ` +
        "Ödemeni bekliyoruz." +
        tutarCumlmesi;
    }

    // Aynı metni paylaşan sporcular tek Expo partisinden gider.
    const anahtar = `${title} ${body}`;
    const mevcut = gruplar.get(anahtar);
    if (mevcut) {
      mevcut.sporcular.push(pid);
      mevcut.izler.push(...izler);
    } else {
      gruplar.set(anahtar, { title, body, sporcular: [pid], izler: [...izler] });
    }
  }

  const results: string[] = [];
  let toplamCihaz = 0;
  let basarisizGrup = 0;
  for (const g of gruplar.values()) {
    const sonuc = await kulupPushGonder({
      supabase,
      ageGroups: [],
      playerIds: g.sporcular,
      title: g.title,
      body: g.body,
    });
    if (sonuc.error) {
      // HATALI gönderim iz BIRAKMAZ: tekrar-önleme anahtarı yazılmadığı için
      // bir sonraki koşu aynı aidadı yeniden dener.
      basarisizGrup += 1;
      results.push(`${g.sporcular.length} sporcuya gönderilemedi: ${sonuc.error}`);
      console.error("cron/aidat: push gönderimi başarısız", {
        kod: "push_hatasi",
        mesaj: sonuc.error.slice(0, 200),
      });
      continue;
    }
    toplamCihaz += sonuc.sentCount;
    const { error: logHata } = await supabase
      .from("activity_logs")
      .insert(
        g.izler.map((details) => ({
          action: LOG_EYLEM,
          details,
          actor: LOG_AKTOR,
        }))
      );
    if (logHata) {
      // Mesaj gitti ama iz yazılamadı → yarın bir kez daha tekrarlanabilir.
      // Katlanılabilir hata; gönderim geri alınmaz (auto-notify ile aynı).
      console.error("cron/aidat: tekrar-önleme izi yazılamadı", {
        sqlstate: logHata.code || "bilinmeyen",
        mesaj: logHata.message?.slice(0, 200),
      });
    }
    results.push(
      `${g.sporcular.length} sporcunun ${sonuc.sentCount} cihazına gönderildi (${g.title}).` +
        (sonuc.uyari ? ` Uyarı: ${sonuc.uyari}` : "")
    );
  }

  if (results.length === 0) {
    results.push(
      atlananZatenGonderildi > 0
        ? `Gönderim yok — ${atlananZatenGonderildi} sporcu bugün zaten bilgilendirilmişti.`
        : "Gönderim yok — gecikmiş aidat yok" +
          (yaklasmaBasladi
            ? "."
            : `, dönem başı hatırlatması ayın ${VADE_GUNU}'inden itibaren başlar.`)
    );
  }

  return NextResponse.json({
    ok: true,
    tarihTR: tarih,
    donem: guncelDonem,
    hedefSporcu: bekleyenToplam,
    mesajGrubu: gruplar.size,
    cihaz: toplamCihaz,
    basarisizGrup,
    results,
  });
}
