import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { personeliDogrula } from "@/lib/staff-session";
import { istemciIp, sinirla, sinirYaniti, metinTemizle } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * K2 OKUMA GÖÇÜ (§c-2) — GET /api/admin/prayer-sessions
 * Kaynak: docs/K2-OKUMA-GOÇU.md bölüm (c): "prayer_sessions + prayer_attendance
 * satırları + aktif bayrağı". 20261220180000_k2_select_daraltma.sql bu iki
 * tabloda istemci SELECT'ini kapattığında QR yoklama ekranları YALNIZ bu uçtan
 * beslenecek. YAZMA DEĞİLDİR: oturum aç/kapat/düzen/sil halen
 * POST /api/admin/record, toplu temizlik halen POST /api/admin/prayer-history.
 *
 * TÜKETİCİLER ve TÜKETTİKLERİ KOLONLAR (20.12 kod dökümü):
 *  - web QrAttendanceTab (admin/page.tsx refreshQr :553-573 ve loadAll
 *    :609-612): prayer_sessions id, title, qr_token (QR görseli), session_date,
 *    is_active, created_at; prayer_attendance id, session_id, player_id,
 *    checked_in_at — canlı liste "aktif oturumun katılımları"nı gösteriyor.
 *  - web AttendanceReport.tsx (:114-122, :134-142): TÜM oturumlar (id, title,
 *    session_date, is_active) + TÜM katılımlar (id, session_id, player_id) —
 *    geçmiş kartları, katılım isimleri ve %80 sıralaması; silme akışı satır
 *    id'lerini buradan alır.
 *  - mobil StaffQrScreen/clubDataService.ts:214-225 ve StaffHome aktif-oturum
 *    sayacı (:615-618): aynı kolonlar; sayaç `veriler.filter(is_active)` ile
 *    uçtan hesaplanır. StaffQr'nin 3 sn'lik sessiz yenilemesi
 *    (StaffQrScreen.tsx:278-280) bu ucu periyodik çağırır.
 *
 * Yetki: personeliDogrula (HER personel — bugün panel/mobil QR sekmeleri her
 * personel rolüne açık; PII yok ama "kim hangi oturumda" hassası).
 *
 * Parametreler:
 *  - ?gun=YYYY-AA-GG      → yalnız o tarihin oturumları (session_date eq)
 *  - ?session_id=<uuid>   → katılımlar yalnız bu oturumla sınırlı (mobil QR
 *    periyodik yenilemesinin hafif hali; oturum listesi yine tam döner ki
 *    "aktif oturum hangisi" kararı istemcide bozulmasın)
 *  - ?detay=yok           → katılımlar HİÇ çekilmez (StaffHome sayacı gibi
 *    yalnız oturum listesi isteyenler için). Varsayılan: katılımlar gelir.
 *
 * Yanıt: { ok, veriler: oturumlar, katilimlar?: [...], toplamOturum,
 * toplamKatilim? }. Oturumlar created_at desc (panel kabuğunun sırası;
 * "en yeni oturum" = sessions[0] varsayımı QrAttendanceTab.tsx:130'da bununla
 * çalışır). Sınırlar: 500 oturum / 5000 katılım + head-count toplam'lar.
 *
 * Hız sınırı: 600 / 10 dk / IP. Bu uç record'daki 120/10dk'nın ÜSTÜNDE:
 * mobil StaffQrScreen 3 sn'de bir sessiz yenileme yapıyor (docs §c-2 ve
 * §e'de bilinen tasarım) ve 120/10dk kotası o ekranı AÇIKKEN 429'a düşürürdü.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TARIH = /^\d{4}-\d{2}-\d{2}$/;
const MAKS_OTURUM = 500;
const MAKS_KATILIM = 5000;

type SatirHatasi = { code?: string; message?: string } | null;

function reddet(durum: number, error: string, kod?: string) {
  return NextResponse.json({ ok: false, error, ...(kod ? { kod } : {}) }, { status: durum });
}

/**
 * 42703 "kolon yok" dayanıklılığı (requests ucuyla aynı kalıp): suçlu kolon
 * listeden düşürülüp tekrar denenir. Oturum/katılım kolonları ilk şemadan beri
 * var (20.12 dökümü) — bu koruma yarınki şema drift'ine karşı sigortadır.
 */
async function kolonGuvenli(
  yap: (selec: string) => PromiseLike<{ data: unknown; error: SatirHatasi; count: number | null }>,
  kolonlar: string[]
): Promise<{ data: Record<string, unknown>[]; dusurulen: string[]; error: SatirHatasi; toplam: number | null }> {
  let kalan = [...kolonlar];
  const dusurulen: string[] = [];
  for (let deneme = 0; deneme < 8; deneme += 1) {
    const { data, error, count } = await yap(kalan.join(", "));
    if (!error) {
      return { data: (data ?? []) as Record<string, unknown>[], dusurulen, error: null, toplam: count };
    }
    const mesaj = String(error.message || "");
    const eksik =
      String(error.code || "") === "42703"
        ? /column (?:\w+\.)?"?([A-Za-z_][A-Za-z0-9_]*)"? does not exist/i.exec(mesaj)?.[1]
        : undefined;
    if (eksik && kalan.includes(eksik)) {
      kalan = kalan.filter((k) => k !== eksik);
      dusurulen.push(eksik);
      continue;
    }
    return { data: [], dusurulen, error, toplam: null };
  }
  return {
    data: [],
    dusurulen,
    error: { code: "42703", message: "Kolon düşürme döngüsü 8 turu aştı." },
    toplam: null,
  };
}

export async function GET(req: Request) {
  const yetki = await personeliDogrula(req);
  if (!yetki.ok) return reddet(yetki.durum, yetki.hata, "forbidden");

  const limit = sinirla(`oku:yoklama:${istemciIp(req)}`, 600, 10 * 60 * 1000);
  if (!limit.izinli) {
    return sinirYaniti(limit, "Çok fazla yoklama tazeleme denemesi. Lütfen biraz bekleyin.");
  }

  let supabase: ReturnType<typeof createServerSupabaseClient>;
  try {
    supabase = createServerSupabaseClient();
  } catch (e) {
    console.error("admin/prayer-sessions: sunucu istemcisi kurulamadı", e instanceof Error ? e.message : e);
    return reddet(503, "Sunucu yapılandırması eksik.", "config");
  }

  const p = new URL(req.url).searchParams;
  const gun = metinTemizle(p.get("gun"), 10);
  if (gun && !TARIH.test(gun)) {
    return reddet(400, "gun parametresi YYYY-AA-GG biçiminde olmalı.", "bad_param");
  }
  const sessionId = metinTemizle(p.get("session_id"), 40);
  if (sessionId && !UUID.test(sessionId)) {
    return reddet(400, "session_id UUID biçiminde olmalı.", "bad_param");
  }
  const katilimIstenir = metinTemizle(p.get("detay"), 20).toLocaleLowerCase("tr-TR") !== "yok";

  try {
    const oturumlar = await kolonGuvenli(
      (selec) => {
        let q = supabase.from("prayer_sessions").select(selec, { count: "exact" });
        if (gun) q = q.eq("session_date", gun);
        return q.order("created_at", { ascending: false }).limit(MAKS_OTURUM);
      },
      ["id", "title", "qr_token", "session_date", "is_active", "created_at"]
    );
    if (oturumlar.error) {
      console.error("admin/prayer-sessions: oturum okuması reddedildi", {
        kod: oturumlar.error.code || "?",
        mesaj: (oturumlar.error.message || "").slice(0, 300),
      });
      return reddet(502, "Yoklama oturumları okunamadı (veritabanı).", "read_failed");
    }
    if (oturumlar.dusurulen.length) {
      console.warn("admin/prayer-sessions: kolonlar düşürüldü ->", oturumlar.dusurulen.join(", "));
    }

    const yanit: Record<string, unknown> = {
      ok: true,
      veriler: oturumlar.data,
      toplamOturum: oturumlar.toplam ?? oturumlar.data.length,
    };
    if (oturumlar.dusurulen.length) yanit.dusurulenKolonlar = oturumlar.dusurulen;

    if (katilimIstenir) {
      // Katılımlar çekilen oturum kümesiyle sınırlı tutulur (AttendanceReport
      // hepsini, QrAttendanceTab yalnız aktifininkini kullanıyor; ?session_id
      // ile mobil hafif poll yapabiliyor). session_id verilmişse katılım
      // sorgusu SQL'e, oturum kümesine eşitseler de tek turluk ağda gider.
      const katilimlar = await kolonGuvenli(
        (selec) => {
          let q = supabase.from("prayer_attendance").select(selec, { count: "exact" });
          if (sessionId) q = q.eq("session_id", sessionId);
          return q.order("checked_in_at", { ascending: false }).limit(MAKS_KATILIM);
        },
        ["id", "session_id", "player_id", "checked_in_at"]
      );
      if (katilimlar.error) {
        console.error("admin/prayer-sessions: katılım okuması reddedildi", {
          kod: katilimlar.error.code || "?",
          mesaj: (katilimlar.error.message || "").slice(0, 300),
        });
        return reddet(502, "Yoklama kayıtları okunamadı (veritabanı).", "read_failed");
      }
      if (katilimlar.dusurulen.length) {
        console.warn("admin/prayer-sessions: katılım kolonları düşürüldü ->", katilimlar.dusurulen.join(", "));
      }

      let satirlar = katilimlar.data;
      if (!sessionId) {
        // ?gun veya 500'lük oturum tavanı devredeyse katılımları gösterilen
        // oturumlara indir:AttendanceReport'un %80 yüzdesi de dönen oturum
        // sayısıyla tutarlı kalsın.
        const gosterilen = new Set(oturumlar.data.map((s) => String(s.id)));
        satirlar = satirlar.filter((a) => gosterilen.has(String(a.session_id)));
      }
      yanit.katilimlar = satirlar;
      yanit.toplamKatilim = katilimlar.toplam ?? satirlar.length;
      if (katilimlar.dusurulen.length) {
        yanit.dusurulenKolonlar = [
          ...(((yanit.dusurulenKolonlar as string[] | undefined) ?? [])),
          ...katilimlar.dusurulen.map((k) => `prayer_attendance.${k}`),
        ];
      }
    }

    return NextResponse.json(yanit);
  } catch (e) {
    console.error("admin/prayer-sessions: beklenmeyen hata", e instanceof Error ? e.message : e);
    return reddet(500, "Yoklama verisi okunurken sunucu hatası.", "read_failed");
  }
}
