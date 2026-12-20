import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { sporcuyuDogrula } from "@/lib/player-session";
import { personeliDogrula } from "@/lib/staff-session";
import { istemciIp, metinTemizle, sinirla, sinirYaniti } from "@/lib/rate-limit";
import { KART_MOTTOLARI, otomatikUnvan, type StatValues } from "@/lib/card-tiers";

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
    return reddet(400, "'islem' zorunlu (yoklama | takim-yoklama | tahmin | odul-talep | hos-geldin | kart | profil | pin | kendi-kolonlar | kendi-yoklama | aktif-oturum).");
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
  // -----------------------------------------------------------------
  // HOŞ GELDİN HEDİYESİ: yeni (ve hâlâ almamış tüm) sporcular tek seferliğine
  // 20 yetenek puanı talep eder. Kolon: players.welcome_bonus_claimed
  // (supabase/migrations/20261212000000_hos_geldin_hediyesi.sql).
  // Artış ve işaret tek UPDATE'te yapılır; eşzamanlı ikinci deneme filtre
  // nedeniyle satır güncellemez ve "already_claimed" döner.
  if (islem === "hos-geldin") {
    if (!sporcuKimligi) {
      return reddet(403, "Hoş geldin hediyesi için sporcu oturumu gerekir.", "player_only");
    }

    const { data: guncel, error: okumaHata } = await supabase
      .from("players")
      .select("id, skill_points, welcome_bonus_claimed")
      .eq("id", sporcuKimligi)
      .maybeSingle();

    if (okumaHata) {
      const kod = (okumaHata as { code?: string }).code || "";
      console.error("player/record: hoş geldin okuması başarısız", {
        kod,
        mesaj: okumaHata.message?.slice(0, 200),
      });
      if (kod === "42703") {
        return reddet(
          503,
          "Hoş geldin hediyesi için veritabanı güncellemesi gerekli. Kulüp yönetimi supabase/migrations/20261212000000_hos_geldin_hediyesi.sql dosyasını çalıştırmalı.",
          "column_missing"
        );
      }
      return reddet(502, "Hoş geldin hediyesi okunamadı. Lütfen tekrar deneyin.");
    }
    if (!guncel) {
      return reddet(404, "Sporcu kaydı bulunamadı; yönetimle görüşün.", "player_missing");
    }
    if (guncel.welcome_bonus_claimed) {
      return reddet(409, "Hoş geldin hediyen zaten kartına aktarılmış.", "already_claimed");
    }

    const mevcutPuan = Math.max(0, Math.trunc(Number(guncel.skill_points ?? 0)));
    const { data: guncellenen, error: yazmaHata } = await supabase
      .from("players")
      .update({ skill_points: mevcutPuan + 20, welcome_bonus_claimed: true })
      .eq("id", sporcuKimligi)
      // NULL-güvenli "doğru değil" koşulu: eski şemalarda kolon NULL kalmış
      // olabilir; .eq(false) NULL satırları dışladığı için hediye ALINAMAZ
      // olurdu (kullanıcı "zaten alınmış" hatası görürdü).
      .or("welcome_bonus_claimed.is.false,welcome_bonus_claimed.is.null")
      .select("id, skill_points")
      .maybeSingle();

    if (yazmaHata) {
      console.error("player/record: hoş geldin yazımı başarısız", {
        mesaj: yazmaHata.message?.slice(0, 200),
      });
      return reddet(502, "Hoş geldin hediyesi aktarılamadı. Lütfen tekrar deneyin.");
    }
    if (!guncellenen) {
      return reddet(409, "Hoş geldin hediyen zaten kartına aktarılmış.", "already_claimed");
    }

    return NextResponse.json({
      ok: true,
      awardedPoints: 20,
      skillPoints: Number(guncellenen.skill_points ?? mevcutPuan + 20),
    });
  }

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
      // TÜM statların tabanı 20 (kullanıcı kuralı 2026-12-16; dripling eskiden
      // 40'tı). Web PlayerCardSection ve mobil tabanDeger ile birebir.
      dribbling: { varsayilan: 20 },
      defending: { varsayilan: 20 },
      physical: { varsayilan: 20 },
    };
    // Kart kimliği (puan HARCAMADAN): motto yalnız hazır listeden seçilebilir;
    // unvan ARTIK İSTEMCİDEN ALINMAZ — her yazmada mevcut istatistiklerden
    // otomatik türetilir (lib/card-tiers, web + mobil aynı dosya).
    if (govde?.card_title !== undefined || govde?.card_motto !== undefined) {
      const kimlikGuncelleme: Record<string, string> = {};
      if (govde?.card_motto !== undefined) {
        const aday = metinTemizle(govde.card_motto, 80);
        if (!KART_MOTTOLARI.includes(aday)) {
          return reddet(400, "Motto hazır listeden seçilmelidir.", "bad_motto");
        }
        kimlikGuncelleme.card_motto = aday;
      }
      const { data: unvanKaynagi } = await supabase
        .from("players")
        .select("pace, shooting, passing, dribbling, defending, physical")
        .eq("id", sporcuKimligi)
        .maybeSingle();
      kimlikGuncelleme.card_title = otomatikUnvan(
        (unvanKaynagi ?? {}) as StatValues
      );
      const { data: kimlikG, error: kimlikHata } = await supabase
        .from("players")
        .update(kimlikGuncelleme)
        .eq("id", sporcuKimligi)
        .select("id, card_title, card_motto")
        .maybeSingle();
      if (kimlikHata || !kimlikG) {
        console.error("player/record: kart kimliği yazılamadı", kimlikHata?.message?.slice(0, 200));
        return reddet(502, "Kart unvanı kaydedilemedi.", "write_failed");
      }
      return NextResponse.json({
        ok: true,
        card_title: (kimlikG as { card_title?: string }).card_title ?? null,
        card_motto: (kimlikG as { card_motto?: string }).card_motto ?? null,
      });
    }

    const alan = metinTemizle(govde?.alan, 20).toLowerCase();
    if (!Object.prototype.hasOwnProperty.call(KART_STATLERI, alan)) {
      return reddet(400, "Geçersiz 'alan' (pace | shooting | passing | dribbling | defending | physical).", "bad_field");
    }

    // Unvan türetmesi tüm istatistikleri ister → tek okumada hepsini al.
    const STAT_KOLONLARI = "pace, shooting, passing, dribbling, defending, physical";
    const { data: mevcut, error: okumaHata } = await supabase
      .from("players")
      .select(`id, skill_points, ${STAT_KOLONLARI}`)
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

    const yeniStatlar: StatValues = {
      ...(satir as StatValues),
      [alan]: mevcutDeger + 1,
    };
    const { data: guncel, error } = await supabase
      .from("players")
      .update({
        [alan]: mevcutDeger + 1,
        skill_points: kalanPuan - 1,
        // Unvan her stat değişiminde yeniden türetilir (istemci girdisi değil).
        card_title: otomatikUnvan(yeniStatlar),
      })
      .eq("id", sporcuKimligi)
      .select(`id, skill_points, ${alan}, card_title`)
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
      card_title: typeof g.card_title === "string" ? g.card_title : undefined,
    });
  }

  // -----------------------------------------------------------------
  // Profil: fotoğraf (base64 → Supabase Storage), hazır avatar, unvan/motto.
  // file:// gibi YEREL cihaz yollarının veritabanına yazılmasını engellemek
  // için fotoğraf yalnız sunucu depolamasından geçen herkese açık URL olur.
  if (islem === "profil") {
    if (!sporcuKimligi) {
      return reddet(403, "Profil güncellemek için sporcu oturumu gerekir.", "player_only");
    }
    const guncelleme: Record<string, unknown> = {};

    const avatar = metinTemizle(govde?.avatar, 40);
    if (avatar) guncelleme.avatar_url = avatar;

    // card_title profil dalından YAZILAMAZ (kart dalında otomatik türetilir).
    // card_motto yalnız hazır listeden geliyorsa kabul edilir.
    if (govde?.card_motto !== undefined) {
      const aday = metinTemizle(govde.card_motto, 80);
      if (KART_MOTTOLARI.includes(aday)) guncelleme.card_motto = aday;
    }

    const b64 =
      typeof govde?.avatarBase64 === "string"
        ? govde.avatarBase64.replace(/^data:[^,]+,/, "").trim()
        : "";
    const photoRaw = govde?.photo_url;

    if (b64) {
      // ~3 MB ham görüntü tavanı (base64 ≈ 4/3)
      if (b64.length < 64 || b64.length > 4_500_000) {
        return reddet(400, "Görsel çok büyük veya boş (en fazla ~3 MB).", "bad_image");
      }
      const tampon = Buffer.from(b64, "base64");
      if (tampon.length < 16 || tampon.length > 3_500_000) {
        return reddet(400, "Görsel çözümlenemedi.", "bad_image");
      }
      const dosyaYolu = `player-avatars/${sporcuKimligi}-${Date.now()}.jpg`;
      const { error: yuklemeHata } = await supabase.storage
        .from("jersey-photos")
        .upload(dosyaYolu, tampon, { contentType: "image/jpeg", upsert: true });
      if (yuklemeHata) {
        console.error("player/record: avatar yüklenemedi", yuklemeHata.message?.slice(0, 200));
        return reddet(502, "Fotoğraf depolanamadı. Lütfen tekrar deneyin.", "upload_failed");
      }
      const { data: pub } = supabase.storage
        .from("jersey-photos")
        .getPublicUrl(dosyaYolu);
      guncelleme.photo_url = pub.publicUrl;
    } else if (photoRaw === null) {
      guncelleme.photo_url = null;
    } else if (typeof photoRaw === "string" && /^https?:\/\//i.test(photoRaw.trim())) {
      guncelleme.photo_url = photoRaw.trim().slice(0, 600);
    }
    // photoRaw file://… veya boşsa: ALAN ATLANIR (yerel yol asla yazılmaz).

    if (Object.keys(guncelleme).length === 0) {
      return reddet(400, "Güncellenecek geçerli bir alan bulunamadı.", "no_fields");
    }

    const { data: profilG, error: profilHata } = await supabase
      .from("players")
      .update(guncelleme)
      .eq("id", sporcuKimligi)
      .select("id, photo_url, avatar_url, card_title, card_motto")
      .maybeSingle();
    if (profilHata || !profilG) {
      console.error("player/record: profil yazılamadı", profilHata?.message?.slice(0, 200));
      return reddet(502, "Profil güncellenemedi.", "write_failed");
    }
    const g = (profilG ?? {}) as Record<string, unknown>;
    return NextResponse.json({ ok: true, ...g });
  }

  // -----------------------------------------------------------------
  // PIN değişimi — doğrulama + hashleme veritabanı tarafında (bcrypt):
  // update_player_pin_rpc eski PIN'i doğrular, yeni PIN'i crypt() ile yazar.
  if (islem === "pin") {
    if (!sporcuKimligi) {
      return reddet(403, "PIN değiştirmek için sporcu oturumu gerekir.", "player_only");
    }
    const pinLimit = sinirla(`pin:${sporcuKimligi}`, 5, 10 * 60 * 1000);
    if (!pinLimit.izinli) {
      return sinirYaniti(pinLimit, "PIN denemesi sınırı aşıldı. Lütfen bekleyin.");
    }
    const eski = metinTemizle(govde?.currentPin, 8);
    const yeni = metinTemizle(govde?.newPin, 8);
    if (!/^[0-9]{4,8}$/.test(yeni)) {
      return reddet(400, "Yeni PIN 4-8 haneli rakamlardan oluşmalıdır.", "bad_pin");
    }
    const { data: pinSonuc, error: pinHata } = await supabase.rpc("update_player_pin_rpc", {
      p_player_id: sporcuKimligi,
      p_old_pin: eski,
      p_new_pin: yeni,
    });
    if (pinHata) {
      const kod = (pinHata as { code?: string }).code || "";
      if (kod === "PGRST202" || /update_player_pin_rpc/.test(pinHata.message || "")) {
        return reddet(
          503,
          "PIN güncelleme fonksiyonu veritabanında tanımlı değil — güvenlik faz-1 migration'ı uygulanmalı.",
          "rpc_missing"
        );
      }
      console.error("player/record: pin rpc hatası", kod, pinHata.message?.slice(0, 160));
      return reddet(502, "PIN güncellenemedi.", "rpc_failed");
    }
    const son = (pinSonuc ?? {}) as { ok?: boolean; kod?: string; error?: string };
    if (!son.ok) {
      return reddet(son.kod === "wrong_pin" ? 401 : 400, son.error || "PIN güncellenemedi.", son.kod);
    }
    return NextResponse.json({ ok: true });
  }

  // -----------------------------------------------------------------
  // K2 §c-5 — KENDİ PII KOLONLARI (salt okuma): sporcu sayfaları artık anon
  // view'dan (players_halka) okuyor; view bilinçli olarak PII taşımıyor
  // (20261220180000_k2_gorunum_hazirlik.sql: license_no / parent_phone YOK)
  // ve FAZ 2'de players temel tablosunun anon SELECT'i tamamen kapanacak.
  // Sporcu kendi lisans numarasını profil sekmesinde göstermek zorunda
  // olduğundan okuma burada, service_role istemcisiyle (dosyanın başındaki
  // createServerSupabaseClient() servistir) yapılır. GÜVENLİK: hedef id
  // GÖVDEDEN ALINMAZ — daima sporcuyuDogrula'ın imzalı token'dan çözdüğü
  // sporcuKimligi'dir; istemci başkasının PII'sini isteyemez.
  if (islem === "kendi-kolonlar") {
    if (!sporcuKimligi) {
      return reddet(403, "Kendi bilgileriniz için sporcu oturumu gerekir.", "player_only");
    }
    const kolonLimit = sinirla(`kendi-kolonlar:${sporcuKimligi}`, 30, 10 * 60 * 1000);
    if (!kolonLimit.izinli) {
      return sinirYaniti(kolonLimit, "Çok fazla bilgi isteği. Lütfen biraz bekleyin.");
    }

    const { data: kolonlar, error: kolonHata } = await supabase
      .from("players")
      .select("license_no, parent_phone")
      .eq("id", sporcuKimligi)
      .maybeSingle();

    if (kolonHata) {
      const sqlstate = (kolonHata as { code?: string }).code || "bilinmeyen";
      console.error("player/record: kendi-kolonlar okunamadı", {
        sqlstate,
        mesaj: (kolonHata as { message?: string }).message?.slice(0, 200),
      });
      return reddet(502, "Bilgileriniz okunamadı. Lütfen tekrar deneyin.", `read_failed:${sqlstate}`);
    }
    if (!kolonlar) {
      return reddet(404, "Sporcu kaydı bulunamadı; yönetimle görüşün.", "player_missing");
    }

    const k = kolonlar as { license_no?: string | null; parent_phone?: string | null };
    return NextResponse.json({
      ok: true,
      license_no: typeof k.license_no === "string" ? k.license_no : null,
      parent_phone: typeof k.parent_phone === "string" ? k.parent_phone : null,
    });
  }

  // -----------------------------------------------------------------
  // K2 §c-5 — KENDİ YOKLAMA GEÇMİŞİ (salt okuma): sporcu panelinin QR sekmesi
  // eskiden prayer_sessions + prayer_attendance'ı publishable anahtarla ANON
  // okuyordu ((panel)/sporcu/page.tsx eski :220-229). FAZ 2'de bu iki tablonun
  // anon SELECT'i kapanıyor; satırların kendisi ("kim hangi oturumda") hassas
  // sayıldığı için PII'siz view YOK — okuma burada service_role istemcisiyle
  // yapılır. KİMLİK GÖVDEDEN ALINMAZ: katılım filtresi daima sporcuyuDogrula'ın
  // imzalı token'ından çözülen sporcuKimligi'dir. TEMSİLCİLİK SUNUCUDA
  // DOĞRULANIR: players satırındaki is_representative TRUE ise takım
  // arkadaşlarının katılımları da döner (eski istemci davranışının koruması —
  // saha görevlisi "Gelen: X kişi" sayacı); istemcinin beyanı asla okunmaz.
  // TÜKETİLEN KOLONLAR (page.tsx + PlayerQrTab.tsx dökümü): oturumlar
  // id/title/qr_token(QR görseli)/session_date/is_active/created_at(sıralama);
  // katılımlar id/session_id/player_id/checked_in_at — select("*") DEĞİL.
  // SINIRLAR: eski istemci 50 oturum + filtresiz/sınırsız katılım alıyordu;
  // burada cömert ama SONLU tavanlar: 60 oturum, kendi geçmişi 1000 satır,
  // temsilci 5000 satır. Sıra korunur: oturumlar created_at desc.
  if (islem === "kendi-yoklama") {
    if (!sporcuKimligi) {
      return reddet(403, "Yoklama geçmişiniz için sporcu oturumu gerekir.", "player_only");
    }
    const yoklamaLimit = sinirla(`kendi-yoklama:${sporcuKimligi}`, 60, 10 * 60 * 1000);
    if (!yoklamaLimit.izinli) {
      return sinirYaniti(yoklamaLimit, "Çok fazla yoklama tazeleme isteği. Lütfen biraz bekleyin.");
    }

    // K2: temsilcilik sunucudan sorulur (players service_role okuması §g).
    const { data: temsilSatiri } = await supabase
      .from("players")
      .select("id, is_representative")
      .eq("id", sporcuKimligi)
      .maybeSingle();
    const temsilci = Boolean(
      (temsilSatiri as { is_representative?: boolean | null } | null)?.is_representative
    );

    const { data: oturumVerisi, error: oturumHata } = await supabase
      .from("prayer_sessions")
      .select("id, title, qr_token, session_date, is_active, created_at")
      .order("created_at", { ascending: false })
      .limit(60);
    if (oturumHata) {
      const sqlstate = (oturumHata as { code?: string }).code || "bilinmeyen";
      console.error("player/record: kendi-yoklama oturum okuması başarısız", {
        sqlstate,
        mesaj: (oturumHata as { message?: string }).message?.slice(0, 200),
      });
      return reddet(502, "Yoklama oturumları okunamadı. Lütfen tekrar deneyin.", `read_failed:${sqlstate}`);
    }

    const katilimSorgusu = temsilci
      ? supabase
          .from("prayer_attendance")
          .select("id, session_id, player_id, checked_in_at")
          .limit(5000)
      : supabase
          .from("prayer_attendance")
          .select("id, session_id, player_id, checked_in_at")
          .eq("player_id", sporcuKimligi)
          .limit(1000);
    const { data: katilimVerisi, error: katilimHata } = await katilimSorgusu;
    if (katilimHata) {
      const sqlstate = (katilimHata as { code?: string }).code || "bilinmeyen";
      console.error("player/record: kendi-yoklama katılım okuması başarısız", {
        sqlstate,
        mesaj: (katilimHata as { message?: string }).message?.slice(0, 200),
      });
      return reddet(502, "Yoklama kayıtları okunamadı. Lütfen tekrar deneyin.", `read_failed:${sqlstate}`);
    }

    return NextResponse.json({
      ok: true,
      sessions: oturumVerisi ?? [],
      attendances: katilimVerisi ?? [],
      temsilci,
    });
  }

  // -----------------------------------------------------------------
  // K2 §c-5 — QR TOKEN → AKTİF OTURUM (salt okuma): PlayerQrTab'ın yoklama
  // taraması eskiden prayer_sessions'ı anon okuyordu (PlayerQrTab.tsx
  // :124-129 `.eq(qr_token).eq(is_active,true)`). Aynı sorgu, aynı anlam:
  // YALNIZ aktif oturum bulunur; bulunamazsa 404 (istemci "aktif değil veya
  // bulunamadı" mesajını korur). qr_token'ın SEMANTİĞİ DEĞİŞMEZ — mobil QR
  // check-in'i aynı token'ı tüketir; burada yalnız okunur, üretilmez/silinmez.
  // Çağrı sıklığı eski hâlle birebir: her tarama/manuel onayda BİR istek.
  if (islem === "aktif-oturum") {
    if (!sporcuKimligi) {
      return reddet(403, "QR sorgusu için sporcu oturumu gerekir.", "player_only");
    }
    const aktifLimit = sinirla(`aktif-oturum:${sporcuKimligi}`, 30, 10 * 60 * 1000);
    if (!aktifLimit.izinli) {
      return sinirYaniti(aktifLimit, "Çok fazla QR sorgusu. Lütfen biraz bekleyin.");
    }
    const qrToken = metinTemizle(govde?.qrToken, 64); // "IKB-QR-…" formatı; 64 cömert tavan
    if (!qrToken) return reddet(400, "Geçerli bir 'qrToken' gönderin.");

    const { data: aktifOturum, error: aktifHata } = await supabase
      .from("prayer_sessions")
      .select("id, title, qr_token, session_date, is_active")
      .eq("qr_token", qrToken)
      .eq("is_active", true)
      .maybeSingle();
    if (aktifHata) {
      const sqlstate = (aktifHata as { code?: string }).code || "bilinmeyen";
      console.error("player/record: aktif-oturum okuması başarısız", {
        sqlstate,
        mesaj: (aktifHata as { message?: string }).message?.slice(0, 200),
      });
      return reddet(502, "QR sorgulanamadı. Lütfen tekrar deneyin.", `read_failed:${sqlstate}`);
    }
    if (!aktifOturum) {
      return reddet(404, "Bu QR oturumu aktif değil veya bulunamadı.", "session_not_found");
    }
    return NextResponse.json({ ok: true, session: aktifOturum });
  }

  return reddet(400, `Bilinmeyen işlem: ${islem}`);
}
