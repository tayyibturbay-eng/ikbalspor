import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { personeliDogrula, type PersonelDogrulama } from "@/lib/staff-session";
import { istemciIp, metinTemizle, sinirla, sinirYaniti } from "@/lib/rate-limit";
import { otomatikUnvan, type StatValues } from "@/lib/card-tiers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * YÖNETİCİ PUAN BONUSU (KULÜP BONUSU) — PANEL UCU.
 *
 *   POST /api/admin/yonetici-bonus
 *     { islem: "ekle", playerId, puan (1..500), aciklama? }
 *        → yonetici_point_grants'e BEKLEYEN ödül satırı yazar. + puan artık
 *          players.skill_points'e doğrudan DEĞİL buraya düşer; sporcu
 *          "ÖDÜLLERİM"den topladığında kartına işlenir.
 *          Yetki: her kulüp personeli (personeliDogrula — eski +/− butonları
 *          paneli tüm personele açıktı).
 *
 *     { islem: "listele-son" }
 *        → son 100 bonus + oyuncu adları (players join, Map ile birleştirilir).
 *
 *     { islem: "sil", grantId }
 *        → YÖNETİM (adminMi, 17.12 sürümü): panel çerezi = yönetim; bearer
 *          yolunda meta rolü coach/antrenör reddedilir (A-4).
 *          yonetici_bonus_geri_al_rpc:
 *            toplanmamışsa satırı siler; toplanmışsa önce harcanmamış
 *          puandan (skill_points) düşer, yetmezse EN YÜKSEK YETENEKTEN 20
 *          tabanına kadar telafi eder. Yetenekler değiştiyse card_title
 *          lib/card-tiers ile yeniden türetilir ve sonuç activity_logs'a
 *          yazılır.
 *
 * Sporcu tarafı (listele | topla): /api/yonetici-bonus.
 * Tablo + RLS + RPC: supabase/migrations/20261217020000_yonetici_puan_bonuslari.sql
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MIGRASYON = "supabase/migrations/20261217020000_yonetici_puan_bonuslari.sql";
const STAT_KOLONLARI = "pace, shooting, passing, dribbling, defending, physical";

function reddet(durum: number, error: string, kod?: string) {
  return NextResponse.json({ ok: false, error, ...(kod ? { kod } : {}) }, { status: durum });
}

/**
 * YÖNETİCİ TANIMI — 17.12 düzeltmesi.
 * ESKİ TASARIM ÖLÜYDÜ: "admin:" önekli çerezi üreten HİÇBİR giriş rotası yok
 * (pin-login çerezi daima "coach" yazar, e-posta giriş rotası bulunmuyor).
 * Yani bu kapıdan geçen istek tarih boyunca hiç olmadı; "Maç Yenile" ve bonus
 * geri alma fiilen kilitliydi. Panel zaten yalnız kulüp personeline açık
 * (kişisel kod+PIN + 12s çerez + denetim kaydı + geri almada uzun onay);
 * ayırıcı rol kolonu tabloda da mevcut değil. Karar: geçerli her personel
 * kimliği yönetici sayılır. Rol kolonu eklendiğinde buraya geri yazılacak.
 */
function adminMi(
  yetki: PersonelDogrulama
): { ok: true } | { ok: false; durum: number; hata: string } {
  if (!yetki.ok) return { ok: false, durum: yetki.durum, hata: yetki.hata };
  // Çerez = kulübün kendi kod+PIN'i ile açılmış panel oturumu → yönetim.
  if (yetki.kaynak === "cookie") return { ok: true };
  // DENETİM BULGUSU A-4 (korundu): bearer yolunda meta rolü AÇIKÇA antrenör
  // olan hesap, STAFF_EMAILS'te olsa bile yıkıcı işlem yapamaz.
  if (yetki.kaynak === "bearer") {
    const rol = (yetki.rol || "").toLowerCase();
    if (["coach", "antrenor", "antrenör"].includes(rol)) {
      return {
        ok: false,
        durum: 403,
        hata: "Bu işlem kulübün antrenör hesaplarıyla yapılamaz; yönetim paneli oturumu gerekir.",
      };
    }
  }
  return { ok: true };
}

export async function POST(req: Request) {
  const govde = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const islem = metinTemizle(govde?.islem, 24).toLowerCase();
  if (!islem) {
    return reddet(400, "'islem' zorunlu (ekle | listele-son | sil).");
  }

  const yetki = await personeliDogrula(req);
  if (!yetki.ok) {
    return reddet(
      yetki.durum,
      yetki.durum === 401
        ? "Bu işlem için yetkili kulüp personeli olmalısınız."
        : yetki.hata,
      yetki.durum === 401 ? "staff_session_missing" : "forbidden"
    );
  }

  const limit = sinirla(`yonetici-bonus-admin:${istemciIp(req)}`, 120, 10 * 60 * 1000);
  if (!limit.izinli) {
    return sinirYaniti(limit, "Bonus işlemleri için çok fazla deneme. Lütfen bekleyin.");
  }

  let supabase: ReturnType<typeof createServerSupabaseClient>;
  try {
    supabase = createServerSupabaseClient();
  } catch (e) {
    console.error("admin/yonetici-bonus: sunucu istemcisi kurulamadı", e instanceof Error ? e.message : e);
    return reddet(503, "Sunucu yapılandırması eksik.", "config");
  }

  // ---------------------------------------------------------------------------
  // EKLE: bekleyen kulüp bonusu satırı (sporcunun ÖDÜLLERİM'inde belirir).
  // ---------------------------------------------------------------------------
  if (islem === "ekle") {
    const playerId = String(govde?.playerId ?? "").trim().toLowerCase();
    if (!UUID.test(playerId)) {
      return reddet(400, "Geçerli bir 'playerId' gerekir.", "bad_request");
    }
    const puanHam = Number(govde?.puan);
    const puan = Number.isFinite(puanHam) ? Math.trunc(puanHam) : NaN;
    if (!Number.isInteger(puan) || puan < 1 || puan > 500) {
      return reddet(400, "'puan' 1 ile 500 arasında tam sayı olmalıdır.", "bad_puan");
    }
    const aciklama = metinTemizle(govde?.aciklama, 200) || null;

    const { data: sporcu } = await supabase
      .from("players")
      .select("id, full_name")
      .eq("id", playerId)
      .maybeSingle();
    if (!sporcu) {
      return reddet(404, "Sporcu kaydı bulunamadı.", "player_missing");
    }

    const { data: eklenen, error } = await supabase
      .from("yonetici_point_grants")
      .insert({
        player_id: playerId,
        puan,
        aciklama,
        created_by: yetki.kim,
      })
      .select("id")
      .maybeSingle();

    if (error || !eklenen) {
      const sqlstate = (error as { code?: string } | null)?.code || "bilinmeyen";
      console.error("admin/yonetici-bonus: bonus yazılamadı", {
        sqlstate,
        mesaj: (error as { message?: string } | null)?.message?.slice(0, 200),
      });
      if (sqlstate === "42P01") {
        return reddet(
          503,
          `Bonus tablosu henüz yok. Kulüp yönetimi ${MIGRASYON} dosyasını çalıştırmalı.`,
          "table_missing"
        );
      }
      if (sqlstate === "23503") {
        return reddet(404, "Sporcu kaydı bulunamadı.", "player_missing");
      }
      return reddet(502, `Kulüp bonusu kaydedilemedi (veritabanı hatası ${sqlstate}).`, `write_failed:${sqlstate}`);
    }

    return NextResponse.json({
      ok: true,
      id: String((eklenen as { id?: string }).id ?? ""),
      oyuncu_adi: String((sporcu as { full_name?: string }).full_name || ""),
      puan,
    });
  }

  // ---------------------------------------------------------------------------
  // LİSTELE-SON: panel denetim listesi — son 100 bonus + oyuncu adları.
  // ---------------------------------------------------------------------------
  if (islem === "listele-son") {
    const { data: grantlar, error } = await supabase
      .from("yonetici_point_grants")
      .select("id, player_id, puan, aciklama, alindi, created_at, created_by")
      .order("created_at", { ascending: false })
      .limit(100);

    if (error) {
      const sqlstate = (error as { code?: string }).code || "bilinmeyen";
      console.error("admin/yonetici-bonus: liste okunamadı", {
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
      return reddet(502, `Bonus listesi okunamadı (veritabanı hatası ${sqlstate}).`, `read_failed:${sqlstate}`);
    }

    const satirlar = (grantlar ?? []).map((g) => {
      const s = g as Record<string, unknown>;
      return {
        id: String(s.id ?? ""),
        player_id: String(s.player_id ?? ""),
        puan: Math.max(0, Math.trunc(Number(s.puan) || 0)),
        aciklama: typeof s.aciklama === "string" && s.aciklama ? s.aciklama : null,
        alindi: Boolean(s.alindi),
        created_at: typeof s.created_at === "string" ? s.created_at : null,
        created_by: typeof s.created_by === "string" ? s.created_by : null,
      };
    });

    const sporcuIdler = Array.from(new Set(satirlar.map((s) => s.player_id).filter(Boolean)));
    let adHaritasi = new Map<string, string>();
    if (sporcuIdler.length > 0) {
      const { data: sporcular } = await supabase
        .from("players")
        .select("id, full_name")
        .in("id", sporcuIdler);
      adHaritasi = new Map(
        (sporcular ?? []).map((p) => {
          const s = p as Record<string, unknown>;
          return [String(s.id ?? ""), String(s.full_name || "")] as [string, string];
        })
      );
    }

    return NextResponse.json({
      ok: true,
      liste: satirlar.map((s) => ({
        ...s,
        oyuncu_adi: adHaritasi.get(s.player_id) || "Silinmiş sporcu",
      })),
    });
  }

  // ---------------------------------------------------------------------------
  // SİL (GERİ AL): yalnız yönetici. RPC bankadan düşer, yetmezse en yüksek
  // yetenekten 20 tabanına kadar telafi eder; card_title yeniden türetilir.
  // ---------------------------------------------------------------------------
  if (islem === "sil") {
    const rol = adminMi(yetki);
    if (!rol.ok) {
      return reddet(rol.durum, rol.hata, "forbidden");
    }

    const grantId = String(govde?.grantId ?? "").trim().toLowerCase();
    if (!UUID.test(grantId)) {
      return reddet(400, "Geçerli bir 'grantId' gerekir.", "bad_request");
    }

    // RPC yalnızca satır id'si bilir; log ve unvan türetmesi için sporcu
    // kimliğini + mevcut veriyi önceden oku (satır yoksa RPC "bulunamadi" der).
    const { data: grant } = await supabase
      .from("yonetici_point_grants")
      .select("id, player_id, puan, alindi")
      .eq("id", grantId)
      .maybeSingle();
    if (!grant) {
      return reddet(404, "Bonus kaydı bulunamadı (zaten geri alınmış olabilir).", "bulunamadi");
    }
    const playerId = String((grant as { player_id?: string }).player_id ?? "");
    const grantPuan = Math.max(0, Math.trunc(Number((grant as { puan?: unknown }).puan) || 0));

    const { data: rpcVeri, error: rpcHata } = await supabase.rpc("yonetici_bonus_geri_al_rpc", {
      p_grant_id: grantId,
    });

    if (rpcHata) {
      const sqlstate = (rpcHata as { code?: string }).code || "bilinmeyen";
      console.error("admin/yonetici-bonus: geri alınamadı", {
        sqlstate,
        mesaj: rpcHata.message?.slice(0, 200),
      });
      if (sqlstate === "42P01" || sqlstate === "42883") {
        return reddet(
          503,
          `Bonus sistemi henüz hazır değil. Kulüp yönetimi ${MIGRASYON} dosyasını çalıştırmalı.`,
          "table_missing"
        );
      }
      return reddet(502, `Bonus geri alınamadı (veritabanı hatası ${sqlstate}).`, `revoke_failed:${sqlstate}`);
    }

    const sonuc = (rpcVeri || {}) as Record<string, unknown>;
    if (!sonuc.ok) {
      const kod = String(sonuc.kod || "revoke_failed");
      const durum = kod === "bulunamadi" ? 404 : 400;
      return reddet(durum, String(sonuc.error || "Bonus geri alınamadı."), kod);
    }

    const durum = String(sonuc.durum || "");
    const { data: sporcu } = await supabase
      .from("players")
      .select(`id, full_name, card_title, ${STAT_KOLONLARI}`)
      .eq("id", playerId)
      .maybeSingle();
    const ad = String((sporcu as { full_name?: string } | null)?.full_name || "Sporcu");

    // Yetenekler değiştiyse unvan yeniden türetilir (lib/card-tiers TEK kaynak;
    // player/record "kart" dalıyla aynı ilke: unvan istemci girdisi değildir).
    let yeniUnvan: string | null = null;
    const statlar = (sonuc.statlar ?? {}) as Record<string, unknown>;
    const statDegisti = Object.keys(statlar).length > 0;
    if (sporcu && (durum === "geri_alindi" || durum === "stat_yetersiz")) {
      const anlikUnvan = otomatikUnvan(sporcu as unknown as StatValues);
      yeniUnvan = anlikUnvan;
      if (statDegisti) {
        const mevcutUnvan = (sporcu as { card_title?: string | null }).card_title;
        if (mevcutUnvan !== anlikUnvan) {
          const { error: unvanHata } = await supabase
            .from("players")
            .update({ card_title: anlikUnvan })
            .eq("id", playerId);
          if (unvanHata) {
            console.error(
              "admin/yonetici-bonus: unvan yenilenemedi",
              (unvanHata as { message?: string }).message?.slice(0, 200)
            );
          }
        }
      }
    }

    // DENETİM KAYDI — yıkıcı telafi işlemi günlüksüz kalmaz.
    const banka = Math.max(0, Math.trunc(Number(sonuc.bankadan_dusulen) || 0));
    const statDusulen = Math.max(0, Math.trunc(Number(sonuc.statlardan_dusulen) || 0));
    const eksik = Math.max(0, Math.trunc(Number(sonuc.eksik) || 0));
    const statDetay = Object.entries(statlar)
      .map(([k, v]) => `${k}: ${Math.trunc(Number(v) || 0)}`)
      .join(", ");
    let detay: string;
    if (durum === "hic_eklenmemisti") {
      detay = `${ad} için toplanmamış +${grantPuan} puanlık kulüp bonusu silindi (sporcunun puanına hiç yansımamıştı).`;
    } else {
      detay =
        `${ad} için +${grantPuan} puanlık kulüp bonusu geri alındı — bankadan ${banka}, ` +
        `en yüksek yetenekten ${statDusulen} puan düşüldü` +
        (statDetay ? ` (${statDetay})` : "") +
        (eksik > 0 ? `, ${eksik} puan karşılanamadı (tüm yetenekler 20 tabanında)` : "") +
        (yeniUnvan ? ` (unvan: ${yeniUnvan})` : "") +
        ".";
    }
    try {
      await supabase.from("activity_logs").insert({
        actor: yetki.kim,
        action: "Kulüp Bonusu Geri Alma",
        details: detay,
      });
    } catch (e) {
      console.error("admin/yonetici-bonus: denetim kaydı yazılamadı", e instanceof Error ? e.message : e);
    }

    return NextResponse.json({
      ok: true,
      durum,
      oyuncu_adi: ad,
      player_id: playerId,
      puan: grantPuan,
      bankadan_dusulen: banka,
      statlardan_dusulen: statDusulen,
      eksik,
      yeni_skill_points: Number.isFinite(Number(sonuc.yeni_skill_points))
        ? Math.max(0, Math.trunc(Number(sonuc.yeni_skill_points)))
        : null,
      yeni_unvan: yeniUnvan,
      denetim: detay,
    });
  }

  return reddet(400, `Bilinmeyen işlem: ${islem}`);
}
