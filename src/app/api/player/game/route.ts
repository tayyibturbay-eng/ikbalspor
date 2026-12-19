import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  oyuncuOturDegeriOlustur,
  oyuncuOturumYenileDogrula,
  oyuncuOturumuAdaylari,
  sporcuyuDogrula,
} from "@/lib/player-session";
import { istemciIp, metinTemizle, sinirla, sinirYaniti } from "@/lib/rate-limit";
import {
  MESAJ_MUKERRER,
  refleksKayitDogrula,
  type RedSonucu,
} from "@/lib/anti-cheat-dogrula";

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
 * islem "kaydet"   {hafta, skor[, turId, sureMs, vurus]} → sporcunun o
 *                   haftasındaki EN İYİ skoru tutulur
 *                   (unique(player_id, game, hafta); yalnız daha büyük skor kazanır).
 * islem "siralama" {hafta}       → o haftanın en iyi 20 skoru + sporcu adları +
 *                   çağıran sporcunun kendi satırı (sira, skor).
 * islem "oturum-yenile" {hafta}  → taze imzalı sporcu oturumu
 *                   {ok, playerSession}. 19.12 KÖK NEDEN: oturum 12 saatlik ve
 *                   yalnız pin-login'de üretiliyordu; ~12 saat sonra HER istek
 *                   401 dönüp sıralama "yüklenemedi" kalıyordu. Bu dal, imzası
 *                   geçerli + süresi en fazla 30 gün önce dolmuş token'a yeni
 *                   oturum verir (kaydırma oturum); sporcu başına 6/saat
 *                   limitli. Yazma yollarındaki katı doğrulama DEĞİŞMEZ.
 *
 * ANTI-CHEAT (kullanıcıdan gelen hiçbir şeye güvenme) — "kaydet" yolunda:
 *   1) Katı alan doğrulaması: src/lib/anti-cheat-dogrula.ts (skor sonlu tam
 *      sayı, 0..25.000; tur süresi/vuruş sayısı gönderildiyse oyun
 *      matematiğiyle özdeşlikleri). Red mesajları Türkçe ve eşik sızdırmaz.
 *   2) Kullanıcı başına saatlik gönderim limiti (sinirla; çevrimdışı kuyruk
 *      boşaltması ~25 gönderime kadar meşru olduğundan tavan 40/saat).
 *   3) Tur kimliği (turId) gönderildiyse mükerrer tur reddi — game_round_claims
 *      tablosu (migration 20261217102300_refleks_anticheat.sql). Tablo yoksa
 *      idempotency fail-open devre dışı kalır; skor akışı asla kırılmaz.
 *   4) Şüpheli her reddi activity_logs'a "Refleks Şüpheli Gönderim" olarak
 *      yazılır (sporcusu başına saatlik log tavanı ile; panel > Denetim
 *      Günlüğü'nde görünür).
 */

const OYUN = "refleks";
const HAFTA_RE = /^\d{4}-W(0[1-9]|[1-4]\d|5[0-3])$/;
/** Sporcu başına saatlik "kaydet" limiti (kuyruk boşaltma payıyla 40). */
const SAATLIK_KAYIT_LIMITI = 40;

function reddet(durum: number, error: string, kod?: string) {
  return NextResponse.json({ ok: false, error, ...(kod ? { kod } : {}) }, { status: durum });
}

/**
 * "oturum-yenile" yanıtı: sporcu başına 6/saat limitli, taze imzalı oturum.
 * OyuncuOturDegeriOlustur UUID doğrular; çağıran ya katı (geçerli süreli) ya
 * da toleranslı (≤30 gün önce dolmuş) doğrulamadan geçmiştir.
 */
function oturumYenileYaniti(playerId: string, playerCode: string): Response {
  const limit = sinirla(`oyun-oturum-yenile:${playerId}`, 6, 60 * 60 * 1000);
  if (!limit.izinli) {
    return sinirYaniti(limit, "Çok sık oturum tazeleme denemesi. Lütfen biraz bekleyin.");
  }
  try {
    return NextResponse.json({
      ok: true,
      playerSession: oyuncuOturDegeriOlustur(playerId, playerCode),
    });
  } catch (e) {
    console.error("player/game: oturum üretilemedi", e instanceof Error ? e.message : e);
    return reddet(500, "Oturum tazeleme başarısız. Sporcu olarak tekrar giriş yapın.", "session_issue");
  }
}

/**
 * Şüpheli gönderimi denetim günlüğüne yazar (activity_logs deseni: actor +
 * action + details, bkz. auto-notify "Sistem (Cron)"). En iyi çaba: log
 * yazılamazsa akışı durdurmaz. Sporcu+kod başına saatlik tavan, reddeden
 * isteklerin log yazma yükünü sınırlar.
 */
async function supheliGonderimLogla(
  supabase: ReturnType<typeof createServerSupabaseClient>,
  sporcuKod: string,
  req: Request,
  red: Pick<RedSonucu, "kod">,
  detay: Record<string, string | number | null | undefined>
) {
  if (!sinirla(`anticheat-log:${sporcuKod || "?"}:${red.kod}`, 12, 60 * 60 * 1000).izinli) return;
  const ozet = Object.entries(detay)
    .filter(([, d]) => d != null && d !== "")
    .map(([k, d]) => `${k}=${String(d).slice(0, 40)}`)
    .join(" ");
  try {
    await supabase.from("activity_logs").insert({
      actor: "Sistem (Refleks)",
      action: "Refleks Şüpheli Gönderim",
      details:
        `Sporcu ${sporcuKod || "?"} · IP ${istemciIp(req)} · ${red.kod} · ${ozet}`.slice(0, 500),
    });
  } catch (e) {
    console.error(
      "player/game: şüpheli gönderim denetim kaydı yazılamadı",
      e instanceof Error ? e.message : e
    );
  }
}

export async function POST(req: Request) {
  const govde = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const islem = metinTemizle(govde?.islem, 24).toLowerCase();
  if (!islem) {
    return reddet(400, "'islem' zorunlu (kaydet | siralama).");
  }

  const yetki = await sporcuyuDogrula(req);
  if (!yetki.ok) {
    // OTURUM-YENILE: katı doğrulama düştü — süresi dolmuş ama imzası geçerli
    // (≤30 gün) token'a burada taze oturum verilir. Tam da 401'in üretildiği
    // yerde yakalanır; mobil kendini onarma akışı bu yanıta bağlandı.
    if (islem === "oturum-yenile" && yetki.durum === 401) {
      const gecici = oyuncuOturumuAdaylari(req)
        .map((aday) => oyuncuOturumYenileDogrula(aday))
        .find((o): o is NonNullable<typeof o> => o !== null);
      if (gecici) {
        return oturumYenileYaniti(gecici.p, gecici.c);
      }
    }
    return reddet(
      yetki.durum,
      yetki.durum === 401
        ? "Oturumunuz doğrulanamadı. Lütfen sporcu olarak tekrar giriş yapın."
        : yetki.hata,
      yetki.durum === 401 ? "player_session_missing" : "forbidden"
    );
  }
  const sporcuId = yetki.playerId;

  // Süresi geçerli token ile de tazeleme istenebilir (mobil ilk 401'den önce
  // de çağırabilir); aynı sporcu-başına-limit ile korunur.
  if (islem === "oturum-yenile") {
    return oturumYenileYaniti(sporcuId, yetki.playerCode);
  }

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
    // (2) Saatlik gönderim limiti — sporcunun kendisine göre (IP kuyruk
    // boşaltmada değişebilir). Meşru üst sınır ≲25/saat (20 kuyruk + 3 canlı
    // tur + yeniden denemeler); 40 rahat pay bırakır.
    const kayitLimit = sinirla(`oyun-kaydet:${sporcuId}`, SAATLIK_KAYIT_LIMITI, 60 * 60 * 1000);
    if (!kayitLimit.izinli) {
      return sinirYaniti(
        kayitLimit,
        "Son bir saatteki skor gönderim sayın sınırına ulaştın. Lütfen biraz sonra tekrar dene."
      );
    }

    // (1) Katı alan doğrulaması — skor/süre/vuruş/tur kimliği (anti-cheat-dogrula.ts).
    const dogrulama = refleksKayitDogrula(govde);
    if (!dogrulama.ok) {
      await supheliGonderimLogla(supabase, yetki.playerCode, req, dogrulama, {
        hafta,
        skor: govde?.skor == null ? undefined : String(govde.skor),
        sure: govde?.sureMs == null ? undefined : String(govde.sureMs),
        vurus: govde?.vurus == null ? undefined : String(govde.vurus),
        tur: govde?.turId == null ? undefined : String(govde.turId),
      });
      return reddet(dogrulama.durum, dogrulama.mesaj, dogrulama.kod);
    }
    const { skor, turId, sureMs, vurus } = dogrulama;

    // (3) Mükerrer tur reddi — turId GÖNDERİLDİYSE. Talep satırı önce yazılır
    // (unique(player_id, game, tur_id)); çakışma = aynı turun ikinci gönderimi.
    // Tablo yoksa (migration henüz uygulanmamış) veya DB hatası olursa
    // FAIL-OPEN: idempotency devre dışı kalır, meşru skor akışı sürer.
    if (turId) {
      const { error: talepHata } = await supabase
        .from("game_round_claims")
        .insert({ player_id: sporcuId, game: OYUN, hafta, tur_id: turId, skor });
      if (talepHata) {
        const talepKod = (talepHata as { code?: string }).code || "";
        if (talepKod === "23505") {
          await supheliGonderimLogla(supabase, yetki.playerCode, req, { kod: "duplicate_round" }, {
            hafta,
            skor,
            tur: turId,
            sure: sureMs,
            vurus,
          });
          return reddet(409, MESAJ_MUKERRER, "duplicate_round");
        }
        if (talepKod === "42P01") {
          console.error(
            "player/game: game_round_claims yok — 20261217102300_refleks_anticheat.sql bekleniyor; idempotency devre dışı"
          );
        } else {
          console.error("player/game: tur talebi yazılamadı (idempotency devre dışı)", {
            talepKod,
            mesaj: talepHata.message?.slice(0, 200),
          });
        }
      }
    }
    // Skor yazımı patlarsa talebi geri al: meşru yeniden deneme "mükerrer"
    // sayılmasın (en iyi çaba — silme başarısız olursa sıradaki deneme 409
    // yer ve kullanıcı skoru zaten kayıtlı sanabilir; veri kaybı olmaz).
    const turTalebiniGeriAl = async () => {
      if (!turId) return;
      try {
        await supabase
          .from("game_round_claims")
          .delete()
          .eq("player_id", sporcuId)
          .eq("game", OYUN)
          .eq("tur_id", turId);
      } catch {
        // yoksay
      }
    };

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
        await turTalebiniGeriAl();
        return reddet(
          503,
          "Refleks Ligi tablosu henüz yok. Kulüp yönetimi supabase/migrations/20261215040000_refleks_ligi.sql dosyasını çalıştırmalı.",
          "table_missing"
        );
      }
      await turTalebiniGeriAl();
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
        await turTalebiniGeriAl();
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
          await turTalebiniGeriAl();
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
      .select("skor, updated_at, players(full_name, photo_url)")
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
      const sporcu = (
        s as {
          players?:
            | { full_name?: string; photo_url?: string | null }
            | { full_name?: string; photo_url?: string | null }[];
        }
      ).players;
      const sporcuSatir = Array.isArray(sporcu) ? sporcu[0] : sporcu;
      const ad = sporcuSatir?.full_name;
      const foto = sporcuSatir?.photo_url;
      return {
        ad: (ad || "Bilinmeyen Sporcu").slice(0, 60),
        // Mobil `foto`'yu okur: http(s) → expo-image, data-URL/id → türetilen
        // avatar; boşsa mobil kendi kadro eşleşmesine düşer.
        foto: typeof foto === "string" && foto ? foto.slice(0, 2048) : undefined,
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
