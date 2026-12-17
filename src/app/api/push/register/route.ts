import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { sporcuyuDogrula } from "@/lib/player-session";
import { personeliDogrula } from "@/lib/staff-session";
import { istemciIp, metinTemizle, sinirla, sinirYaniti } from "@/lib/rate-limit";
import {
  BELIRTILMEMIS_YAS_GRUBU,
  hedefeKapali,
  yasGrubuNormaliz,
} from "@/lib/yas-grubu";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TOKEN = /^Expo(nent)?PushToken\[[A-Za-z0-9._+/-]{6,128}\]$/;
const SAL_GRUP = "Çorum Süper Amatör Ligi";

function reddet(durum: number, error: string, kod?: string) {
  return NextResponse.json(
    { ok: false, error, ...(kod ? { kod } : {}) },
    { status: durum }
  );
}

function maskela(token: string) {
  return `${token.slice(0, 18)}…(${token.length})`;
}

function sqlstateHata(error: unknown) {
  const e = (error || {}) as {
    code?: string;
    message?: string;
    details?: string;
  };
  return {
    kod: e.code || "bilinmeyen",
    mesaj: (e.message || "").slice(0, 200),
    detay: (e.details || "").slice(0, 160),
  };
}

/**
 * Kitle ayrımı (sporcu / veli): şemada veli ayrı bir giriş rolü değil
 * (pin-login yalnız player/coach tanır; veli players satırında
 * parent_name/parent_phone niteliğidir). Bu yüzden cihazın hangi taraftan
 * bildirim aldığı YALNIZ istemcinin söylemesiyle bilinir: mobil uygulama
 * veli hesabıyla kaydedilen cihazda gövdeye kitle:"veli" (veya audience)
 * ekler. Alan hiç gönderilmezse YAZILMAZ — DB varsayılanı 'sporcu' eski
 * davranışın aynısıdır. Kolon migration'ı (20261217120000_veli_push_kolu)
 * henüz uygulanmadıysa alan göndermeyen istemciler etkilenmez; 'veli'
 * gönderen olursa yazma 42703 verir ve hata olarak yukarı taşınır.
 */
function normalizeKitle(ham: unknown): "sporcu" | "veli" | null {
  const s = metinTemizle(ham, 16).toLocaleLowerCase("tr-TR");
  if (!s) return null; // alan yok → kolona dokunma (DB varsayılanı 'sporcu')
  return s === "veli" ? "veli" : "sporcu";
}

function normalizeGrupGuvenli(hamGrup?: string | null): string {
  const raw = typeof hamGrup === "string" ? hamGrup.trim() : "";
  if (!raw) return BELIRTILMEMIS_YAS_GRUBU;

  const u = raw.toLocaleUpperCase("tr-TR").replace(/\s+/g, " ").trim();
  if (
    u === "SAL" ||
    u.includes("SÜPER AMATÖR") ||
    u.includes("SUPER AMATOR")
  ) {
    return SAL_GRUP;
  }
  if (
    u.includes("MİNİK") ||
    u.includes("MINIK") ||
    u === "U11" ||
    u === "U-11"
  ) {
    return "Minikler";
  }
  const uMatch = /^U[-\s]?(\d{2})$/.exec(u);
  if (uMatch) {
    return `U${uMatch[1]}`;
  }

  const norm = yasGrubuNormaliz(raw);
  return norm || BELIRTILMEMIS_YAS_GRUBU;
}

export async function POST(req: Request) {
  const govde = (await req.json().catch(() => null)) as Record<
    string,
    unknown
  > | null;
  const islem = metinTemizle(govde?.islem, 16).toLowerCase();
  const token = String(govde?.expoPushToken ?? "").trim();

  const kayitIstegi = ["kayit", "kaydet", "register", "upsert"].includes(islem);
  const silmeIstegi = ["sil", "kayit-sil", "unregister", "delete"].includes(
    islem
  );
  const durumIstegi = ["durum", "durum-sorgula", "status"].includes(islem);

  if (!kayitIstegi && !silmeIstegi && !durumIstegi) {
    return reddet(400, "'islem' zorunlu: kayit | sil | durum.");
  }
  if (!durumIstegi && !TOKEN.test(token)) {
    return reddet(400, "Geçerli bir Expo push anahtarı gönderin.", "bad_token");
  }

  const ipLimit = sinirla(`push-ip:${istemciIp(req)}`, 30, 10 * 60 * 1000);
  if (!ipLimit.izinli) {
    return sinirYaniti(
      ipLimit,
      "Bildirim kaydı için çok fazla deneme. Biraz bekleyin."
    );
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
  const hesapLimit = sinirla(
    `push-hesap:${istemciIp(req)}:${hesap}`,
    20,
    10 * 60 * 1000
  );
  if (!hesapLimit.izinli) {
    return sinirYaniti(
      hesapLimit,
      "Bu hesapla çok fazla bildirim kaydı denemesi yapıldı."
    );
  }

  let supabase: ReturnType<typeof createServerSupabaseClient>;
  try {
    supabase = createServerSupabaseClient();
  } catch (e) {
    console.error(
      "push/register: sunucu istemcisi kurulamadı",
      e instanceof Error ? e.message : e
    );
    return reddet(503, "Sunucu yapılandırması eksik.", "config");
  }

  // =====================================================================
  // SİLME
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
          console.error("push/register: sporcu kaydi silinemedi", {
            ...h,
            token: maskela(token),
          });
          return reddet(
            502,
            `Bildirim kaydı silinemedi (veritabanı hatası ${h.kod}).`,
            `write_failed:${h.kod}`
          );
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
          console.error("push/register: personel kaydi silinemedi", {
            ...h,
            token: maskela(token),
          });
          return reddet(
            502,
            `Bildirim kaydı silinemedi (veritabanı hatası ${h.kod}).`,
            `write_failed:${h.kod}`
          );
        }
        silinen.push("admin_push_tokens");
      }
    } catch (e) {
      console.error(
        "push/register: silme beklenmedik hata",
        e instanceof Error ? e.message : e
      );
      return reddet(502, "Bildirim kaydı silinemedi.", "unexpected");
    }
    return NextResponse.json({
      ok: true,
      islem: "sil",
      tablolar: silinen,
      token: maskela(token),
    });
  }

  // =====================================================================
  // DURUM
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
        console.error("push/register: durum okunamadi", {
          ...h,
          token: maskela(token),
        });
        return reddet(
          502,
          `Bildirim durumu okunamadı (veritabanı hatası ${h.kod}).`,
          `read_failed:${h.kod}`
        );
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
        console.error("push/register: personel durum okunamadi", {
          ...h,
          token: maskela(token),
        });
        return reddet(
          502,
          `Bildirim durumu okunamadı (veritabanı hatası ${h.kod}).`,
          `read_failed:${h.kod}`
        );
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
      const { data: sporcu, error: sporcuHata } = await supabase
        .from("players")
        .select("id, age_group, secondary_age_group")
        .eq("id", oyuncu.playerId)
        .maybeSingle();

      if (sporcuHata) {
        const h = sqlstateHata(sporcuHata);
        console.error("push/register: sporcu okunamadi", { ...h });
        return reddet(
          502,
          `Sporcu kaydı okunamadı (veritabanı hatası ${h.kod}).`,
          `read_failed:${h.kod}`
        );
      }
      if (!sporcu) {
        return reddet(
          403,
          "Sporcu kaydınız bulunamadı; bildirim kaydı açılamadı.",
          "player_missing"
        );
      }

      const sporcuSatiri = sporcu as {
        age_group?: string | null;
        secondary_age_group?: string | null;
      };
      const hamGrup = sporcuSatiri.age_group;
      const grup = normalizeGrupGuvenli(hamGrup);
      const ikincilGrup = sporcuSatiri.secondary_age_group
        ? normalizeGrupGuvenli(sporcuSatiri.secondary_age_group)
        : null;

      if (grup === BELIRTILMEMIS_YAS_GRUBU) {
        uyarilar.push(
          hamGrup
            ? `Yaş grubun "${hamGrup}" kayıtlı ama kulüp listesiyle eşleşmiyor; hedefli duyuruları alamazsın.`
            : "Profilinde yaş grubu boş; yalnız kulüp geneli duyuruları alırsın."
        );
      }

      const { error: temizlik } = await supabase
        .from("player_push_tokens")
        .delete()
        .eq("expo_push_token", token)
        .neq("player_id", oyuncu.playerId);
      if (temizlik) {
        const h = sqlstateHata(temizlik);
        console.error("push/register: eski kayitlar temizlenemedi", {
          ...h,
          token: maskela(token),
        });
        uyarilar.push("Cihazdaki eski sporcu kayıtları temizlenemedi.");
      }

      // Kitle alanı: istemci gönderdiyse (sporcu ya da veli) AÇIKÇA yazılır —
      // upsert verilmeyen kolonu güncellemez, eski 'veli' değeri cihaz sporcu
      // olarak yeniden kaydolursa üzernde kalırdı. İstemci hiç göndermediyse
      // kolona dokunulmaz (migration öncesi şemada yazma hatası olmaz).
      const kitle = normalizeKitle(govde?.kitle ?? govde?.audience);
      const { error } = await supabase
        .from("player_push_tokens")
        .upsert(
          {
            expo_push_token: token,
            player_id: oyuncu.playerId,
            age_group: grup,
            ...(kitle ? { push_kitle: kitle } : {}),
          },
          { onConflict: "expo_push_token" }
        );

      if (error) {
        const h = sqlstateHata(error);
        console.error("push/register: sporcu kaydi yazilamadi", {
          ...h,
          token: maskela(token),
        });
        return reddet(
          502,
          `Bildirim kaydedilemedi (veritabanı hatası ${h.kod}).`,
          `write_failed:${h.kod}`
        );
      }
      tablolar.push("player_push_tokens");
      uyarilar.unshift(
        ikincilGrup && ikincilGrup !== BELIRTILMEMIS_YAS_GRUBU && ikincilGrup !== grup
          ? `Yaş grubu kaydı: ${grup} (ikincil kategori: ${ikincilGrup}).`
          : `Yaş grubu kaydı: ${grup}.`
      );
    }

    if (personel.ok) {
      const { error } = await supabase
        .from("admin_push_tokens")
        .upsert(
          { expo_push_token: token, updated_at: new Date().toISOString() },
          { onConflict: "expo_push_token" }
        );

      if (error) {
        const h = sqlstateHata(error);
        console.error("push/register: personel kaydi yazilamadi", {
          ...h,
          token: maskela(token),
        });
        return reddet(
          502,
          `Bildirim kaydedilemedi (veritabanı hatası ${h.kod}).`,
          `write_failed:${h.kod}`
        );
      }
      tablolar.push("admin_push_tokens");
    }
  } catch (e) {
    console.error(
      "push/register: beklenmedik hata",
      e instanceof Error ? e.message : e
    );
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