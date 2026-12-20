import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { personeliDogrula } from "@/lib/staff-session";
import { istemciIp, metinTemizle, sinirla, sinirYaniti } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/admin/match-score — { matchId, homeGoals, awayGoals, matchTitle, scorerName }
 *
 * K1 (19.12 güvenlik denetimi): cihaz finalize_match_score_rpc'yi anon
 * anahtarla DOĞRUDAN çağırıyordu; RPC EXECUTE yetkisi service_role'e
 * çekildiğinde bu uç tek yol olur (desen: /api/admin/player-pin).
 * Sunucu tarafı service_role ile RPC'yi çağırır; match_results yazımı ve
 * tahmin puanlaması RPC'nin kendi transaction'ındadır — burada ikinci bir
 * yazma YAPILMAZ (RPC başlıkla eşleştirir; match_id argümanı yoktur, bkz.
 * mobil git geçmişi a00e94a clubDataService.ts:480-488).
 *
 * ÜRÜN KARARI (17.12, staff-session.ts §yoneticiMi notunda da yazılı):
 * skor girişi TÜM personele açıktır — KOÇ ÇEREZİ YETERLİDİR, yoneticiMi
 * KAPISINDAN GEÇMEZ. Anon/bozuk oturum diğer admin uçlarıyla aynı 401'i alır.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KONTROL_KAR = new RegExp("[\\u0000-\\u001F\\u007F]", "g");
const SKOR_MAKS = 30;
const BASLIK_MAKS = 150;

function reddet(durum: number, error: string, kod?: string) {
  return NextResponse.json(
    { ok: false, error, ...(kod ? { kod } : {}) },
    { status: durum }
  );
}

/** Sayı ya da rakam metni → 0..30 tam sayı; değilse null (çağıran 400 basar). */
function skorOku(deger: unknown): number | null {
  let n: number;
  if (typeof deger === "number") n = deger;
  else if (typeof deger === "string" && /^[0-9]{1,2}$/.test(deger.trim())) {
    n = parseInt(deger.trim(), 10);
  } else return null;
  if (!Number.isInteger(n) || n < 0 || n > SKOR_MAKS) return null;
  return n;
}

export async function POST(req: Request) {
  const yetki = await personeliDogrula(req);
  if (!yetki.ok) {
    return reddet(
      yetki.durum,
      yetki.durum === 401
        ? "Oturumunuz düşmüş — lütfen yeniden giriş yapın."
        : yetki.hata,
      yetki.durum === 401 ? "staff_session_missing" : "forbidden"
    );
  }

  // Skor girişi personelin günlük işi ama puan zincirini yazıyor: personel
  // başına saat 6 + IP başına saat 60 tavan (sinirla: kayan pencere, hafıza-içi).
  const limitS = sinirla(`match-score:${yetki.kim}`, 6, 60 * 60 * 1000);
  if (!limitS.izinli) {
    return sinirYaniti(limitS, "Skor girişi için çok fazla deneme. Lütfen bekleyin.");
  }
  const limitIp = sinirla(`match-score-ip:${istemciIp(req)}`, 60, 60 * 60 * 1000);
  if (!limitIp.izinli) {
    return sinirYaniti(limitIp, "Skor girişi için çok fazla deneme. Lütfen bekleyin.");
  }

  const govde = (await req.json().catch(() => null)) as {
    matchId?: unknown;
    homeGoals?: unknown;
    awayGoals?: unknown;
    matchTitle?: unknown;
    scorerName?: unknown;
  } | null;
  if (!govde || typeof govde !== "object") {
    return reddet(400, "Geçerli bir JSON gövde gerekir.", "bad_request");
  }

  const matchId = String(govde.matchId ?? "").trim().toLowerCase();
  if (!UUID.test(matchId)) {
    return reddet(400, "Geçerli bir 'matchId' (uuid) gerekir.", "bad_request");
  }
  const homeGoals = skorOku(govde.homeGoals);
  const awayGoals = skorOku(govde.awayGoals);
  if (homeGoals === null || awayGoals === null) {
    return reddet(
      400,
      `Goller 0-${SKOR_MAKS} aralığında tam sayı olmalı.`,
      "bad_score"
    );
  }

  // Başlık RPC'de tr_lower(btrim(...)) ile eşleşir: iç boşluklara dokunulmaz,
  // yalnız kontrol karakterleri atılır ve kırpılır (metinTemizle çift boşluğu
  // tekilleştirip eşleşmeyi kırabilirdi).
  const matchTitle = String(govde.matchTitle ?? "")
    .replace(KONTROL_KAR, " ")
    .trim();
  if (!matchTitle || matchTitle.length > BASLIK_MAKS) {
    return reddet(400, "Boş olmayan bir 'matchTitle' gerekir.", "bad_request");
  }
  // Golcü listesi virgülle ayrılmış serbest metin; 0-0 maçta boş gelebilir.
  const scorerName = metinTemizle(govde.scorerName ?? "", 400);

  let supabase: ReturnType<typeof createServerSupabaseClient>;
  try {
    supabase = createServerSupabaseClient();
  } catch (e) {
    console.error(
      "admin/match-score: sunucu istemcisi kurulamadı",
      e instanceof Error ? e.message : e
    );
    return reddet(503, "Sunucu yapılandırması eksik.", "config");
  }

  // Argüman adları/sırası canlı RPC sözleşmesinden (mobil cihazın yıllardır
  // yaptığı çağrı): p_match_title, p_actual_home, p_actual_away,
  // p_actual_scorer_name. match_id parametresi YOKTUR — RPC satırı başlıkla
  // bulur/yazar. Dönüş jsonb: { ok, error?, processed_predictions? }.
  const { data: rpcVeri, error: rpcHata } = await supabase.rpc(
    "finalize_match_score_rpc",
    {
      p_match_title: matchTitle,
      p_actual_home: homeGoals,
      p_actual_away: awayGoals,
      p_actual_scorer_name: scorerName,
    }
  );

  const sonuc = (rpcVeri ?? {}) as {
    ok?: boolean;
    error?: string;
    processed_predictions?: number;
  };

  // RPC iş hatasını exception yerine jsonb bayrakla da döndürebilir
  // (eşleşen maç yok, zaten puanlanmış vb.) — kardeş uç player-pin gibi 400.
  if (!rpcHata && sonuc.ok !== true) {
    return reddet(
      400,
      String(sonuc.error || "Skor RPC üzerinden puanlanamadı."),
      "score_rejected"
    );
  }

  if (rpcHata) {
    const kod = (rpcHata as { code?: string }).code || "?";
    console.error("admin/match-score: RPC çağrılamadı", {
      sqlstate: kod,
      mesaj: rpcHata.message?.slice(0, 200),
    });
    if (kod === "42501" || kod === "PGRST202") {
      return reddet(
        502,
        "Skor RPC'si şu an çağrılamıyor (yetki/tanım bekleniyor). Yöneticinizi bilgilendirin.",
        "grant"
      );
    }
    return reddet(
      502,
      `Skor kaydedilemedi (veritabanı hatası ${kod}).`,
      "write_failed"
    );
  }

  try {
    await supabase.from("activity_logs").insert({
      actor: yetki.kim,
      action: "Maç Sonucu Girişi",
      details: `${matchTitle} → ${homeGoals}-${awayGoals}` +
        (scorerName ? ` (golücüler: ${scorerName})` : "") +
        (typeof sonuc.processed_predictions === "number"
          ? ` — ${sonuc.processed_predictions} tahmin puanlandı`
          : "") +
        ` [matchId=${matchId}]`,
    });
  } catch (e) {
    console.error(
      "admin/match-score: denetim kaydı yazılamadı",
      e instanceof Error ? e.message : e
    );
  }

  return NextResponse.json({
    ok: true,
    processed_predictions: sonuc.processed_predictions ?? null,
  });
}
