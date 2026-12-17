import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { kulupPushGonder } from "@/lib/club-push";
import { sporcuyuDogrula } from "@/lib/player-session";
import { istemciIp, metinTemizle, sinirla, sinirYaniti } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * REFLEKS KALECİ — HAFTALIK ÖDÜL ucu (tek uç, iki kimlik).
 *
 *   GET  /api/refleks-odul[?hafta=2026-W50]
 *        → ÜRETİM. Yalnız `Authorization: Bearer ${CRON_SECRET}` (Vercel cron
 *          bunu otomatik ekler; panel butonu da aynı başlıkla elle çalıştırır).
 *          Hedef hafta verilmezse GEÇEN ISO hafta işlenir: game_scores'taki
 *          (oyun: refleks) oyuncu başına en iyi skor → top 5 →
 *          1→7, 2→5, 3→3, 4→1, 5→1 puan → refleks_weekly_rewards upsert
 *          (unique(player_id, hafta) çakışması yok sayılır → idempotent).
 *          vercel.json: Pazartesi 21:00 TR (UTC 18:00) — hafta kapanışının
 *          ertesinde çalışır, ?hafta= ile geçmiş haftalar da üretilebilir.
 *
 *   POST /api/refleks-odul  { islem: "listele" | "topla" }
 *        → SPORCU İŞLEMLERİ. Kimlik x-player-session başlığından (mobil) veya
 *          ikbal_player çerezinden (web sporcu paneli) — gövdedeki player_id
 *          YOKTUR (player-session.ts ilkesi).
 *          listele → sporcunun ödülleri (hafta desc) + bekleyen toplamı,
 *          topla  → refleks_odul_topla_rpc: bekleyen satırlar alınmış sayılır
 *                    ve puanlar players.skill_points'e eklenir.
 *
 * Tablo + RLS + RPC: supabase/migrations/20261216180000_refleks_haftalik_odul.sql
 * (game_scores gibi: istemciler tabloya doğrudan erişmez, her şey service role.)
 */

const OYUN = "refleks";
const HAFTA_RE = /^\d{4}-W(0[1-9]|[1-4]\d|5[0-3])$/;

/** Sıra → ödül puanı: 7 / 5 / 3 / 1 / 1 (4. ve 5. teselli). */
const ODUL_PUANI: Record<number, number> = { 1: 7, 2: 5, 3: 3, 4: 1, 5: 1 };

function reddet(durum: number, error: string, kod?: string) {
  return NextResponse.json({ ok: false, error, ...(kod ? { kod } : {}) }, { status: durum });
}

/* --------------------------- ISO hafta yardımcıları ---------------------- */
/* Mobildeki haftaKeyi (src/lib/refleks-game.ts) ile AYNI kurallar:
   ISO-8601 — yılın 1. haftası Perşembe'yi içeren haftadır. */

function haftaKeyi(d: Date): string {
  const persembe = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const gunNo = (persembe.getUTCDay() + 6) % 7; // Pazartesi = 0
  persembe.setUTCDate(persembe.getUTCDate() - gunNo + 3);
  const yil = persembe.getUTCFullYear();

  const hafta1 = new Date(Date.UTC(yil, 0, 4));
  const h1Gun = (hafta1.getUTCDay() + 6) % 7;
  hafta1.setUTCDate(hafta1.getUTCDate() - h1Gun);

  const hafta =
    Math.floor((persembe.getTime() - hafta1.getTime()) / (7 * 24 * 60 * 60 * 1000)) + 1;
  return `${yil}-W${String(hafta).padStart(2, "0")}`;
}

/** Bugünün (TR takvimi) ISO haftası. Türkiye daima UTC+3 — saat dilimi kütüphanesiz. */
function buGununHaftasiTR(): string {
  const tr = new Date(Date.now() + 3 * 3600 * 1000);
  return haftaKeyi(new Date(Date.UTC(tr.getUTCFullYear(), tr.getUTCMonth(), tr.getUTCDate())));
}

/**
 * Geçen ISO haftanın anahtarı: bugünden 7 gün geriye gidip o günün ISO
 * haftası alınır. Pazartesi gecesi koşan cron, bir önceki (kapanmış) haftayı
 * böylece eksiksiz bulur; Salı koşsa bile sonuç aynı haftadır.
 */
function gecenHaftaninAnahtari(): string {
  const tr = new Date(Date.now() + 3 * 3600 * 1000);
  const geride = new Date(Date.UTC(tr.getUTCFullYear(), tr.getUTCMonth(), tr.getUTCDate() - 7));
  return haftaKeyi(geride);
}

/* --------------------------------- ÜRETİM -------------------------------- */

async function odulUret(hafta: string) {
  let supabase: ReturnType<typeof createServerSupabaseClient>;
  try {
    supabase = createServerSupabaseClient();
  } catch (e) {
    console.error("refleks-odul: sunucu istemcisi kurulamadı", e instanceof Error ? e.message : e);
    return reddet(503, "Sunucu yapılandırması eksik.", "config");
  }

  // Oyuncu başına tek satır zaten "haftanın en iyisi" (game_scores unique);
  // eşit skorlarda önce ulaşan üst sırayı alır (updated_at artan).
  const { data: satirlar, error } = await supabase
    .from("game_scores")
    .select("player_id, skor")
    .eq("game", OYUN)
    .eq("hafta", hafta)
    .order("skor", { ascending: false })
    .order("updated_at", { ascending: true })
    .limit(5);

  if (error) {
    const sqlstate = (error as { code?: string }).code || "bilinmeyen";
    console.error("refleks-odul: sıralama okunamadı", {
      sqlstate,
      mesaj: error.message?.slice(0, 200),
    });
    if (sqlstate === "42P01") {
      return reddet(
        503,
        "Refleks Ligi tablosu henüz yok. Kulüp yönetimi supabase/migrations/20261215040000_refleks_ligi.sql dosyasını çalıştırmalı.",
        "table_missing"
      );
    }
    return reddet(502, `Sıralama okunamadı (veritabanı hatası ${sqlstate}).`, `read_failed:${sqlstate}`);
  }

  const adaylar = (satirlar ?? [])
    .map((s, i) => ({
      player_id: String((s as { player_id?: unknown }).player_id ?? ""),
      sira: i + 1,
      odul_puani: ODUL_PUANI[i + 1] ?? 0,
      hafta,
    }))
    .filter((a) => a.player_id && a.odul_puani > 0);

  if (adaylar.length === 0) {
    return NextResponse.json({ ok: true, hafta, aday: 0, eklendi: 0 });
  }

  // Idempotent üretim: hafta+sporcu zaten varsa yok sayılır (cron yeniden
  // koşsa ya da elle tekrar açılsa çift ödül doğmaz).
  const { error: yazmaHata } = await supabase
    .from("refleks_weekly_rewards")
    .upsert(adaylar, { onConflict: "player_id,hafta", ignoreDuplicates: true });

  if (yazmaHata) {
    const sqlstate = (yazmaHata as { code?: string }).code || "bilinmeyen";
    console.error("refleks-odul: ödüller yazılamadı", {
      sqlstate,
      mesaj: yazmaHata.message?.slice(0, 200),
    });
    if (sqlstate === "42P01") {
      return reddet(
        503,
        "Ödül tablosu henüz yok. Kulüp yönetimi supabase/migrations/20261216180000_refleks_haftalik_odul.sql dosyasını çalıştırmalı.",
        "table_missing"
      );
    }
    return reddet(502, `Ödüller kaydedilemedi (veritabanı hatası ${sqlstate}).`, `write_failed:${sqlstate}`);
  }

  // DUYURU + HEDEFLİ PUSH (kullanıcı kararı 16.12.2026): haftalık şampiyonlar
  // Duyurular panosuna düşer — bu OYUNCU İÇERİĞİDİR ve "yönetim işlemleri
  // panoya düşmesin" kuralını bozmaz (IC_ISARETCILER listesinde değildir).
  // Ödül kazananlara ayrıca hedefli push gider. Pano/push yan kanaldır: hata
  // verirse ödül satırları yine de üretmiştir, geri alınmaz.
  try {
    const hedefIdler = adaylar.map((a) => a.player_id);
    const [{ data: panoKazananlar }, { data: isimSatirlari }] = await Promise.all([
      supabase
        .from("refleks_weekly_rewards")
        .select("player_id, sira, odul_puani")
        .eq("hafta", hafta)
        .in("player_id", hedefIdler)
        .order("sira", { ascending: true }),
      supabase.from("players").select("id, full_name").in("id", hedefIdler),
    ]);
    const isimHarita = new Map(
      (isimSatirlari ?? []).map((p) => [String((p as { id: unknown }).id), String((p as { full_name?: string }).full_name || "")])
    );
    const panoMetni = (panoKazananlar ?? [])
      .slice(0, 5)
      .map((k) => {
        const s = k as { player_id: string; sira: number; odul_puani: number };
        const madalya = s.sira === 1 ? "🥇" : s.sira === 2 ? "🥈" : s.sira === 3 ? "🥉" : "🎖️";
        return `${madalya} ${isimHarita.get(String(s.player_id)) || "Sporcu"} — +${s.odul_puani} puan`;
      })
      .join("\n");

    if (panoMetni) {
      await supabase.from("club_messages").insert({
        title: `🏆 Refleks Hafta Şampiyonları (${hafta})`,
        content: `Geçen haftanın Refleks Kaleci şampiyonları:\n${panoMetni}\n\nÖdülünü toplamayı unutma — puanlar Kartım'daki yetenek puanına işlenir.`,
        sender_name: "Kulüp",
        audience_age_group: null,
      });
      await kulupPushGonder({
        supabase,
        ageGroups: [],
        playerIds: hedefIdler,
        title: "🏆 Refleks ödülün hazır!",
        body: `Refleks'te haftanın ödüllerinden birini kazandın. Uygulamada "Ödülü Topla"ya dokun, puanların kartına işlensin.`,
      });
    }
  } catch (e) {
    console.error("refleks-odul: pano/push kanalı başarısız (ödül satırları güvende)", e instanceof Error ? e.message : e);
  }

  return NextResponse.json({ ok: true, hafta, aday: adaylar.length, eklendi: adaylar.length });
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
    return reddet(401, "Yetkisiz", "forbidden");
  }

  // Manuel çalıştırmada hafta verilebilir ("?hafta=2026-W49"); varsayılan geçen hafta.
  const istenen = new URL(req.url).searchParams.get("hafta") || "";
  if (istenen && !HAFTA_RE.test(istenen)) {
    return reddet(400, "'hafta' ISO-8601 biçiminde olmalı (örn. 2026-W51).", "bad_week");
  }
  const hedef = istenen || gecenHaftaninAnahtari();

  if (!istenen) {
    // Cron'un yanlışlıkla içinde yaşan haftayı ödüllendirmemesi için emniyet:
    // hedef, bugünün ISO haftasıysa (gün kayması vb.) bekle — hafta bitmedi.
    if (hedef === buGununHaftasiTR()) {
      return NextResponse.json(
        { ok: true, skipped: "Hedef hafta henüz kapanmadı; ?hafta= ile zorlanabilir.", hafta: hedef },
        { status: 200 }
      );
    }
  }

  return odulUret(hedef);
}

/* ------------------------------ SPORCU UÇLARI ---------------------------- */

export async function POST(req: Request) {
  const govde = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const islem = metinTemizle(govde?.islem, 24).toLowerCase();
  if (!islem) {
    return reddet(400, "'islem' zorunlu (listele | topla).");
  }

  const yetki = await sporcuyuDogrula(req);
  if (!yetki.ok) {
    return reddet(
      yetki.durum,
      yetki.durum === 401
        ? "Oturumunuz doğrulanamadı. Lütfen sporcu olarak tekrar giriş yapın."
        : yetki.hata,
      yetki.durum === 401 ? "player_session_missing" : "forbidden"
    );
  }
  const sporcuId = yetki.playerId;

  const limit = sinirla(`refleks-odul:${istemciIp(req)}:${sporcuId}`, 60, 10 * 60 * 1000);
  if (!limit.izinli) {
    return sinirYaniti(limit, "Çok fazla ödül isteği. Lütfen biraz bekleyin.");
  }

  let supabase: ReturnType<typeof createServerSupabaseClient>;
  try {
    supabase = createServerSupabaseClient();
  } catch (e) {
    console.error("refleks-odul: sunucu istemcisi kurulamadı", e instanceof Error ? e.message : e);
    return reddet(503, "Sunucu yapılandırması eksik.", "config");
  }

  // -------------------------------------------------------------------------
  // LİSTELE: sporcunun ödülleri (yeniden eskiye) + bekleyen toplamı.
  // -------------------------------------------------------------------------
  if (islem === "listele") {
    const { data, error } = await supabase
      .from("refleks_weekly_rewards")
      .select("id, hafta, sira, odul_puani, alindi, alindigi_tarih")
      .eq("player_id", sporcuId)
      .order("hafta", { ascending: false })
      .limit(30);

    if (error) {
      const sqlstate = (error as { code?: string }).code || "bilinmeyen";
      console.error("refleks-odul: ödüller okunamadı", {
        sqlstate,
        mesaj: error.message?.slice(0, 200),
      });
      if (sqlstate === "42P01") {
        return reddet(
          503,
          "Ödül tablosu henüz yok. Kulüp yönetimi supabase/migrations/20261216180000_refleks_haftalik_odul.sql dosyasını çalıştırmalı.",
          "table_missing"
        );
      }
      return reddet(502, `Ödüller okunamadı (veritabanı hatası ${sqlstate}).`, `read_failed:${sqlstate}`);
    }

    const liste = (data ?? []).map((r) => {
      const s = r as Record<string, unknown>;
      return {
        id: String(s.id ?? ""),
        hafta: String(s.hafta ?? ""),
        sira: Math.max(1, Math.trunc(Number(s.sira) || 0)),
        odul_puani: Math.max(0, Math.trunc(Number(s.odul_puani) || 0)),
        alindi: Boolean(s.alindi),
        alindigi_tarih: typeof s.alindigi_tarih === "string" ? s.alindigi_tarih : null,
      };
    });
    const bekleyenPuan = liste
      .filter((r) => !r.alindi)
      .reduce((top, r) => top + r.odul_puani, 0);

    return NextResponse.json({ ok: true, liste, bekleyenPuan, bekleyenAdet: liste.filter((r) => !r.alindi).length });
  }

  // -------------------------------------------------------------------------
  // TOPRA: bekleyen tüm ödüller tek işlemde kartına (skill_points) işlenir.
  // -------------------------------------------------------------------------
  if (islem === "topla") {
    const { data, error } = await supabase.rpc("refleks_odul_topla_rpc", {
      p_player_id: sporcuId,
    });

    if (error) {
      const sqlstate = (error as { code?: string }).code || "bilinmeyen";
      console.error("refleks-odul: toplanamadı", {
        sqlstate,
        mesaj: error.message?.slice(0, 200),
      });
      if (sqlstate === "42P01" || sqlstate === "42883") {
        return reddet(
          503,
          "Ödül sistemi henüz hazır değil. Kulüp yönetimi supabase/migrations/20261216180000_refleks_haftalik_odul.sql dosyasını çalıştırmalı.",
          "table_missing"
        );
      }
      return reddet(502, "Ödüller toplanamadı. Lütfen tekrar deneyin.", `claim_failed:${sqlstate}`);
    }

    const sonuc = (data || {}) as Record<string, unknown>;
    if (!sonuc.ok) {
      return reddet(400, String(sonuc.error || "Ödüller toplanamadı."), String(sonuc.kod || "claim_failed"));
    }

    return NextResponse.json({
      ok: true,
      adet: Math.max(0, Math.trunc(Number(sonuc.adet) || 0)),
      awardedPoints: Math.max(0, Math.trunc(Number(sonuc.puan) || 0)),
      yeniToplam: Number.isFinite(Number(sonuc.yeni_toplam))
        ? Math.max(0, Math.trunc(Number(sonuc.yeni_toplam)))
        : null,
    });
  }

  return reddet(400, `Bilinmeyen işlem: ${islem}`);
}
