import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { sporcuyuDogrula } from "@/lib/player-session";
import { istemciIp, metinTemizle, sinirla, sinirYaniti } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * REFLEKS LIGI — mobil "Refleks Kaleci" oyununun sunucu ucu.
 * (src/app/api/player/record/route.ts deseni: kimlik gövdeden değil, girişte
 * verilen imzalı sporcu oturumundan — x-player-session — alınır.)
 *
 * Tablo: game_scores (supabase/migrations/20261215040000_refleks_ligi.sql).
 * RLS açık + politika yok → yalnız service role (bu uç) okur/yazar.
 *
 * islem "kaydet"   {hafta, skor} → sporcunun o haftasındaki EN İYİ skoru tutulur
 *                   (unique(player_id, game, hafta); yalnız daha büyük skor kazanır).
 * islem "siralama" {hafta}       → o haftanın en iyi 20 skoru + sporcu adları +
 *                   çağıran sporcunun kendi satırı (sira, skor).
 */

const OYUN = "refleks";
const HAFTA_RE = /^\d{4}-W(0[1-9]|[1-4]\d|5[0-3])$/;
const SKOR_TAVANI = 10_000;

function reddet(durum: number, error: string, kod?: string) {
  return NextResponse.json({ ok: false, error, ...(kod ? { kod } : {}) }, { status: durum });
}

export async function POST(req: Request) {
  const govde = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const islem = metinTemizle(govde?.islem, 24).toLowerCase();
  if (!islem) {
    return reddet(400, "'islem' zorunlu (kaydet | siralama).");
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

  const limit = sinirla(`oyun:${istemciIp(req)}:${sporcuId}`, 60, 10 * 60 * 1000);
  if (!limit.izinli) {
    return sinirYaniti(limit, "Çok fazla oyun isteği. Lütfen biraz bekleyin.");
  }

  let supabase: ReturnType<typeof createServerSupabaseClient>;
  try {
    supabase = createServerSupabaseClient();
  } catch (e) {
    console.error("player/game: sunucu istemcisi kurulamadı", e instanceof Error ? e.message : e);
    return reddet(503, "Sunucu yapılandırması eksik.", "config");
  }

  const hafta = metinTemizle(govde?.hafta, 12);
  if (!HAFTA_RE.test(hafta)) {
    return reddet(400, "'hafta' ISO-8601 biçiminde olmalı (örn. 2026-W51).", "bad_week");
  }

  // ---------------------------------------------------------------------------
  // KAYDET: haftanın en iyisi korunur — select-then-update yeterli (yarış
  // koşusu olsa bile yalnız daha büyük skor kazanır; iki istem aynı anda
  // yazsa son yazan kendi en iyisini yazar, alt skorlar reddedilir).
  // ---------------------------------------------------------------------------
  if (islem === "kaydet") {
    const skor = Number(govde?.skor);
    if (!Number.isInteger(skor) || skor < 0 || skor > SKOR_TAVANI) {
      return reddet(400, `Skor 0-${SKOR_TAVANI} arasında tam sayı olmalı.`, "bad_score");
    }

    const { data: mevcut, error: okumaHata } = await supabase
      .from("game_scores")
      .select("id, skor")
      .eq("player_id", sporcuId)
      .eq("game", OYUN)
      .eq("hafta", hafta)
      .maybeSingle();

    if (okumaHata) {
      const sqlstate = (okumaHata as { code?: string }).code || "bilinmeyen";
      console.error("player/game: skor okunamadı", {
        sqlstate,
        mesaj: okumaHata.message?.slice(0, 200),
      });
      if (sqlstate === "42P01") {
        return reddet(
          503,
          "Refleks Ligi tablosu henüz yok. Kulüp yönetimi supabase/migrations/20261215040000_refleks_ligi.sql dosyasını çalıştırmalı.",
          "table_missing"
        );
      }
      return reddet(502, `Skor okunamadı (veritabanı hatası ${sqlstate}).`, `read_failed:${sqlstate}`);
    }

    const oncekiSkor = mevcut ? Number((mevcut as { skor: number }).skor) : -1;
    if (oncekiSkor >= skor) {
      // Daha iyi (veya eşit) skor zaten duruyor: dokunmadan dön.
      return NextResponse.json({ ok: true, kazancli: false, skor: oncekiSkor });
    }

    if (mevcut) {
      const { error: yazmaHata } = await supabase
        .from("game_scores")
        .update({ skor, updated_at: new Date().toISOString() })
        .eq("id", (mevcut as { id: string }).id)
        // Yarış koşusuna karşı emniyet subabı: yalnız hâlâ daha küçükse yükselt.
        .lt("skor", skor);
      if (yazmaHata) {
        console.error("player/game: skor güncellenemedi", yazmaHata.message?.slice(0, 200));
        return reddet(502, "Skor kaydedilemedi. Lütfen tekrar deneyin.", "write_failed");
      }
    } else {
      const { error: yazmaHata } = await supabase
        .from("game_scores")
        .insert({ player_id: sporcuId, game: OYUN, hafta, skor });
      if (yazmaHata) {
        // unique(player_id, game, hafta) çakışması = eşzamanlı ikinci istek;
        // rakip satır zaten en az bizim skorumuz kadar taşır → sessiz geç.
        const kod = (yazmaHata as { code?: string }).code || "";
        if (kod !== "23505") {
          console.error("player/game: skor yazılamadı", {
            kod,
            mesaj: yazmaHata.message?.slice(0, 200),
          });
          return reddet(502, "Skor kaydedilemedi. Lütfen tekrar deneyin.", "write_failed");
        }
      }
    }

    return NextResponse.json({ ok: true, kazancli: true, skor });
  }

  // ---------------------------------------------------------------------------
  // SIRALAMA: haftanın en iyi 20 skoru + çağıran sporcunun kendi derecesi.
  // ---------------------------------------------------------------------------
  if (islem === "siralama") {
    const { data: satirlar, error } = await supabase
      .from("game_scores")
      .select("skor, updated_at, players(full_name)")
      .eq("game", OYUN)
      .eq("hafta", hafta)
      .order("skor", { ascending: false })
      .limit(20);

    if (error) {
      const sqlstate = (error as { code?: string }).code || "bilinmeyen";
      console.error("player/game: sıralama okunamadı", {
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

    const liste = (satirlar ?? []).map((s, i) => {
      const sporcu = (s as { players?: { full_name?: string } | { full_name?: string }[] })
        .players;
      const ad = Array.isArray(sporcu)
        ? sporcu[0]?.full_name
        : sporcu?.full_name;
      return {
        ad: (ad || "Bilinmeyen Sporcu").slice(0, 60),
        skor: Math.max(0, Math.trunc(Number((s as { skor?: unknown }).skor) || 0)),
        hafta_sirasi: i + 1,
      };
    });

    // Çağıran sporcunun kendi satırı + derecesi (daha büyük skor sayısı + 1).
    const { data: kendiSatir } = await supabase
      .from("game_scores")
      .select("skor")
      .eq("player_id", sporcuId)
      .eq("game", OYUN)
      .eq("hafta", hafta)
      .maybeSingle();

    let kendi: { sira: number; skor: number } | null = null;
    if (kendiSatir) {
      const kendiSkor = Math.max(0, Math.trunc(Number((kendiSatir as { skor?: unknown }).skor) || 0));
      const { count } = await supabase
        .from("game_scores")
        .select("id", { count: "exact", head: true })
        .eq("game", OYUN)
        .eq("hafta", hafta)
        .gt("skor", kendiSkor);
      kendi = { sira: (count ?? 0) + 1, skor: kendiSkor };
    }

    return NextResponse.json({ ok: true, liste, kendi });
  }

  return reddet(400, `Bilinmeyen işlem: ${islem}`);
}
