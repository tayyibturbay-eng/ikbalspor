import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { personeliDogrula, type PersonelDogrulama } from "@/lib/staff-session";
import { istemciIp, sinirla, sinirYaniti } from "@/lib/rate-limit";

export const runtime = "nodejs";
// Yüzlerce satır sil + 150'lik dilimlerle geri yaz; 60 sn yeter.
export const maxDuration = 60;
export const dynamic = "force-dynamic";

/**
 * POST /api/admin/mac-geri-yukle — panel butonu "⛑️ Son Yedekten Geri Yükle".
 *
 * Gece cron'u (/api/mac-yedek) tasks_assignments maç satırlarının TAM
 * dökümünü club_settings."mac_yedek" anahtarına yazar; bir önceki gece
 * "mac_yedek_onceki"nde durur. Bu uç o dökümü ORİJİNAL İD'LERLE tabloya
 * geri yükler — 16.12.2026 kazasında (Corumfit senkronu 324 satırı sildi,
 * hiçbiri geri gelmedi) yaşanan çaresizlik bir daha yaşanmasın diye.
 *
 * GÜVENLİK / EMNİYET:
 *  - Yalnız YÖNETİCİ: cookie'de kimliğin başı "admin:", Bearer yolunda
 *    coach/antrenör rolü AÇIKÇA reddedilir (mac-yenile kalıbının aynısı).
 *    İstemci başına 1 istek / 10 dakika.
 *  - Silmeden ÖNCE şu anki maç satırlarının tam dökümü club_settings.
 *    "mac_yedek_kaza" anahtarına yazılır; yazılamazsa hiçbir şey silinmez.
 *    Böylece "geri yüklemeyi çalıştırmak" asla geri alınamaz kayıp doğurmaz.
 *  - Insert resolution=ignore-duplicates (supabase-js karşılığı:
 *    upsert({onConflict:"id", ignoreDuplicates:true})): çakışan id'ler
 *    sessizce atlanır, yarı dolu tabloda bile emniyetli.
 *  - lig_grubu kolonu canlıda yoksa (PGRST204) kolon düşürülüp TEK sefer
 *    yeniden denenir (corumfit-sync'teki ligGrubuKolonuYok kalıbı).
 *  - Yedekten SIFIR satır yüklenirse (ya da bir dilim hata verirse) kaza
 *    anındaki döküm "mac_yedek_kaza"dan geri yüklenir ve 500 döner.
 */

// Yedek kümesiyle birebir aynı tanım (mac-yedek cron'u ile aynı liste;
// PostgREST .in() harf duyarlı olduğundan "Mac" ayrıca yazılır).
const MAC_TURLERI = ["maç", "mac", "Mac", "match"];
const KAZA_ANAHTAR = "mac_yedek_kaza";
const GECERLI_KAYNAKLAR = ["mac_yedek", "mac_yedek_onceki"] as const;
type Kaynak = (typeof GECERLI_KAYNAKLAR)[number];

function adminMi(
  yetki: PersonelDogrulama
): { ok: true } | { ok: false; durum: number; hata: string } {
  if (!yetki.ok) return { ok: false, durum: yetki.durum, hata: yetki.hata };
  // Cookie/x-staff-session: rol kimliğin başında ("admin:<kod>").
  if (yetki.kaynak === "cookie") {
    if (yetki.kim.startsWith("admin:")) return { ok: true };
    return {
      ok: false,
      durum: 403,
      hata: "Maç geri yükleme yalnızca YÖNETİCİ (admin) rolüyle yapılabilir.",
    };
  }
  // Bearer: meta rolü AÇIKÇA antrenör/coach olan hesap yedek de yükleyemez
  // (mac-yenile denetim bulgusu A-4 ile aynı ilke).
  if (yetki.kaynak === "bearer") {
    const rol = (yetki.rol || "").toLowerCase();
    if (["coach", "antrenor", "antrenör"].includes(rol)) {
      return {
        ok: false,
        durum: 403,
        hata: "Maç geri yükleme yalnızca YÖNETİCİ (admin) rolüyle yapılabilir.",
      };
    }
  }
  return { ok: true };
}

/** tasks_assignments maç satırlarının TAM dökümü (select("*"), range sayfaları). */
async function tumMacSatirlari(
  supabase: ReturnType<typeof createServerSupabaseClient>
): Promise<{ rows: Record<string, unknown>[] | null; hata: string | null }> {
  const rows: Record<string, unknown>[] = [];
  const SAYFA = 500;
  for (let offset = 0; offset < 100_000; offset += SAYFA) {
    const { data, error } = await supabase
      .from("tasks_assignments")
      .select("*")
      .in("task_type", MAC_TURLERI)
      .order("id", { ascending: true })
      .range(offset, offset + SAYFA - 1);
    if (error) return { rows: null, hata: error.message };
    const sayfa = (data || []) as Record<string, unknown>[];
    rows.push(...sayfa);
    if (sayfa.length < SAYFA) break;
  }
  return { rows, hata: null };
}

/**
 * Satırları ORİJİNAL id'lerle 150'lik dilimlerle yükler; çakışan id'ler
 * yok sayılır (resolution=ignore-duplicates). lig_grubu kolonu canlıda
 * yoksa kolon bir kez düşürülür ve sonraki dilimlerde hiç gönderilmez.
 * Dönen "yuklenen" = fiilen eklenen satır sayısı (temsil yanıtından).
 */
async function dilimlerleYukle(
  supabase: ReturnType<typeof createServerSupabaseClient>,
  rows: Record<string, unknown>[]
): Promise<{ yuklenen: number; hata: string | null }> {
  let ligGrubuKolonuYok = false;
  let yuklenen = 0;
  for (let i = 0; i < rows.length; i += 150) {
    const ham = rows.slice(i, i + 150);
    const temizle = (satirlar: Record<string, unknown>[]) =>
      satirlar.map((r) => {
        const k = { ...r };
        if (ligGrubuKolonuYok) delete k.lig_grubu;
        return k;
      });
    let sonuc = await supabase
      .from("tasks_assignments")
      .upsert(temizle(ham), { onConflict: "id", ignoreDuplicates: true })
      .select("id");
    const hata = sonuc.error;
    const kolonHatasi =
      hata &&
      ((hata as { code?: string }).code === "PGRST204" ||
        /lig_grubu/.test(hata.message || ""));
    if (hata && kolonHatasi && !ligGrubuKolonuYok) {
      // Kolon canlıda yok: etiketi düşür, TEK SEFER yeniden dene ve
      // sonraki dilimler için kolonu hiç gönderme (corumfit-sync kalıbı).
      ligGrubuKolonuYok = true;
      console.error(
        "mac-geri-yukle: lig_grubu kolonu canlıda yok — kolon düşürülüp tek retry yapılıyor",
        { mesaj: hata.message?.slice(0, 200) }
      );
      sonuc = await supabase
        .from("tasks_assignments")
        .upsert(temizle(ham), { onConflict: "id", ignoreDuplicates: true })
        .select("id");
    }
    if (sonuc.error) {
      return {
        yuklenen,
        hata: `${Math.floor(i / 150) + 1}. dilimde hata (sqlstate=${
          (sonuc.error as { code?: string }).code || "bilinmeyen"
        }): ${sonuc.error.message}`,
      };
    }
    // ignore-duplicates'ta temsil yanıtı yalnız FİİLEN eklenen satırları
    // döndürür; çakışan id'ler sayıya girmez.
    yuklenen += (sonuc.data || []).length;
  }
  return { yuklenen, hata: null };
}

export async function POST(req: Request) {
  const yetki = await personeliDogrula(req);
  const rol = adminMi(yetki);
  if (!rol.ok) {
    return NextResponse.json({ ok: false, error: rol.hata }, { status: rol.durum });
  }

  const limit = sinirla(`mac-geri-yukle:${istemciIp(req)}`, 1, 10 * 60 * 1000);
  if (!limit.izinli) {
    return sinirYaniti(
      limit,
      "Geri yükleme için çok fazla deneme yapıldı. Lütfen bekleyin."
    );
  }

  // Gövde: { kaynak?: "mac_yedek" | "mac_yedek_onceki" } — varsayılan son gece.
  const govde = (await req.json().catch(() => null)) as Record<
    string,
    unknown
  > | null;
  const kaynakRaw =
    typeof govde?.kaynak === "string" ? govde.kaynak.trim() : "";
  let kaynak: Kaynak = "mac_yedek";
  if (kaynakRaw) {
    if (!(GECERLI_KAYNAKLAR as readonly string[]).includes(kaynakRaw)) {
      return NextResponse.json(
        {
          ok: false,
          error: "'kaynak' ya 'mac_yedek' ya da 'mac_yedek_onceki' olmalıdır.",
        },
        { status: 400 }
      );
    }
    kaynak = kaynakRaw as Kaynak;
  }

  let supabase: ReturnType<typeof createServerSupabaseClient>;
  try {
    supabase = createServerSupabaseClient();
  } catch (e) {
    console.error(
      "mac-geri-yukle: sunucu istemcisi kurulamadı",
      e instanceof Error ? e.message : e
    );
    return NextResponse.json(
      { ok: false, error: "Sunucu yapılandırması eksik." },
      { status: 503 }
    );
  }

  // 1) YEDEĞİ OKU — yoksa 404, çözümlenemiyorsa/boşsa 422.
  const { data: yedekSatiri, error: yedekOkumaHatasi } = await supabase
    .from("club_settings")
    .select("key, value, updated_at")
    .eq("key", kaynak)
    .maybeSingle();
  if (yedekOkumaHatasi) {
    console.error("mac-geri-yukle: yedek kaydı okunamadı", {
      sqlstate: (yedekOkumaHatasi as { code?: string }).code || "bilinmeyen",
      mesaj: yedekOkumaHatasi.message?.slice(0, 200),
    });
    return NextResponse.json(
      { ok: false, error: `Yedek kaydı okunamadı: ${yedekOkumaHatasi.message}` },
      { status: 500 }
    );
  }
  if (!yedekSatiri?.value) {
    return NextResponse.json(
      {
        ok: false,
        error: `'${kaynak}' yedeği bulunamadı. Gece cron'u (/api/mac-yedek) henüz yedek yazmamış olabilir; "mac_yedek_onceki" varsa ondan yükleyebilirsiniz.`,
      },
      { status: 404 }
    );
  }
  let dokum: { rows?: unknown } | null = null;
  try {
    dokum =
      typeof yedekSatiri.value === "string"
        ? (JSON.parse(yedekSatiri.value) as { rows?: unknown })
        : (yedekSatiri.value as { rows?: unknown });
  } catch {
    dokum = null;
  }
  const hamSatirlar = dokum?.rows;
  const satirlar = Array.isArray(hamSatirlar)
    ? (hamSatirlar as Record<string, unknown>[])
    : null;
  if (!satirlar) {
    console.error("mac-geri-yukle: yedek içeriği çözümlenemedi", {
      kaynak,
      uzunluk: String(yedekSatiri.value).length,
    });
    return NextResponse.json(
      {
        ok: false,
        error: `'${kaynak}' yedeğinin içeriği çözümlenemedi (bozuk ya da 'rows' alanı olmayan kayıt).`,
      },
      { status: 422 }
    );
  }
  if (satirlar.length === 0) {
    return NextResponse.json(
      {
        ok: false,
        error: `'${kaynak}' yedeği 0 satır içeriyor; geri yüklenecek kayıt yok. Cron boş yedek yazmadığına göre bu kayıt elle bozulmuş olmalı — diğer kaynağı deneyin.`,
      },
      { status: 422 }
    );
  }

  // 2) KAZA ANI DÖKÜMÜ — silmeden önce şimdiki tablonun tam görüntüsü.
  // Yazılamazsa İPTAL: geri alınamaz kayıp asla kabul edilmez.
  const kaza = await tumMacSatirlari(supabase);
  if (!kaza.rows) {
    console.error("mac-geri-yukle: mevcut maç satırları okunamadı", {
      mesaj: kaza.hata?.slice(0, 200),
    });
    return NextResponse.json(
      {
        ok: false,
        error: `Şu anki maç satırları okunamadı: ${kaza.hata} — hiçbir şey silinmedi.`,
      },
      { status: 500 }
    );
  }
  const kazaDokumu = JSON.stringify({
    opened_at: new Date().toISOString(),
    row_count: kaza.rows.length,
    rows: kaza.rows,
  });
  const { error: kazaYazmaHatasi } = await supabase
    .from("club_settings")
    .upsert({ key: KAZA_ANAHTAR, value: kazaDokumu }, { onConflict: "key" });
  if (kazaYazmaHatasi) {
    console.error("mac-geri-yukle: kaza anı dökümü yazılamadı — iptal", {
      sqlstate: (kazaYazmaHatasi as { code?: string }).code || "bilinmeyen",
      mesaj: kazaYazmaHatasi.message?.slice(0, 200),
    });
    return NextResponse.json(
      {
        ok: false,
        error: `Kaza anı dökümü ('${KAZA_ANAHTAR}') yazılamadı: ${kazaYazmaHatasi.message} — hiçbir şey silinmedi, geri yükleme iptal.`,
      },
      { status: 500 }
    );
  }

  // 3) ŞİMDİKİ MAÇ SATIRLARINI SİL.
  const { count: silinen, error: silmeHatasi } = await supabase
    .from("tasks_assignments")
    .delete({ count: "exact" })
    .in("task_type", MAC_TURLERI);
  if (silmeHatasi) {
    console.error("mac-geri-yukle: mevcut maç satırları silinemedi", {
      sqlstate: (silmeHatasi as { code?: string }).code || "bilinmeyen",
      mesaj: silmeHatasi.message?.slice(0, 200),
    });
    return NextResponse.json(
      {
        ok: false,
        error: `Maç satırları silinemedi: ${silmeHatasi.message} — kaza anı '${KAZA_ANAHTAR}' anahtarında saklı, geri yükleme iptal.`,
      },
      { status: 500 }
    );
  }

  // 4) YEDEKTEN YÜKLE (orijinal id'ler, 150'lik dilimler, ignore-duplicates).
  const yukleme = await dilimlerleYukle(supabase, satirlar);

  // 5) SIFIR SATIR / DİLİM HATASI → ROLLBACK: kaza anındaki dökümü geri koy.
  // Önce maç satırlarını bir kez daha temizle ki yarım yüklenen yedek
  // satırları kaza görüntüsünün içine karışmasın.
  if (yukleme.hata || yukleme.yuklenen === 0) {
    console.error("mac-geri-yukle: yedek yüklenemedi — kaza anı geri yükleniyor", {
      sebep: yukleme.hata || "yedekten 0 satır yüklendi",
      silinen: silinen ?? 0,
    });
    const { error: temizlikHatasi } = await supabase
      .from("tasks_assignments")
      .delete()
      .in("task_type", MAC_TURLERI);
    if (temizlikHatasi) {
      console.error(
        "mac-geri-yukle: rollback öncesi temizlik başarısız (yine de kaza dökümü yazılıyor)",
        { mesaj: temizlikHatasi.message?.slice(0, 200) }
      );
    }
    const geriAlma = await dilimlerleYukle(supabase, kaza.rows);
    return NextResponse.json(
      {
        ok: false,
        error:
          `Yedekten geri yükleme başarısız (${
            yukleme.hata || "0 satır yüklendi"
          }). Kaza anındaki ${kaza.rows.length} satır '${KAZA_ANAHTAR}' dökümünden geri alındı (${geriAlma.yuklenen} satır${
            geriAlma.hata ? `; rollback uyarısı: ${geriAlma.hata}` : ""
          }).`,
        geri_yuklenen: 0,
        geri_alinan: geriAlma.yuklenen,
      },
      { status: 500 }
    );
  }

  console.log("mac-geri-yukle: tamamlandı", {
    kaynak,
    silinen: silinen ?? 0,
    geri_yuklenen: yukleme.yuklenen,
    yedek_satir: satirlar.length,
  });
  return NextResponse.json({
    ok: true,
    geri_yuklenen: yukleme.yuklenen,
    kaza_yedegi: KAZA_ANAHTAR,
  });
}
