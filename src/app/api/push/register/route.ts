import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { sporcuyuDogrula } from "@/lib/player-session";
import { personeliDogrula } from "@/lib/staff-session";
import { istemciIp, metinTemizle, sinirla, sinirYaniti } from "@/lib/rate-limit";
import { BELIRTILMEMIS_YAS_GRUBU, hedefeKapali, yasGrubuNormaliz } from "@/lib/yas-grubu";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * PUSH TOKEN KAYDI (FAZ 2B — SIRA 2).
 *
 * NEDEN: mobil uçlar yazmayı doğrudan PostgREST'e yapıyordu:
 *   src/lib/push.ts  registerPlayerPushToken  player_push_tokens upsert
 *   src/lib/push.ts  registerStaffPushToken   admin_push_tokens  upsert
 *   src/lib.push.ts  unregisterPushToken      her iki tablodan delete
 * Yayındaki (publishable) anahtar kamuya açık olduğu için istenen `player_id`
 * ile kayıt açıp başka bir yaş grubunun duyurularını kendi cihaza çekmek, ya da
 * token'ı bilinen bir cihazın kaydını silmek mümkündü. Kimlik artık GÖVDEDEN
 * DEĞİL oturumdan alınır.
 *
 * CANLI ŞEMASI (docs/sema_dokumu_faz2b.sql ile doğrulandı) ve buna bağlı iki
 * düzeltme — ikisi de "bildirim gelmiyor" şikâyetinin doğrudan sebebiydi:
 *   1) admin_push_tokens kolonları: id, expo_push_token, updated_at.
 *      `owner_name` DİYE BİR KOLON YOK. Eski mobil kod ve ilk sürüm bu kolonu
 *      yazmaya çalıştığı için personel kaydı HER seferinde 42703 yiyordu.
 *   2) player_push_tokens.age_group FAZ 2A'dan beri NOT NULL. Boş yaş grubunda
 *      null yazmak 23502 ile kaydı düşürüyordu; artık bekçi değeri yazılıyor.
 *
 * Ek olarak: aynı cihaza ait diğer sporcuların satırları kayıt sırasında
 * temizlenir (hesap değişiminde eski sporcunun grubunun duyuruları gelmeye
 * devam ediyordu) ve salt okunur `durum` işlemi eklendi — uygulama içinden
 * "bildirimim neden gelmiyor" sorusunun cevabı.
 */

const TOKEN = /^Expo(nent)?PushToken\[[A-Za-z0-9._+/-]{6,128}\]$/;

function reddet(durum: number, error: string, kod?: string) {
  return NextResponse.json({ ok: false, error, ...(kod ? { kod } : {}) }, { status: durum });
}

/** Push token'ı PII sayılır: logda ve cevapta yalnız maskelenmiş hali görünür. */
function maskela(token: string) {
  return `${token.slice(0, 18)}…(${token.length})`;
}

function sqlstateHata(error: unknown) {
  const e = (error || {}) as { code?: string; message?: string; details?: string };
  return {
    kod: e.code || "bilinmeyen",
    mesaj: (e.message || "").slice(0, 200),
    detay: (e.details || "").slice(0, 160),
  };
}

export async function POST(req: Request) {
  const govde = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const islem = metinTemizle(govde?.islem, 16).toLowerCase();
  const token = String(govde?.expoPushToken ?? "").trim();

  const kayitIstegi = ["kayit", "kaydet", "register", "upsert"].includes(islem);
  const silmeIstegi = ["sil", "kayit-sil", "unregister", "delete"].includes(islem);
  const durumIstegi = ["durum", "durum-sorgula", "status"].includes(islem);

  if (!kayitIstegi && !silmeIstegi && !durumIstegi) {
    return reddet(400, "'islem' zorunlu: kayit | sil | durum.");
  }
  if (!durumIstegi && !TOKEN.test(token)) {
    return reddet(400, "Geçerli bir Expo push anahtarı gönderin.", "bad_token");
  }

  // Kimlik doğrulamasından ÖNCE IP sınırı: anonim spam bedava olmasın.
  const ipLimit = sinirla(`push-ip:${istemciIp(req)}`, 30, 10 * 60 * 1000);
  if (!ipLimit.izinli) {
    return sinirYaniti(ipLimit, "Bildirim kaydı için çok fazla deneme. Biraz bekleyin.");
  }

  const oyuncu = await sporcuyuDogrula(req);
  const personel = await personeliDogrula(req);

  if (!oyuncu.ok && !personel.ok) {
    return reddet(
      401,
      "Bildirim kaydı için sporcu veya kulüp personeli olarak giriş yapmalısınız.",
      "session_missing"
    );
  }

  const hesap = oyuncu.ok
    ? `sporcu:${oyuncu.playerId}`
    : personel.ok
    ? `personel:${personel.kim}`
    : "anonim";
  const hesapLimit = sinirla(`push-hesap:${istemciIp(req)}:${hesap}`, 20, 10 * 60 * 1000);
  if (!hesapLimit.izinli) {
    return sinirYaniti(hesapLimit, "Bu hesapla çok fazla bildirim kaydı denemesi yapıldı.");
  }

  let supabase: ReturnType<typeof createServerSupabaseClient>;
  try {
    supabase = createServerSupabaseClient();
  } catch (e) {
    console.error("push/register: sunucu istemcisi kurulamadı", e instanceof Error ? e.message : e);
    return reddet(503, "Sunucu yapılandırması eksik.", "config");
  }

  // =====================================================================
  // SİLME — hangi oturum varsa yalnız o tablodan ve yalnız kendi kaydı.
  // =====================================================================
  if (silmeIstegi) {
    const silinen: string[] = [];
    try {
      if (oyuncu.ok) {
        const { error } = await supabase
          .from("player_push_tokens")
          .delete()
          .eq("expo_push_token", token)
          .eq("player_id", oyuncu.playerId);
        if (error) {
          const h = sqlstateHata(error);
          console.error("push/register: sporcu kaydi silinemedi", { ...h, token: maskela(token) });
          return reddet(502, `Bildirim kaydı silinemedi (veritabanı hatası ${h.kod}).`, `write_failed:${h.kod}`);
        }
        silinen.push("player_push_tokens");
      }
      if (personel.ok) {
        const { error } = await supabase
          .from("admin_push_tokens")
          .delete()
          .eq("expo_push_token", token);
        if (error) {
          const h = sqlstateHata(error);
          console.error("push/register: personel kaydi silinemedi", { ...h, token: maskela(token) });
          return reddet(502, `Bildirim kaydı silinemedi (veritabanı hatası ${h.kod}).`, `write_failed:${h.kod}`);
        }
        silinen.push("admin_push_tokens");
      }
    } catch (e) {
      console.error("push/register: silme beklenmedik hata", e instanceof Error ? e.message : e);
      return reddet(502, "Bildirim kaydı silinemedi.", "unexpected");
    }
    return NextResponse.json({ ok: true, islem: "sil", tablolar: silinen, token: maskela(token) });
  }

  // =====================================================================
  // DURUM (salt okunur) — "bildirimim neden gelmiyor" sorusunun cevabı.
  // =====================================================================
  if (durumIstegi) {
    const sonuc: Record<string, unknown> = { ok: true, islem: "durum" };

    if (oyuncu.ok) {
      const { data: satir, error } = await supabase
        .from("player_push_tokens")
        .select("age_group")
        .eq("expo_push_token", token)
        .eq("player_id", oyuncu.playerId)
        .maybeSingle();

      if (error) {
        const h = sqlstateHata(error);
        console.error("push/register: durum okunamadi", { ...h, token: maskela(token) });
        return reddet(502, `Bildirim durumu okunamadı (veritabanı hatası ${h.kod}).`, `read_failed:${h.kod}`);
      }

      const grubu = (satir as { age_group?: string } | null)?.age_group || null;
      let hedefSayisi: number | null = null;
      if (grubu && !hedefeKapali(grubu)) {
        const { count } = await supabase
          .from("player_push_tokens")
          .select("expo_push_token", { count: "exact", head: true })
          .eq("age_group", grubu);
        hedefSayisi = count ?? 0;
      }

      const kapaliMi = grubu ? hedefeKapali(grubu) : true;

      sonuc.sporcu = {
        kayitli: Boolean(satir),
        yasGrubu: grubu,
        hedefliDuyuruyaKapali: kapaliMi,
        ayniGrupCihaz: hedefSayisi,
        aciklama: !satir
          ? "Bu cihaz senin adına kayıtlı değil. Uygulama içinde bir kez çıkış-giriş yap."
          : kapaliMi
            ? `Yaş grubun veritabanında tanımlı değil (${grubu}); yalnız kulüp geneli duyuruları alırsın. Yönetim profili güncellemeli.`
            : `Kayıtlısın. "${grubu}" grubuna gönderilen duyurular sana ulaşır.`,
      };
    }

    if (personel.ok) {
      const { data: satir, error } = await supabase
        .from("admin_push_tokens")
        .select("expo_push_token")
        .eq("expo_push_token", token)
        .maybeSingle();
      if (error) {
        const h = sqlstateHata(error);
        console.error("push/register: personel durum okunamadi", { ...h, token: maskela(token) });
        return reddet(502, `Bildirim durumu okunamadı (veritabanı hatası ${h.kod}).`, `read_failed:${h.kod}`);
      }
      sonuc.personel = {
        kayitli: Boolean(satir),
        aciklama: satir
          ? "Personel bildirimi için kayıtlısın."
          : "Personel kaydı yok. Antrenör/yönetici olarak tekrar giriş yap.",
      };
    }

    sonuc.token = maskela(token);
    return NextResponse.json(sonuc);
  }

  // =====================================================================
  // KAYIT
  // =====================================================================
  const tablolar: string[] = [];
  const uyarilar: string[] = [];

  try {
    if (oyuncu.ok) {
      // Yas grubu GÖVDEDEN ALINMAZ (sporcu kendini başka gruba yazabilirdi);
      // tek kaynak players satırı. Boşsa NOT NULL kısıtını kırmamak için
      // bekçi değeri yazılır ve kullanıcıya açıkça söylenir.
      const { data: sporcu, error: sporcuHata } = await supabase
        .from("players")
        .select("id, age_group")
        .eq("id", oyuncu.playerId)
        .maybeSingle();

      if (sporcuHata) {
        const h = sqlstateHata(sporcuHata);
        console.error("push/register: sporcu okunamadi", { ...h });
        return reddet(502, `Sporcu kaydı okunamadı (veritabanı hatası ${h.kod}).`, `read_failed:${h.kod}`);
      }
      if (!sporcu) {
        return reddet(403, "Sporcu kaydınız bulunamadı; bildirim kaydı açılamadı.", "player_missing");
      }

      const hamGrup = (sporcu as { age_group?: string | null }).age_group;
      const grup = yasGrubuNormaliz(hamGrup);
      if (grup === BELIRTILMEMIS_YAS_GRUBU) {
        uyarilar.push(
          hamGrup
            ? `Yaş grubun "${hamGrup}" kayıtlı ama kulüp listesiyle eşleşmiyor; hedefli duyuruları alamazsın.`
            : "Profilinde yaş grubu boş; yalnız kulüp geneli duyuruları alırsın."
        );
      }

      // Aynı cihazda daha önce başka bir sporcu adına açılmış kayıtlar düşürülür:
      // hesap değişiminde eski sporcunun grubunun duyuruları gelmeye devam
      // ediyordu (tek benzersizlik expo_push_token olduğu için satır güncellenir,
      // ama farklı token satırları kalabiliyordu).
      const { error: temizlik } = await supabase
        .from("player_push_tokens")
        .delete()
        .eq("expo_push_token", token)
        .neq("player_id", oyuncu.playerId);
      if (temizlik) {
        const h = sqlstateHata(temizlik);
        // temizlik başarısız olsa bile kayıt akışı devam eder; sesiz geçmiyoruz
        console.error("push/register: eski kayitlar temizlenemedi", { ...h, token: maskela(token) });
        uyarilar.push("Cihazdaki eski sporcu kayıtları temizlenemedi.");
      }

      const { error } = await supabase
        .from("player_push_tokens")
        .upsert(
          { expo_push_token: token, player_id: oyuncu.playerId, age_group: grup },
          { onConflict: "expo_push_token" }
        );

      if (error) {
        const h = sqlstateHata(error);
        console.error("push/register: sporcu kaydi yazilamadi", { ...h, token: maskela(token) });
        return reddet(502, `Bildirim kaydedilemedi (veritabanı hatası ${h.kod}).`, `write_failed:${h.kod}`);
      }
      tablolar.push("player_push_tokens");
      uyarilar.unshift(`Yaş grubu kaydı: ${grup}.`);
    }

    if (personel.ok) {
      // admin_push_tokens'ta owner_name KOLONU YOK (şema dökümüyle doğrulandı):
      // eskiden bu kolonu yazmak her personel kaydını 42703 ile düşürüyordu.
      const { error } = await supabase
        .from("admin_push_tokens")
        .upsert(
          { expo_push_token: token, updated_at: new Date().toISOString() },
          { onConflict: "expo_push_token" }
        );

      if (error) {
        const h = sqlstateHata(error);
        console.error("push/register: personel kaydi yazilamadi", { ...h, token: maskela(token) });
        return reddet(502, `Bildirim kaydedilemedi (veritabanı hatası ${h.kod}).`, `write_failed:${h.kod}`);
      }
      tablolar.push("admin_push_tokens");
    }
  } catch (e) {
    console.error("push/register: beklenmedik hata", e instanceof Error ? e.message : e);
    return reddet(502, "Bildirim kaydı tamamlanamadı.", "unexpected");
  }

  return NextResponse.json({
    ok: true,
    islem: "kayit",
    tablolar,
    uyarilar,
    token: maskela(token),
  });
}
