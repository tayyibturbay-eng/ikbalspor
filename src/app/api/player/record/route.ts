import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { sporcuyuDogrula } from "@/lib/player-session";
import { personeliDogrula } from "@/lib/staff-session";
import { istemciIp, metinTemizle, sinirla, sinirYaniti } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Sporcu veri yazma ucu.
 *
 * Neden: sporcu panelindeki yazmalar doğrudan PostgREST'e, yayındaki anahtarla
 * ve player_id'yi localStorage'dan alarak yapılıyordu:
 *    src/components/sporcu/PlayerQrTab.tsx:165,204        prayer_attendance
 *    src/components/ikbal/MatchPredictionCard.tsx:539     match_predictions
 *    src/services/clubDataService.ts:212,268,283 (mobil)  aynı tablo­lar
 * Yayındaki anahtar kamuya açık olduğu için herhangi biri istediği sporcunun
 * adına yoklama ve tahmin yazabiliyordu. Burada kimlik GÖVDEDEN değil, girişte
 * verilen imzalı token'dan (x-player-session / ikbal_player çerezi) alınır.
 *
 * Ödül talebi de burada işlenir; puanı istemci DEĞİL sunucu hesaplar
 * (claim_prediction_reward_rpc — kural portu:
 *  supabase/migrations/20261201190000_puanlama_sunucu_tarafi.sql).
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function reddet(durum: number, error: string, kod?: string) {
  return NextResponse.json({ ok: false, error, ...(kod ? { kod } : {}) }, { status: durum });
}

export async function POST(req: Request) {
  const govde = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const islem = metinTemizle(govde?.islem, 24).toLowerCase();
  if (!islem) {
    return reddet(400, "'islem' zorunlu (yoklama | takim-yoklama | tahmin | odul-talep | kart).");
  }

  // "takim-yoklama"yı hem antrenör paneli (mobil StaffQrScreen) hem sporcu
  // paneli kullanıyor; bu işlemde personel oturumu da kabul edilir.
  const personel = islem === "takim-yoklama" ? await personeliDogrula(req) : null;
  const yetki = await sporcuyuDogrula(req);

  if (!yetki.ok && !(personel && personel.ok)) {
    return reddet(
      yetki.durum,
      yetki.durum === 401
        ? "Oturumunuz doğrulanamadı. Lütfen sporcu olarak tekrar giriş yapın."
        : yetki.hata,
      yetki.durum === 401 ? "player_session_missing" : "forbidden"
    );
  }

  // Personel oturumuyla gelen isteklerde sporcu kimliği yoktur; hedef zaten
  // gövdeden gelir ve aşağıda ayrıca doğrulanır.
  const sporcuKimligi = yetki.ok ? yetki.playerId : null;
  const hesapAnahtari = sporcuKimligi || `personel:${istemciIp(req)}`;

  const limit = sinirla(`sporcu:${istemciIp(req)}:${hesapAnahtari}`, 60, 10 * 60 * 1000);
  if (!limit.izinli) {
    return sinirYaniti(limit, "Çok fazla işlem denemesi. Lütfen biraz bekleyin.");
  }

  let supabase: ReturnType<typeof createServerSupabaseClient>;
  try {
    supabase = createServerSupabaseClient();
  } catch (e) {
    console.error("player/record: sunucu istemcisi kurulamadı", e instanceof Error ? e.message : e);
    return reddet(503, "Sunucu yapılandırması eksik.", "config");
  }

  // -----------------------------------------------------------------
  if (islem === "yoklama" || islem === "takim-yoklama") {
    const sessionId = String(govde?.sessionId ?? "");
    if (!UUID.test(sessionId)) return reddet(400, "Geçerli bir 'sessionId' gönderin.");

    // Kendi yoklamasında hedef daima token sahibidir; gövdedeki player_id
    // yok sayılır. Takım arkadaşı işaretme bugünkü ürün davranışıdır
    // (sporcu panelinde "arkadaşımı işaretle" var) — bu yüzden izin veriliyor,
    // ama OTURUMUN AKTİF olması zorunlu: böylece geçmiş/ölü bir oturuma
    // toplu yoklama yazılamaz.
    if (islem === "yoklama" && !sporcuKimligi) {
      return reddet(403, "Kendi yoklamanız için sporcu oturumu gerekir.", "player_only");
    }
    const hedef =
      islem === "yoklama"
        ? (sporcuKimligi as string)
        : (() => {
            const t = String(govde?.playerId ?? "");
            return UUID.test(t) ? t : "";
          })();
    if (!hedef) return reddet(400, "Yoklaması yazılacak sporcu geçersiz.");

    const { data: oturum } = await supabase
      .from("prayer_sessions")
      .select("id, is_active, title")
      .eq("id", sessionId)
      .maybeSingle();

    if (!oturum) return reddet(404, "Yoklama oturumu bulunamadı.");
    if ((oturum as { is_active?: boolean | null }).is_active !== true) {
      return reddet(409, "Bu yoklama oturumu artık aktif değil.", "session_closed");
    }

    const { data: mevcut } = await supabase
      .from("prayer_attendance")
      .select("id")
      .eq("session_id", sessionId)
      .eq("player_id", hedef)
      .maybeSingle();
    if (mevcut) {
      return NextResponse.json({
        ok: true,
        kirlandi: false,
        mesaj: "Bu sporcu için yoklama zaten kayıtlı.",
      });
    }

    const { data: satir, error } = await supabase
      .from("prayer_attendance")
      .insert({ session_id: sessionId, player_id: hedef })
      .select("id, session_id, player_id, checked_in_at")
      .single();

    if (error) {
      const sqlstate = (error as { code?: string }).code || "bilinmeyen";
      console.error("player/record: yoklama yazılamadı", {
        sqlstate,
        mesaj: (error as { message?: string }).message?.slice(0, 200),
      });
      return reddet(502, `Yoklama kaydedilemedi (veritabanı hatası ${sqlstate}).`, `write_failed:${sqlstate}`);
    }

    return NextResponse.json({ ok: true, kirlandi: true, attendance: satir });
  }

  // -----------------------------------------------------------------
  if (islem === "tahmin") {
    if (!sporcuKimligi) {
      return reddet(403, "Tahmin göndermek için sporcu oturumu gerekir.", "player_only");
    }
    const matchTitle = metinTemizle(govde?.matchTitle, 120);
    const yasGrubu = metinTemizle(govde?.ageGroup, 40) || "Genel";
    const ilkKoyucu = metinTemizle(govde?.firstScorer, 80) || null;
    const ev = Number(govde?.homeScore);
    const deg = Number(govde?.awayScore);
    const carpan = Number(govde?.scorerMultiplier ?? 1);

    if (matchTitle.length < 3) return reddet(400, "Maç adı geçersiz.");
    if (!Number.isInteger(ev) || !Number.isInteger(deg) || ev < 0 || ev > 30 || deg < 0 || deg > 30) {
      return reddet(400, "Skor tahmini 0-30 arasında tam sayı olmalı.");
    }
    if (!Number.isFinite(carpan) || carpan < 1 || carpan > 5) {
      return reddet(400, "Koyucu çarpanı 1-5 arasında olmalı.");
    }

    // Puanlar burada HESAPLANMAZ ve 0 yazılır: puan, sonucu yönetim
    // açıkladıktan sonra aktarılır (bkz. dosya başındaki kapsam dışı notu).
    const { data: satir, error } = await supabase
      .from("match_predictions")
      .insert({
        player_id: sporcuKimligi as string,
        age_group: yasGrubu,
        match_title: matchTitle,
        home_score: ev,
        away_score: deg,
        first_scorer_name: ilkKoyucu,
        scorer_multiplier: carpan,
        awarded_points: 0,
        reward_claimed: false,
      })
      .select("id, match_title, home_score, away_score, created_at")
      .single();

    if (error) {
      const sqlstate = (error as { code?: string }).code || "bilinmeyen";
      console.error("player/record: tahmin yazılamadı", {
        sqlstate,
        mesaj: (error as { message?: string }).message?.slice(0, 200),
      });
      return reddet(502, `Tahmin kaydedilemedi (veritabanı hatası ${sqlstate}).`, `write_failed:${sqlstate}`);
    }

    return NextResponse.json({ ok: true, prediction: satir });
  }

  // -----------------------------------------------------------------
  // Ödül talebi: puanı SUNUCU hesaplar (claim_prediction_reward_rpc).
  // Eskiden tarayıcı hem puanı hesaplıyor hem de players.skill_points'i
  // "oku + ekle" ile güncelliyordu (MatchPredictionCard.tsx:565-663):
  // istemci puanı seçebiliyor, eşzamanlı iki işlem birbirinin puanını
  // silebiliyordu. Artık satır kilitli + atomik toplama + sahip doğrulaması.
  if (islem === "odul-talep") {
    if (!sporcuKimligi) {
      return reddet(403, "Ödül talebi için sporcu oturumu gerekir.", "player_only");
    }
    const predictionId = String(govde?.predictionId ?? "");
    if (!UUID.test(predictionId)) return reddet(400, "Geçerli bir 'predictionId' gönderin.");

    const { data, error } = await supabase.rpc("claim_prediction_reward_rpc", {
      p_prediction_id: predictionId,
      p_player_id: sporcuKimligi,
    });

    if (error) {
      // Bu blok ilk halinde sebebi YUTUYORDU (generic "Ödül aktarılamadı."),
      // bu yüzden canlıdaki 502'nin gerçek SQLSTATE'ı görünmedi. Artık hem
      // sunucu günlüğüne tam hata yazılıyor hem de ekranda SQLSTATE görünüyor.
      const hata = error as { code?: string; message?: string; details?: string; hint?: string };
      const sqlstate = hata.code || "bilinmeyen";
      console.error("player/record: ödül RPC'si başarısız", {
        sqlstate,
        mesaj: hata.message?.slice(0, 300),
        detay: hata.details?.slice(0, 200),
        ip: istemciIp(req),
        islem: "odul-talep",
      });

      if (sqlstate === "PGRST202") {
        return reddet(
          503,
          "Puanlama servisi tanımlı değil. Kulüp yönetimi supabase/migrations/20261201200000_puanlama_rpc_saglamlastirma.sql dosyasını çalıştırmalı.",
          "rpc_missing"
        );
      }

      // P0001 = fonksiyonun BAŞINA gelen, bizim yazdığımız Türkçe mesaj;
      // diğer SQLSTATE'lar şema bilgisi taşıyabildiği için yalnız kod gösterilir.
      const mesaj =
        sqlstate === "P0001"
          ? hata.message || "Ödül aktarılamadı."
          : `Ödül aktarılamadı (veritabanı hatası ${sqlstate}). Kulüp yönetimi sunucu günlüğünde "ödül RPC" satırını aramalı.`;
      return reddet(502, mesaj, `rpc_failed:${sqlstate}`);
    }

    const sonuc = (data ?? {}) as {
      ok?: boolean;
      kod?: string;
      error?: string;
      awarded_points?: number;
      detail?: unknown;
    };

    if (!sonuc.ok) {
      const durum =
        sonuc.kod === "not_owner" ? 403
        : sonuc.kod === "already_claimed" || sonuc.kod === "not_declared" ? 409
        : 400;
      return reddet(durum, sonuc.error || "Ödül aktarılamadı.", sonuc.kod);
    }

    return NextResponse.json({
      ok: true,
      awardedPoints: Number(sonuc.awarded_points ?? 0),
      detail: sonuc.detail ?? null,
    });
  }

  // -----------------------------------------------------------------
  // Kart yetenek artırımı (+1): web panelindeki "Puan Harca" akışının FAZ 2B'ye
  // taşınmış HALİ. Web tarafı (PlayerCardSection.tsx:461-500) bu yazmayı hâlâ
  // publishable anahtarla, istemciden yaptığı SKORLA doğrudan players'a
  // yazıyordu. Burada üç şey sunucuya geçti:
  //   1) hedef satır daima token sahibidir (gövde player_id taşımaz),
  //   2) artış miktarı sabittir (+1) ve üst sınır 99 — istemci skor seçemez,
  //   3) skill_points düşümü + "puan kalmadı" kontrolü burada yapılır.
  if (islem === "kart") {
    if (!sporcuKimligi) {
      return reddet(403, "Kart güncellemek için sporcu oturumu gerekir.", "player_only");
    }
    const KART_STATLERI: Record<string, { varsayilan: number }> = {
      pace: { varsayilan: 20 },
      shooting: { varsayilan: 20 },
      passing: { varsayilan: 20 },
      dribbling: { varsayilan: 40 }, // web ile aynı taban (PlayerCardSection.tsx:210)
      defending: { varsayilan: 20 },
      physical: { varsayilan: 20 },
    };
    const alan = metinTemizle(govde?.alan, 20).toLowerCase();
    if (!Object.prototype.hasOwnProperty.call(KART_STATLERI, alan)) {
      return reddet(400, "Geçersiz 'alan' (pace | shooting | passing | dribbling | defending | physical).", "bad_field");
    }

    const { data: mevcut, error: okumaHata } = await supabase
      .from("players")
      .select(`id, skill_points, ${alan}`)
      .eq("id", sporcuKimligi)
      .maybeSingle();

    if (okumaHata) {
      const sqlstate = (okumaHata as { code?: string }).code || "bilinmeyen";
      console.error("player/record: kart okunamadı", {
        sqlstate,
        mesaj: (okumaHata as { message?: string }).message?.slice(0, 200),
      });
      return reddet(502, `Kart okunamadı (veritabanı hatası ${sqlstate}).`, `read_failed:${sqlstate}`);
    }
    if (!mevcut) return reddet(404, "Sporcu kaydı bulunamadı.");

    // Dinamik kolon adıyla select yapıldığı için supabase-js'nin tip çözümleyicisi
    // statik tip üretemiyor (ParserError); okuma zaten runtime'da sözlük döner.
    const satir = mevcut as unknown as Record<string, unknown>;
    const kalanPuan = Number.isFinite(Number(satir.skill_points))
      ? Math.max(0, Math.trunc(Number(satir.skill_points)))
      : 0;
    if (kalanPuan <= 0) {
      return reddet(409, "Harcamak için yeterli puanınız bulunmuyor (Kalan Puan: 0).", "no_points");
    }
    const mevcutDeger = Number.isFinite(Number(satir[alan]))
      ? Math.trunc(Number(satir[alan]))
      : KART_STATLERI[alan].varsayilan;
    if (mevcutDeger >= 99) {
      return reddet(409, "Bu özellik zaten en üst seviyede (99).", "stat_maxed");
    }

    const { data: guncel, error } = await supabase
      .from("players")
      .update({ [alan]: mevcutDeger + 1, skill_points: kalanPuan - 1 })
      .eq("id", sporcuKimligi)
      .select(`id, skill_points, ${alan}`)
      .single();

    if (error) {
      const sqlstate = (error as { code?: string }).code || "bilinmeyen";
      console.error("player/record: kart yazılamadı", {
        sqlstate,
        mesaj: (error as { message?: string }).message?.slice(0, 200),
      });
      return reddet(502, `Kart güncellenemedi (veritabanı hatası ${sqlstate}).`, `write_failed:${sqlstate}`);
    }

    const g = (guncel ?? {}) as unknown as Record<string, unknown>;
    return NextResponse.json({
      ok: true,
      alan,
      deger: Number(g[alan] ?? mevcutDeger + 1),
      kalanPuan: Number(g.skill_points ?? kalanPuan - 1),
    });
  }

  return reddet(400, `Bilinmeyen işlem: ${islem}`);
}
