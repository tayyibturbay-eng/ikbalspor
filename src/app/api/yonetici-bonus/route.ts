import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { sporcuyuDogrula } from "@/lib/player-session";
import { istemciIp, metinTemizle, sinirla, sinirYaniti } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * YÖNETİCİ PUAN BONUSU (KULÜP BONUSU) — SPORCU UCU.
 *
 *   POST /api/yonetici-bonus  { islem: "listele" | "topla" }
 *        → Kimlik x-player-session başlığından (mobil) veya ikbal_player
 *          çerezinden (web sporcu paneli) — gövdedeki player_id OKUNMAZ
 *          (player-session.ts ilkesi; mobil ekip AYNI sözleşmeyle çalışır).
 *          listele → sporcunun bonusları (created_at desc, son 30) +
 *                    bekleyenPuan/bekleyenAdet (ÖDÜLLERİM ekranı sayacı),
 *          topla  → yonetici_bonus_topla_rpc: bekleyen satırlar alınmış
 *                   sayılır ve puanlar players.skill_points'e eklenir.
 *
 * Yönetim tarafı (ekle/listele-son/sil): /api/admin/yonetici-bonus.
 * Tablo + RLS + RPC: supabase/migrations/20261217020000_yonetici_puan_bonuslari.sql
 * (refleks-odul gibi: istemciler tabloya doğrudan erişmez, her şey service role.)
 */

function reddet(durum: number, error: string, kod?: string) {
  return NextResponse.json({ ok: false, error, ...(kod ? { kod } : {}) }, { status: durum });
}

const MIGRASYON = "supabase/migrations/20261217020000_yonetici_puan_bonuslari.sql";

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

  const limit = sinirla(`yonetici-bonus:${istemciIp(req)}:${sporcuId}`, 60, 10 * 60 * 1000);
  if (!limit.izinli) {
    return sinirYaniti(limit, "Çok fazla bonus isteği. Lütfen biraz bekleyin.");
  }

  let supabase: ReturnType<typeof createServerSupabaseClient>;
  try {
    supabase = createServerSupabaseClient();
  } catch (e) {
    console.error("yonetici-bonus: sunucu istemcisi kurulamadı", e instanceof Error ? e.message : e);
    return reddet(503, "Sunucu yapılandırması eksik.", "config");
  }

  // -------------------------------------------------------------------------
  // LİSTELE: sporcunun kulüp bonusları (yeniden eskiye) + bekleyen toplamı.
  // -------------------------------------------------------------------------
  if (islem === "listele") {
    const { data, error } = await supabase
      .from("yonetici_point_grants")
      .select("id, puan, aciklama, alindi, alindigi_tarih, created_at")
      .eq("player_id", sporcuId)
      .order("created_at", { ascending: false })
      .limit(30);

    if (error) {
      const sqlstate = (error as { code?: string }).code || "bilinmeyen";
      console.error("yonetici-bonus: bonuslar okunamadı", {
        sqlstate,
        mesaj: error.message?.slice(0, 200),
      });
      if (sqlstate === "42P01") {
        return reddet(
          503,
          `Bonus tablosu henüz yok. Kulüp yönetimi ${MIGRASYON} dosyasını çalıştırmalı.`,
          "table_missing"
        );
      }
      return reddet(502, `Bonuslar okunamadı (veritabanı hatası ${sqlstate}).`, `read_failed:${sqlstate}`);
    }

    const liste = (data ?? []).map((r) => {
      const s = r as Record<string, unknown>;
      return {
        id: String(s.id ?? ""),
        puan: Math.max(0, Math.trunc(Number(s.puan) || 0)),
        aciklama: typeof s.aciklama === "string" && s.aciklama ? s.aciklama : null,
        alindi: Boolean(s.alindi),
        alindigi_tarih: typeof s.alindigi_tarih === "string" ? s.alindigi_tarih : null,
        created_at: typeof s.created_at === "string" ? s.created_at : null,
      };
    });
    const bekleyenPuan = liste
      .filter((r) => !r.alindi)
      .reduce((top, r) => top + r.puan, 0);

    return NextResponse.json({
      ok: true,
      liste,
      bekleyenPuan,
      bekleyenAdet: liste.filter((r) => !r.alindi).length,
    });
  }

  // -------------------------------------------------------------------------
  // TOPRA: bekleyen tüm kulüp bonusları tek işlemde kartına (skill_points)
  // işlenir — refleks haftalık ödülünün ÖDÜLLERİM akışıyla aynı sözleşme.
  // -------------------------------------------------------------------------
  if (islem === "topla") {
    const { data, error } = await supabase.rpc("yonetici_bonus_topla_rpc", {
      p_player_id: sporcuId,
    });

    if (error) {
      const sqlstate = (error as { code?: string }).code || "bilinmeyen";
      console.error("yonetici-bonus: toplanamadı", {
        sqlstate,
        mesaj: error.message?.slice(0, 200),
      });
      if (sqlstate === "42P01" || sqlstate === "42883") {
        return reddet(
          503,
          `Kulüp bonusu sistemi henüz hazır değil. Kulüp yönetimi ${MIGRASYON} dosyasını çalıştırmalı.`,
          "table_missing"
        );
      }
      return reddet(502, "Bonuslar toplanamadı. Lütfen tekrar deneyin.", `claim_failed:${sqlstate}`);
    }

    const sonuc = (data || {}) as Record<string, unknown>;
    if (!sonuc.ok) {
      return reddet(400, String(sonuc.error || "Bonuslar toplanamadı."), String(sonuc.kod || "claim_failed"));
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
