import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { sporcuyuDogrula } from "@/lib/player-session";
import { personeliDogrula } from "@/lib/staff-session";
import { istemciIp, metinTemizle, sinirla, sinirYaniti } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * PUSH TOKEN KAYDI (FAZ 2B — SIRA 2).
 *
 * NEDEN: mobil uçlar yazmayı doğrudan PostgREST'e yapıyordu:
 *   src/lib/push.ts  registerPlayerPushToken  player_push_tokens upsert
 *   src/lib/push.ts  registerStaffPushToken   admin_push_tokens  upsert
 *   src/lib/push.ts  unregisterPushToken      her iki tablodan delete
 * Yayındaki (publishable) anahtar kamuya açık bir değer olduğu için:
 *   - istediği `player_id` ile kayıt açıp o yaş grubunun duyurularını
 *     kendi cihazına yönlendirmek,
 *   - `expo_push_token`'i bilen herhangi birinin o cihazın kaydını silmesi
 *     (bildirim kesintisi / hedefli taciz)
 * mümkündü. Tabloların anon OKUMASI FAZ 2A'da kapatılmıştı; yazma da buraya
 * taşınıyor. KİMLİK GÖVDEDEN ALINMAZ:
 *   sporcu oturumu (x-player-session / ikbal_player) -> player_push_tokens
 *       player_id  : token'dan
 *       age_group  : sunucuda players satırından (gövdedeki değer YOK SAYILIR)
 *   personel oturumu (x-staff-session / ikbal_staff / Bearer) -> admin_push_tokens
 *       owner_name : sunucuda coaches.full_name / e-posta (gövdedeki yalnızca
 *                    sunucu bulamazsa ve yalnız 60 karaktere kadar yedek olur)
 *
 * NOT (bilinçli erteleme): player_push_tokens / admin_push_tokens üzerindeki
 * anon INSERT/UPDATE/DELETE henüz REVOKENMEDİ — eski AAB kurulumları hâlâ eski
 * yolu kullanıyor. Yeni AAB yayıldıktan sonra docs/FAZ2.md "SIRA 2 sonrası"
 * bölümündeki revoke bloğu çalıştırılır.
 */

const TOKEN = /^Expo(nent)?PushToken\[[A-Za-z0-9._+/-]{6,128}\]$/;

function reddet(durum: number, error: string, kod?: string) {
  return NextResponse.json({ ok: false, error, ...(kod ? { kod } : {}) }, { status: durum });
}

/** Günlük için maskeleme: tam push token'ı PII sayılır, loglanmaz. */
function maskela(token: string) {
  return `${token.slice(0, 18)}…(${token.length})`;
}

export async function POST(req: Request) {
  const govde = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const islem = metinTemizle(govde?.islem, 16).toLowerCase();
  const token = String(govde?.expoPushToken ?? "").trim();

  const kayitIstegi = ["kayit", "kaydet", "register", "upsert"].includes(islem);
  const silmeIstegi = ["sil", "kayit-sil", "unregister", "delete"].includes(islem);

  if (!kayitIstegi && !silmeIstegi) {
    return reddet(400, "'islem' zorunlu: kayit | sil.");
  }
  if (!TOKEN.test(token)) {
    return reddet(400, "Geçerli bir Expo push anahtarı gönderin.", "bad_token");
  }

  // Kimlik doğrulamasından ÖNCE IP sınırı: anonim spam'i bedava olmasın.
  const ipLimit = sinirla(`push-ip:${istemciIp(req)}`, 30, 10 * 60 * 1000);
  if (!ipLimit.izinli) {
    return sinirYaniti(ipLimit, "Bildirim kaydı için çok fazla deneme. Biraz bekleyin.");
  }

  const oyuncu = await sporcuyuDogrula(req);
  const personel = await personeliDogrula(req);

  if (!oyuncu.ok && !personel.ok) {
    // İki oturum da yok; hangi uç denendi diye ayırt etmiyoruz (bilgi sızdırma
    // yok) ve personelin 403 mesajını da genel tutuyoruz.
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

  const tablolar: string[] = [];

  // -----------------------------------------------------------------
  // SİLME: hangi oturum varsa yalnız o tablodan, yalnız KENDİ kaydı düşürülür.
  // -----------------------------------------------------------------
  if (silmeIstegi) {
    const yapilan: string[] = [];
    try {
      if (oyuncu.ok) {
        const { error } = await supabase
          .from("player_push_tokens")
          .delete()
          .eq("expo_push_token", token)
          .eq("player_id", oyuncu.playerId); // başkasının kaydını silemesin
        if (error) {
          const sqlstate = (error as { code?: string }).code || "bilinmeyen";
          console.error("push/register: sporcu kaydi silinemedi", {
            sqlstate,
            mesaj: (error as { message?: string }).message?.slice(0, 200),
            token: maskela(token),
          });
          return reddet(502, `Bildirim kaydı silinemedi (veritabanı hatası ${sqlstate}).`, `write_failed:${sqlstate}`);
        }
        yapilan.push("player_push_tokens");
      }
      if (personel.ok) {
        const { error } = await supabase
          .from("admin_push_tokens")
          .delete()
          .eq("expo_push_token", token);
        if (error) {
          const sqlstate = (error as { code?: string }).code || "bilinmeyen";
          console.error("push/register: personel kaydi silinemedi", {
            sqlstate,
            mesaj: (error as { message?: string }).message?.slice(0, 200),
            token: maskela(token),
          });
          return reddet(502, `Bildirim kaydı silinemedi (veritabanı hatası ${sqlstate}).`, `write_failed:${sqlstate}`);
        }
        yapilan.push("admin_push_tokens");
      }
    } catch (e) {
      console.error("push/register: silme beklenmedik hata", e instanceof Error ? e.message : e);
      return reddet(502, "Bildirim kaydı silinemedi.", "unexpected");
    }
    return NextResponse.json({ ok: true, islem: "sil", tablolar: yapilan, token: maskela(token) });
  }

  // -----------------------------------------------------------------
  // KAYIT
  // -----------------------------------------------------------------
  try {
    if (oyuncu.ok) {
      // yasGrubu gövdeden ALINMAZ: aksi halde sporcu kendini başka yaş grubuna
      // yazıp o grubun duyurularını alabilirdi. Tek kaynak players satırı.
      const { data: sporcu, error: sporcuHata } = await supabase
        .from("players")
        .select("id, age_group")
        .eq("id", oyuncu.playerId)
        .maybeSingle();

      if (sporcuHata) {
        const sqlstate = (sporcuHata as { code?: string }).code || "bilinmeyen";
        console.error("push/register: sporcu okunamadı", {
          sqlstate,
          mesaj: (sporcuHata as { message?: string }).message?.slice(0, 200),
        });
        return reddet(502, `Sporcu kaydı okunamadı (veritabanı hatası ${sqlstate}).`, `read_failed:${sqlstate}`);
      }
      if (!sporcu) {
        return reddet(403, "Sporcu kaydınız bulunamadı; bildirim kaydı açılamadı.", "player_missing");
      }

      const { error } = await supabase
        .from("player_push_tokens")
        .upsert(
          {
            expo_push_token: token,
            player_id: oyuncu.playerId,
            age_group: (sporcu as { age_group?: string | null }).age_group ?? null,
          },
          { onConflict: "expo_push_token" }
        );

      if (error) {
        const sqlstate = (error as { code?: string }).code || "bilinmeyen";
        console.error("push/register: sporcu kaydi yazilamadi", {
          sqlstate,
          mesaj: (error as { message?: string }).message?.slice(0, 200),
          token: maskela(token),
        });
        return reddet(502, `Bildirim kaydedilemedi (veritabanı hatası ${sqlstate}).`, `write_failed:${sqlstate}`);
      }
      tablolar.push("player_push_tokens");
    }

    if (personel.ok) {
      // owner_name sunucudan: antrenörde coaches.full_name, yöneticide e-posta.
      const onerilen = metinTemizle(govde?.ownerName, 60);
      let sahipAdi = "";
      const kim = personel.kim || "";
      const antrenorKodu = kim.startsWith("coach:") ? kim.slice("coach:".length) : "";

      if (antrenorKodu) {
        const { data: antrenor } = await supabase
          .from("coaches")
          .select("full_name")
          .eq("coach_code", antrenorKodu)
          .maybeSingle();
        sahipAdi = (antrenor as { full_name?: string | null } | null)?.full_name || antrenorKodu;
      } else if (kim.startsWith("admin:")) {
        sahipAdi = kim.slice("admin:".length);
      }

      sahipAdi = sahipAdi || onerilen || kim || "personel";

      const { error } = await supabase
        .from("admin_push_tokens")
        .upsert({ expo_push_token: token, owner_name: sahipAdi }, {
          onConflict: "expo_push_token",
        });

      if (error) {
        const sqlstate = (error as { code?: string }).code || "bilinmeyen";
        console.error("push/register: personel kaydi yazilamadi", {
          sqlstate,
          mesaj: (error as { message?: string }).message?.slice(0, 200),
          token: maskela(token),
        });
        return reddet(502, `Bildirim kaydedilemedi (veritabanı hatası ${sqlstate}).`, `write_failed:${sqlstate}`);
      }
      tablolar.push("admin_push_tokens");
    }
  } catch (e) {
    console.error("push/register: beklenmedik hata", e instanceof Error ? e.message : e);
    return reddet(502, "Bildirim kaydı tamamlanamadı.", "unexpected");
  }

  return NextResponse.json({ ok: true, islem: "kayit", tablolar, token: maskela(token) });
}
