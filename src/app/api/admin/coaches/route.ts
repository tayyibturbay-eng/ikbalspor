import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { personeliDogrula } from "@/lib/staff-session";
import { istemciIp, sinirla, sinirYaniti } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * K2 OKUMA GÖÇÜ (§c-4) — GET /api/admin/coaches
 * Kaynak: docs/K2-OKUMA-GOÇU.md bölüm (c): "tam satırlar (phone, coach_code,
 * is_admin)". 20261220180000_k2_select_daraltma.sql coaches SELECT'ini
 * kapattığında panel Antrenörler sekmesi YALNIZ bu uçtan beslenecek (kamu
 * listeleri coaches_halka view'ına geçer — orada phone/coach_code/is_admin
 * BİLEREK yok, docs §b-5). YAZMA DEĞİLDİR: normal kolonlar halen
 * POST /api/admin/record, şifre /api/admin/coach-pin, rol /api/admin/coach-role.
 *
 * TÜKETİCİLER ve TÜKETTİKLERİ KOLONLAR (20.12 kod dökümü):
 *  - web CoachesTab.tsx (liste+form): full_name, coach_code (:570 etiket,
 *    :650 form), phone (:576 etiket, :666 form), assigned_groups (:551 grup
 *    seçici), is_active (:580/:610 durum etiketi+butonu), is_admin (:583
 *    yönetici etiketi, :107 düzenleme formu — kolon yoksa undefined = yönetici
 *    sayılır, yoneticiMi'nin fail-open'ı ile aynı).
 *  - web admin/page.tsx:576-582 şu an select("*") + full_name sıralı — uç bu
 *    sırayı korur.
 *  - mobil StaffCoachesScreen (clubDataService/M8): coach_code, phone + form.
 *  - mobil StaffTrainingsScreen coach listesi YALNIZ isim ister → o view'dan
 *    okumaya devam eder, bu uca bağımlı değil.
 *
 * BİLEREK DIŞARIDA: coaches.pin / coaches.pin_hash FAZ1.1'de tablodan
 * DÜŞÜRÜLDÜ (20261201140000:131-132; giriş artık coach_credentials.pin_hash).
 * CoachesTab'ın "PIN: {c.pin}" etiketi bugün de boş — şifre gösterilecek bir
 * değer değildir; yazımı /api/admin/coach-pin ucundadır.
 *
 * Yetki: personeliDogrula (HER personel — Antrenörler sekmesi bugün antrenör
 * çereziyle de açık; coach_code telefona eşdeğer giriş kimliği olduğundan uç
 * personel kapısının ARKASINDADIR, coaches_halka view'ı bilinçli PII'sizdir).
 *
 * Parametre: yok. Sıra full_name artan (panelin sırası), sınır 200 satır +
 * head-count `toplam`. Hız sınırı: 120 / 10 dk / IP.
 *
 * is_admin kolonu migration 20261219180000 ile eklendi ve canlıda koşma
 * durumu yoneticiMi'de de toleranslı karşılanıyor: 42703 "column is_admin does
 * not exist" gelirse kolon listeden DÜŞÜRÜLÜP satırlar onsuz döner (yanıttaki
 * dusurulenKolonlar bunu bildirir; istemci undefined = yönetici sayar — bugünkü
 * geçiş davranışının birebir aynısı).
 */

const MAKS_SATIR = 200;

/** FAZ1 grant listelerinde (20261201120000:488-489) kanıtlı kolonlar. */
const KOLONLAR_GUVENLI = [
  "id",
  "full_name",
  "coach_code",
  "phone",
  "assigned_groups",
  "is_active",
  "created_at",
];

/** 20261219180000 kolonu: migration henüz koşmamışsa 42703'te düşer. */
const KOLONLAR_ECNEBI = ["is_admin"];

type SatirHatasi = { code?: string; message?: string } | null;

function reddet(durum: number, error: string, kod?: string) {
  return NextResponse.json({ ok: false, error, ...(kod ? { kod } : {}) }, { status: durum });
}

/** 42703'te suçlu kolonu düşürüp tekrar dener (players/requests uçlarıyla aynı
 *  kalıp). */
async function kolonGuvenli(
  yap: (selec: string) => PromiseLike<{ data: unknown; error: SatirHatasi; count: number | null }>,
  kolonlar: string[]
): Promise<{ data: Record<string, unknown>[]; dusurulen: string[]; error: SatirHatasi; toplam: number | null }> {
  let kalan = [...kolonlar];
  const dusurulen: string[] = [];
  for (let deneme = 0; deneme < 8; deneme += 1) {
    const { data, error, count } = await yap(kalan.join(", "));
    if (!error) {
      return { data: (data ?? []) as Record<string, unknown>[], dusurulen, error: null, toplam: count };
    }
    const mesaj = String(error.message || "");
    const eksik =
      String(error.code || "") === "42703"
        ? /column (?:\w+\.)?"?([A-Za-z_][A-Za-z0-9_]*)"? does not exist/i.exec(mesaj)?.[1]
        : undefined;
    if (eksik && kalan.includes(eksik)) {
      kalan = kalan.filter((k) => k !== eksik);
      dusurulen.push(eksik);
      continue;
    }
    return { data: [], dusurulen, error, toplam: null };
  }
  return {
    data: [],
    dusurulen,
    error: { code: "42703", message: "Kolon düşürme döngüsü 8 turu aştı." },
    toplam: null,
  };
}

export async function GET(req: Request) {
  const yetki = await personeliDogrula(req);
  if (!yetki.ok) return reddet(yetki.durum, yetki.hata, "forbidden");

  const limit = sinirla(`oku:antrenor:${istemciIp(req)}`, 120, 10 * 60 * 1000);
  if (!limit.izinli) {
    return sinirYaniti(limit, "Çok fazla veri çekme denemesi. Lütfen biraz bekleyin.");
  }

  let supabase: ReturnType<typeof createServerSupabaseClient>;
  try {
    supabase = createServerSupabaseClient();
  } catch (e) {
    console.error("admin/coaches: sunucu istemcisi kurulamadı", e instanceof Error ? e.message : e);
    return reddet(503, "Sunucu yapılandırması eksik.", "config");
  }

  try {
    const sonuc = await kolonGuvenli(
      (selec) =>
        supabase
          .from("coaches")
          .select(selec, { count: "exact" })
          .order("full_name", { ascending: true })
          .limit(MAKS_SATIR),
      [...KOLONLAR_GUVENLI, ...KOLONLAR_ECNEBI]
    );

    if (sonuc.error) {
      console.error("admin/coaches: okuma reddedildi", {
        kod: sonuc.error.code || "?",
        mesaj: (sonuc.error.message || "").slice(0, 300),
      });
      return reddet(502, "Antrenörler okunamadı (veritabanı).", "read_failed");
    }
    if (sonuc.dusurulen.length) {
      console.warn("admin/coaches: şemada olmayan kolonlar düşürüldü ->", sonuc.dusurulen.join(", "));
    }

    return NextResponse.json({
      ok: true,
      veriler: sonuc.data,
      toplam: sonuc.toplam ?? sonuc.data.length,
      ...(sonuc.dusurulen.length ? { dusurulenKolonlar: sonuc.dusurulen } : {}),
    });
  } catch (e) {
    console.error("admin/coaches: beklenmeyen hata", e instanceof Error ? e.message : e);
    return reddet(500, "Antrenörler okunurken sunucu hatası.", "read_failed");
  }
}
