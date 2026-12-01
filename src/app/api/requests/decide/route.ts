import { NextResponse } from "next/server";
import { randomInt } from "crypto";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { personeliDogrula } from "@/lib/staff-session";
import { istemciIp, metinTemizle, sinirla, sinirYaniti } from "@/lib/rate-limit";
import { calcAgeGroupFromBirthDate } from "@/lib/club-utils";
import { MEMBERSHIP_STATUS, isPendingStatus } from "@/lib/membership-status";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Üyelik talebi onaylama / ret / silme.
 *
 * Neden sunucu tarafı: bu işlemler eskiden tarayıcıdan ve mobil uygulamadan
 * yayındaki (publishable/anon) anahtarla yapılıyordu — yani anahtarı olan
 * herhangi biri kendi talebini onaylayıp sporcu kaydı açabilir, kayıtları
 * silebilirdi. Ayrıca sporcu PIN'i veli telefonunun son 4 hanesi üretiliyordu
 * ve o telefon numarası da okunabildiği için PIN tahmini bedavaydı.
 *
 * Artık: yalnızca doğrulanmış personel (çerez / x-staff-session / Bearer),
 * PIN sunucuda kriptografik rastgelelikte üretilir ve yalnızca yanıtta bir kez görünür.
 */

function rastgeleSporcuKodu(): string {
  return `IKB-${randomInt(1000, 10000)}`;
}

function rastgelePin(): string {
  return String(randomInt(100000, 1000000));
}

export async function POST(req: Request) {
  const yetki = await personeliDogrula(req);
  if (!yetki.ok) {
    return NextResponse.json({ ok: false, error: yetki.hata }, { status: yetki.durum });
  }

  const limit = sinirla(`requests:${istemciIp(req)}`, 40, 10 * 60 * 1000);
  if (!limit.izinli) {
    return sinirYaniti(limit, "Çok fazla talep işlemi denemesi. Lütfen bekleyip tekrar deneyin.");
  }

  const govde = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const istekId = metinTemizle(govde?.requestId, 64);
  const islem = metinTemizle(govde?.islem, 12).toLowerCase();
  if (!istekId || !["onayla", "ret", "sil"].includes(islem)) {
    return NextResponse.json(
      { ok: false, error: "geçerli bir 'requestId' ve 'islem' (onayla|ret|sil) gönderin." },
      { status: 400 }
    );
  }

  let supabase: ReturnType<typeof createServerSupabaseClient>;
  try {
    supabase = createServerSupabaseClient();
  } catch (e) {
    // Yapılandırma bozuksa boş gövdeli 500 yerine anlaşılır 503.
    console.error("requests/decide: sunucu istemcisi kurulamadı", e instanceof Error ? e.message : e);
    return NextResponse.json(
      {
        ok: false,
        kod: "config",
        error:
          "Sunucu Supabase yapılandırması eksik/bozuk. Vercel ortam değişkenleri " +
          "(NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY) düz metin olarak " +
          "tanımlanıp yeniden deploy edilmeli.",
      },
      { status: 503 }
    );
  }

  const { data: talep, error: talepHata } = await supabase
    .from("membership_requests")
    .select("*")
    .eq("id", istekId)
    .maybeSingle();

  if (talepHata) {
    return NextResponse.json({ ok: false, error: "Talep okunamadı." }, { status: 502 });
  }
  if (!talep) {
    return NextResponse.json({ ok: false, error: "Talep bulunamadı." }, { status: 404 });
  }

  if (islem === "sil") {
    const { error } = await supabase.from("membership_requests").delete().eq("id", istekId);
    if (error) {
      return NextResponse.json({ ok: false, error: "Talep silinemedi." }, { status: 502 });
    }
    return NextResponse.json({ ok: true, islem: "sil" });
  }

  if (islem === "ret") {
    const { error } = await supabase
      .from("membership_requests")
      .update({ status: MEMBERSHIP_STATUS.REJECTED })
      .eq("id", istekId);
    if (error) {
      return NextResponse.json({ ok: false, error: "Talep reddedilemedi." }, { status: 502 });
    }
    return NextResponse.json({ ok: true, islem: "ret" });
  }

  // onayla
  if (!isPendingStatus(talep.status as string | null)) {
    return NextResponse.json(
      { ok: false, error: "Bu talep zaten sonuçlanmış." },
      { status: 409 }
    );
  }

  const secilenMevki = metinTemizle(govde?.mevki, 40) || (talep.position as string) || "Orta Saha";
  const yasGrubu = talep.birth_date
    ? calcAgeGroupFromBirthDate(String(talep.birth_date))
    : (talep.age_group as string);

  // Kod çakışma ihtimaline karşı birkaç deneme
  let sporcuKodu = "";
  for (let deneme = 0; deneme < 8; deneme += 1) {
    const aday = rastgeleSporcuKodu();
    const { data: varMi } = await supabase
      .from("players")
      .select("id")
      .eq("player_code", aday)
      .maybeSingle();
    if (!varMi) {
      sporcuKodu = aday;
      break;
    }
  }
  if (!sporcuKodu) {
    return NextResponse.json(
      { ok: false, error: "Sporcu kodu üretilemedi. Lütfen tekrar deneyin." },
      { status: 500 }
    );
  }

  const pin = rastgelePin();

  // FAZ 1.1: PIN kolonları players tablosundan ayrıldı (public.player_credentials).
  // Sporcu satırı açıldıktan sonra PIN, bcrypt hash üreten service-role RPC ile yazılır.
  const { data: yeniSporcu, error: eklemeHata } = await supabase
    .from("players")
    .insert({
      full_name: talep.full_name,
      birth_date: talep.birth_date || null,
      age_group: yasGrubu,
      position: secilenMevki,
      parent_phone: talep.parent_phone || null,
      player_code: sporcuKodu,
      skill_points: 20,
      stat_pac: 20,
      stat_sho: 20,
      stat_pas: 20,
      stat_dri: 20,
      stat_def: 20,
      stat_phy: 20,
    })
    .select("id")
    .single();

  if (eklemeHata || !yeniSporcu?.id) {
    return NextResponse.json(
      { ok: false, error: "Sporcu kaydı açılamadı: " + (eklemeHata?.message || "bilinmeyen hata") },
      { status: 502 }
    );
  }

  const { data: pinVeri, error: pinHata } = await supabase.rpc("set_player_pin_rpc", {
    p_player_id: yeniSporcu.id,
    p_new_pin: pin,
  });
  const pinSonuc = (pinVeri ?? {}) as { ok?: boolean; error?: string };
  if (pinHata || !pinSonuc.ok) {
    // Sporcu açıldı ama PIN tanımlanamadı: giriş yapılamaz, yönetim sıfırlamalı.
    return NextResponse.json(
      {
        ok: false,
        error:
          `Sporcu kaydı açıldı (ID: ${sporcuKodu}) ancak PIN tanımlanamadı: ` +
          (pinSonuc.error || "set_player_pin_rpc çağrılamadı. FAZ 1.1 SQL çalıştırıldı mı?"),
      },
      { status: 502 }
    );
  }

  const { error: durumHata } = await supabase
    .from("membership_requests")
    .update({ status: MEMBERSHIP_STATUS.APPROVED, position: secilenMevki })
    .eq("id", istekId);

  if (durumHata) {
    return NextResponse.json(
      {
        ok: true,
        izlenmesiGerekir: "Sporcu kaydı oluştu ancak talep durumu güncellenemedi.",
        sporcuKodu,
        pin,
      },
      { status: 200 }
    );
  }

  // PIN yalnızca burada, işlemi yapan personele bir kez döner.
  return NextResponse.json({ ok: true, islem: "onayla", sporcuKodu, pin });
}
