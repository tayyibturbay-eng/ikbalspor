import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  personeliDogrula,
  type PersonelDogrulama,
} from "@/lib/staff-session";
import { istemciIp, sinirla, sinirYaniti } from "@/lib/rate-limit";
import {
  corumfitSenkronuCalistir,
  corumfitUrlGecerli,
  sayfaCek,
} from "@/lib/corumfit-sync";

export const runtime = "nodejs";
export const maxDuration = 300;
export const dynamic = "force-dynamic";

type SunucuIstemcisi = ReturnType<typeof createServerSupabaseClient>;

/**
 * HTTP sarmalayıcı: auth + rate-limit + gövde okuma. Parse/yazım çekirdeği
 * 2026-12-16'da src/lib/corumfit-sync.ts'e taşındı (aynı davranış) ki
 * /api/admin/mac-yenile aynı fonksiyonu sunucu tarafından çağırabilsin.
 *
 * 2026-12-19 "SIFIRDAN TEMİZLE + AKTAR" (islem:"sifirla"): Corumfit'te
 * silinen bir maç/satır bizde kalıyordu — bu dal tam döküm yedeği alıp
 * (doğrulanarak) tasks_assignments maç satırlarını + match_results'ı
 * siler, ardından tüm ligleri baştan çeker. Fail-safe sıra: yedek
 * alınamaz/DOĞRULANAMAZSA veya kaynağa ulaşılamazsa SİLME YAPILMAZ.
 */
export async function POST(req: Request) {
  const yetki = await personeliDogrula(req);
  if (!yetki.ok) {
    return NextResponse.json(
      { ok: false, error: yetki.hata },
      { status: yetki.durum }
    );
  }

  const govde = (await req.json().catch(() => null)) as Record<
    string,
    unknown
  > | null;

  // SSRF KAPISI (19.12 denetim Y3): corumfit host'u dışındaki her URL, hangi
  // dal olursa olsun (normal + sifirla) hiçbir fetch'ten ÖNCE reddedilir.
  const govdeUrl = typeof govde?.url === "string" ? govde.url.trim() : "";
  if (govdeUrl && !corumfitUrlGecerli(govdeUrl)) {
    return NextResponse.json(
      {
        ok: false,
        error:
          "Fikstür adresi yalnız corumfit.org üzerinden verilebilir (güvenlik kısıtı).",
      },
      { status: 400 }
    );
  }

  // ——— SIFIRLA DALI ——— ayrı yetki kapısı (mac-yenile/mac-geri-yukle ile
  // birebir) ve ayrı, daha sıkı hız sınırıyla çalışır; normal akış aşağıda
  // davranışını birebir korur.
  const islem =
    typeof govde?.islem === "string"
      ? govde.islem.trim().toLocaleLowerCase("tr-TR")
      : "";
  if (islem === "sifirla") {
    return corumfitSifirla(req, govde, yetki);
  }

  const limit = sinirla(`corumfit:${istemciIp(req)}`, 6, 10 * 60 * 1000);
  if (!limit.izinli) {
    return sinirYaniti(
      limit,
      "Senkronizasyon için çok fazla deneme yapıldı. Lütfen biraz bekleyin."
    );
  }

  const tumLiglerIsteniyor =
    govde?.allLeagues === true || govde?.tumLigler === true;

  const sadeceIkbal =
    typeof govde?.onlyIkbal === "boolean" ? govde.onlyIkbal : true;

  const html =
    typeof govde?.html === "string" ? govde.html.slice(0, 2_000_000) : "";

  const url = typeof govde?.url === "string" ? govde.url.trim() : "";

  const sonuc = await corumfitSenkronuCalistir({
    html,
    url,
    tumLiglerIsteniyor,
    sadeceIkbal,
    supabase: createServerSupabaseClient(),
  });

  if (!sonuc.ok) {
    return NextResponse.json(
      { ok: false, error: sonuc.error },
      { status: sonuc.errorDurum ?? 400 }
    );
  }

  return NextResponse.json(sonuc);
}

// ————————————————————————————————————————————————————————————————
// SIFIRDAN TEMİZLE + AKTAR
// ————————————————————————————————————————————————————————————————

// mac-yedek / mac-geri-yukle ile aynı liste: PostgREST .in() harf duyarlı
// olduğundan "Mac" ayrıca yazılır. Yalnız MAÇ satırları silinir;
// etkinlik/görev satırları (task_type=etkinlik) DOKUNULMAZ.
const MAC_TURLERI = ["maç", "mac", "Mac", "match"];
const VARSAYILAN_URL = "https://corumfit.org/index.asp?id=fikstur";
const SIFIRLA_YEDEK_ANAHTAR = "corumfit_sifirla_yedek";
const SIFIRLA_YEDEK_ONCEKI_ANAHTAR = "corumfit_sifirla_yedek_onceki";

/** mac-yenile / mac-geri-yukle ile BİREBİR aynı kapı (17.12 sürümü). */
function adminMi(
  yetki: PersonelDogrulama
): { ok: true } | { ok: false; durum: number; hata: string } {
  if (!yetki.ok) return { ok: false, durum: yetki.durum, hata: yetki.hata };
  // Cookie = kulübün kendi kod+PIN'i ile açılmış panel oturumu → yönetim.
  if (yetki.kaynak === "cookie") return { ok: true };
  // Bearer: meta rolü AÇIKÇA antrenör/coach olan hesap sıfırlayamaz (A-4).
  if (yetki.kaynak === "bearer") {
    const rol = (yetki.rol || "").toLowerCase();
    if (["coach", "antrenor", "antrenör"].includes(rol)) {
      return {
        ok: false,
        durum: 403,
        hata: "Sıfırla ve yeniden aktar yalnızca YÖNETİCİ (admin) rolüyle yapılabilir.",
      };
    }
  }
  return { ok: true };
}

/**
 * select("*") + id sıralı range sayfaları: PostgREST tek istekte ~1000 satır
 * döner; 16.12 kazasındaki 324 satırlık döküm bile sınıra yaklaşabilir diye
 * sayfalıyoruz (mac-yedek'teki tumMacSatirları kalıbının geneli). Limitsiz
 * select tuzağına düşülmez.
 */
async function tamDokum(
  supabase: SunucuIstemcisi,
  tablo: "tasks_assignments" | "match_results",
  yalnizcaMacTurleri: boolean
): Promise<{ rows: Record<string, unknown>[]; hata: string | null }> {
  const rows: Record<string, unknown>[] = [];
  const SAYFA = 500;
  for (let offset = 0; offset < 100_000; offset += SAYFA) {
    let sorgu = supabase
      .from(tablo)
      .select("*")
      .order("id", { ascending: true });
    if (yalnizcaMacTurleri) sorgu = sorgu.in("task_type", MAC_TURLERI);
    const { data, error } = await sorgu.range(offset, offset + SAYFA - 1);
    if (error) {
      console.error(`sifirla: ${tablo} dökümü okunamadı`, {
        sqlstate: (error as { code?: string }).code || "bilinmeyen",
        mesaj: error.message?.slice(0, 200),
      });
      return { rows: [], hata: `${tablo}: ${error.message}` };
    }
    const sayfa = (data || []) as Record<string, unknown>[];
    rows.push(...sayfa);
    if (sayfa.length < SAYFA) break;
  }
  return { rows, hata: null };
}

/**
 * Yalnız YEDEĞİ ALINMIŞ id'leri siler: .in("id", dilim) her dilimde WHERE
 * şartı taşır (filtresiz delete zaten POSTGREST tarafından da reddedilir).
 * Küçük dilim: id listesi query-string'e gider, ~100 uuid ≈ 4 KB URL.
 */
async function idlerleSil(
  supabase: SunucuIstemcisi,
  tablo: "tasks_assignments" | "match_results",
  idler: unknown[]
): Promise<{ silinen: number; hata: string | null }> {
  let silinen = 0;
  const DILIM = 100;
  for (let i = 0; i < idler.length; i += DILIM) {
    const dilim = idler.slice(i, i + DILIM);
    const { count, error } = await supabase
      .from(tablo)
      .delete({ count: "exact" })
      .in("id", dilim as string[]);
    if (error) {
      console.error(`sifirla: ${tablo} silinemedi`, {
        sqlstate: (error as { code?: string }).code || "bilinmeyen",
        mesaj: error.message?.slice(0, 200),
        dilim: Math.floor(i / DILIM) + 1,
      });
      return { silinen, hata: `${tablo}: ${error.message}` };
    }
    silinen += count ?? dilim.length;
  }
  return { silinen, hata: null };
}

/**
 * ÇÖKÜŞ KURTARMASI (mac-yenile + mac-geri-yukle kalıbı): orijinal id'lerle
 * upsert ignore-duplicates, 150'lik dilimler. tasks_assignments'ta
 * lig_grubu kolonu canlıda yoksa (PGRST204) kolon bir kez düşürülür ve
 * sonraki dilimlerde hiç gönderilmez.
 */
async function idlerleGeriYukle(
  supabase: SunucuIstemcisi,
  tablo: "tasks_assignments" | "match_results",
  satirlar: Record<string, unknown>[]
): Promise<{ yuklenen: number; hata: string | null }> {
  let kolonDusuruldu = false;
  let yuklenen = 0;
  for (let i = 0; i < satirlar.length; i += 150) {
    const ham = satirlar.slice(i, i + 150).map((r) => {
      const k = { ...r };
      if (kolonDusuruldu) delete k.lig_grubu;
      return k;
    });
    let sonuc = await supabase
      .from(tablo)
      .upsert(ham as never, { onConflict: "id", ignoreDuplicates: true })
      .select("id");
    const hata = sonuc.error;
    const kolonHatasi =
      !!hata &&
      ((hata as { code?: string }).code === "PGRST204" ||
        /lig_grubu/.test(hata.message || ""));
    if (hata && kolonHatasi && !kolonDusuruldu) {
      kolonDusuruldu = true;
      console.error(
        "sifirla: lig_grubu kolonu canlıda yok — kolon düşürülüp tek retry",
        { mesaj: hata.message?.slice(0, 200) }
      );
      sonuc = await supabase
        .from(tablo)
        .upsert(ham as never, { onConflict: "id", ignoreDuplicates: true })
        .select("id");
    }
    if (sonuc.error) {
      return {
        yuklenen,
        hata: `${tablo} (${Math.floor(i / 150) + 1}. dilim): ${sonuc.error.message}`,
      };
    }
    yuklenen += (sonuc.data || []).length;
  }
  return { yuklenen, hata: null };
}

async function corumfitSifirla(
  req: Request,
  govde: Record<string, unknown> | null,
  yetki: PersonelDogrulama
): Promise<Response> {
  const rol = adminMi(yetki);
  if (!rol.ok) {
    return NextResponse.json({ ok: false, error: rol.hata }, { status: rol.durum });
  }

  const limit = sinirla(`corumfit-sifirla:${istemciIp(req)}`, 1, 10 * 60 * 1000);
  if (!limit.izinli) {
    return sinirYaniti(
      limit,
      "Sıfırla ve yeniden aktar için çok fazla deneme yapıldı. Lütfen bekleyin."
    );
  }

  const url =
    typeof govde?.url === "string" && /^https?:\/\//i.test(govde.url.trim())
      ? govde.url.trim()
      : VARSAYILAN_URL;

  let supabase: SunucuIstemcisi;
  try {
    supabase = createServerSupabaseClient();
  } catch (e) {
    console.error(
      "sifirla: sunucu istemcisi kurulamadı",
      e instanceof Error ? e.message : e
    );
    return NextResponse.json(
      { ok: false, error: "Sunucu yapılandırması eksik." },
      { status: 503 }
    );
  }

  // 1) PRE-FLIGHT: kaynağa ulaşamıyorsan SİLME (mac-yenile ilkesi). Silme
  //    boşuna olmasın: sıfırlamanın anlamı zaten Corumfit'i baştan çekmek.
  const probeHtml = await sayfaCek(url);
  if (!probeHtml) {
    return NextResponse.json(
      {
        ok: false,
        kod: "kaynak_erisilemedi",
        error:
          `Corumfit kaynağına (${url}) ulaşılamadı; hiçbir şey silinmedi. ` +
          "Birkaç dakika sonra tekrar deneyin ya da normal senkronu kullanın.",
      },
      { status: 502 }
    );
  }

  // 2) YEDEK OKU — tam döküm, sayfalamalı. Okuma hatası → SİLME YOK.
  //    tasks_assignments'ta yalnız MAÇ satırları (etkinlikler korunur);
  //    tek-kulüp veritabanı olduğu için kulüp filtresi = maç tipi filtresi
  //    (mac-yedek/mac-geri-yukle ile aynı tanım). match_results baştan
  //    sonuca aittir, tümü bu kulübündür.
  const tasksDokum = await tamDokum(supabase, "tasks_assignments", true);
  if (tasksDokum.hata) {
    return NextResponse.json(
      {
        ok: false,
        error: `Maç satırları okunamadı: ${tasksDokum.hata} — hiçbir şey silinmedi.`,
      },
      { status: 500 }
    );
  }
  const sonucDokum = await tamDokum(supabase, "match_results", false);
  if (sonucDokum.hata) {
    return NextResponse.json(
      {
        ok: false,
        error: `Maç sonuçları okunamadı: ${sonucDokum.hata} — hiçbir şey silinmedi.`,
      },
      { status: 500 }
    );
  }

  // KAYNAK AYRIMI (19.12 kullanıcı: "elle eklediğim etkinlik ve maçlar
  // silinmesin, sadece corumfitten çekilenler silinsin"): corumfit insert'i
  // notes alanına "Corumfit senkronizasyonuyla eklendi…" yazar (ilk günden
  // beri — git geçmişi 9d6861f öncesi route'da da aynı metin). Bu imzayı
  // TAŞIMAYAN maç satırları elle (panelden) eklenmiştir ve ASLA silinmez.
  // match_results yalnız SİLİNECEK görevinin sonuçları için silinir
  // (maç_results.id == tasks_assignments.id ortak PK sözleşmesi).
  // Etkinlik satırları zaten maç-tipi filtresiyle dokunuş dışıydı; çift katman.
  const corumfitImzasi = "corumfit senkronizasyonuyla eklendi";
  const corumfitMi = (satir: Record<string, unknown>): boolean =>
    typeof satir.notes === "string" &&
    satir.notes.trim().toLocaleLowerCase("tr-TR").startsWith(corumfitImzasi);
  const silinecekTasks = tasksDokum.rows.filter(corumfitMi);
  const korunanTaskSayisi = tasksDokum.rows.length - silinecekTasks.length;
  const silinecekTaskIdler = new Set(silinecekTasks.map((r) => r.id));
  const silinecekSonuclar = sonucDokum.rows.filter((r) =>
    silinecekTaskIdler.has(r.id)
  );
  const korunanSonucSayisi = sonucDokum.rows.length - silinecekSonuclar.length;

  // 3) YEDEĞİ YAZ + DOĞRULA. Yazılamaz veya geri okunup doğrulanamazsa
  //    SİLME YOK (görevin fail-safe şartı: yedek ALINAMAZSA silinmez).
  //    club_settings.value TEXT deseni mac-yedek ile birebir aynı.
  const yedekGovde = JSON.stringify({
    opened_at: new Date().toISOString(),
    sebep: "corumfit sifirla + yeniden aktar",
    tasks_count: tasksDokum.rows.length,
    results_count: sonucDokum.rows.length,
    // Elle eklenenler silinmez ama YEDEKLERİ de bu dökümün içindedir —
    // panel düğmesi yanlışsa bile hiçbir satır bu anahtarsız kaybolmaz.
    korunan_tasks_count: korunanTaskSayisi,
    korunan_results_count: korunanSonucSayisi,
    tasks_rows: tasksDokum.rows,
    results_rows: sonucDokum.rows,
  });
  // ROTASYON: bir önceki sıfırlama yedeği _onceki'ye taşınır (mac-yedek
  // kalıbı; taşıma hatası yeni yedeği engellemez).
  const { data: eskiYedek } = await supabase
    .from("club_settings")
    .select("key, value, updated_at")
    .eq("key", SIFIRLA_YEDEK_ANAHTAR)
    .maybeSingle();
  if (eskiYedek?.value) {
    const { error: tasiHata } = await supabase
      .from("club_settings")
      .upsert(
        { key: SIFIRLA_YEDEK_ONCEKI_ANAHTAR, value: eskiYedek.value },
        { onConflict: "key" }
      );
    if (tasiHata) {
      console.error("sifirla: önceki yedek taşınamadı (yeni yedek yine yazılacak)", {
        mesaj: tasiHata.message?.slice(0, 200),
      });
    }
  }
  const { error: yedekYazmaHatasi } = await supabase
    .from("club_settings")
    .upsert(
      { key: SIFIRLA_YEDEK_ANAHTAR, value: yedekGovde },
      { onConflict: "key" }
    );
  if (yedekYazmaHatasi) {
    console.error("sifirla: yedek yazılamadı — iptal", {
      sqlstate: (yedekYazmaHatasi as { code?: string }).code || "bilinmeyen",
      mesaj: yedekYazmaHatasi.message?.slice(0, 200),
    });
    return NextResponse.json(
      {
        ok: false,
        error: `Yedek yazılamadı: ${yedekYazmaHatasi.message} — hiçbir şey silinmedi.`,
      },
      { status: 500 }
    );
  }
  // DOĞRULAMA: geri oku, parse et, satır sayıları tutuyor mu?
  const { data: dogrulama, error: dogrulamaOkumaHatasi } = await supabase
    .from("club_settings")
    .select("key, value")
    .eq("key", SIFIRLA_YEDEK_ANAHTAR)
    .maybeSingle();
  let yedekDogru = false;
  try {
    const p =
      typeof dogrulama?.value === "string"
        ? (JSON.parse(dogrulama.value) as Record<string, unknown>)
        : ((dogrulama?.value ?? null) as Record<string, unknown> | null);
    yedekDogru =
      !!p &&
      Array.isArray(p.tasks_rows) &&
      Array.isArray(p.results_rows) &&
      (p.tasks_rows as unknown[]).length === tasksDokum.rows.length &&
      (p.results_rows as unknown[]).length === sonucDokum.rows.length;
  } catch {
    yedekDogru = false;
  }
  if (dogrulamaOkumaHatasi || !yedekDogru) {
    console.error("sifirla: yedek doğrulanamadı — iptal", {
      mesaj: dogrulamaOkumaHatasi?.message?.slice(0, 200) || "içerik uyuşmuyor",
    });
    return NextResponse.json(
      {
        ok: false,
        error:
          "Yedek sunucuda doğrulanamadı (geri okuma/bütünlük kontrolü başarısız) — " +
          "hiçbir şey silinmedi. Lütfen tekrar deneyin.",
      },
      { status: 500 }
    );
  }
  const yedekBoyutKb = Math.round(
    Buffer.byteLength(yedekGovde, "utf8") / 1024
  );

  // 4) SİL — yalnız yedeği alınıp doğrulanmış id'ler (her dilimde WHERE
  //    şartı var; kulüpsüz/filtresiz delete yok). Önce match_results:
  //    match_id referansları tasks satırlarına baktığı için önce sonuçlar
  //    kalkarsa kısa süreli öksüz referans oluşmaz. Silme hatasında kalan
  //    kısım raporlanır; döküm 'corumfit_sifirla_yedek' + 'mac_yedek'te.
  // Elle eklenmiş maç veya bunların sonuçları silinmez (korunan* sayaçları
  // yanıtta raporlanır); silme kümesi yalnız corumfit imzalı satırlardır.
  const sonucSilme = await idlerleSil(
    supabase,
    "match_results",
    silinecekSonuclar.map((r) => r.id)
  );
  if (sonucSilme.hata) {
    return NextResponse.json(
      {
        ok: false,
        error:
          `Maç sonuçları silinemedi: ${sonucSilme.hata} — tasks_assignments'e ` +
          `dokunulmadı. Yedek '${SIFIRLA_YEDEK_ANAHTAR}' anahtarında (${sonucSilme.silinen} sonuç silinmişti).`,
      },
      { status: 500 }
    );
  }
  const tasksSilme = await idlerleSil(
    supabase,
    "tasks_assignments",
    silinecekTasks.map((r) => r.id)
  );
  if (tasksSilme.hata) {
    return NextResponse.json(
      {
        ok: false,
        error:
          `Maç satırları silinemedi: ${tasksSilme.hata} — yedek '${SIFIRLA_YEDEK_ANAHTAR}' ` +
          `anahtarında (${tasksSilme.silinen}/${silinecekTasks.length} maç satırı silinmişti; ` +
          "maç listesini '⛑️ Son Yedekten Geri Yükle' ile toparlayabilirsiniz).",
      },
      { status: 500 }
    );
  }

  // 5) TAM SENKRON — tüm ligler, tüm takımlar (mac-yenile ile aynı gerekçe:
  //    puan durumu lig genelinin tamamına muhtaç; yalnız-İkbal çekilirse
  //    temizlenen tablo eksik dolar).
  const senkron = await corumfitSenkronuCalistir({
    url,
    tumLiglerIsteniyor: true,
    sadeceIkbal: false,
    supabase,
  });

  // 6) ÇÖKÜŞ KURTARMASI: senkron patlarsa ya da (kaynak ölü çıktığı hâlde
  //    "başarılı" dönüp) tek satır bile eklenmezse sildiğimizi ORİJİNAL
  //    id'lerle geri yazarız — iki tablo birlikte. (mac-yenile ilkesi:
  //    corumfitSenkronuCalistir ok:true döndürdüğünde yazma başlamıştır;
  //    ok:false yollarının hiçbiri tek satır bile eklemez, geri yükleme
  //    çakışma yaratmaz.)
  const kurtarmaGerekli =
    !senkron.ok || (tasksSilme.silinen > 0 && senkron.insertedCount === 0);
  if (kurtarmaGerekli) {
    const geriTasks = await idlerleGeriYukle(
      supabase,
      "tasks_assignments",
      silinecekTasks
    );
    const geriSonuc = await idlerleGeriYukle(
      supabase,
      "match_results",
      silinecekSonuclar
    );
    return NextResponse.json(
      {
        ok: false,
        kod: "senkron_basarisiz_geri_yuklendi",
        error:
          `${!senkron.ok ? senkron.error : "Kaynak yanıt verdi ama tek satır eklenemedi"} — ` +
          `silinen ${tasksSilme.silinen} maç satırının ${geriTasks.yuklenen} tanesi ve ` +
          `${sonucSilme.silinen} sonuç satırının ${geriSonuc.yuklenen} tanesi ANLIK GÖRÜNTÜDEN ` +
          `geri yüklendi${geriTasks.hata || geriSonuc.hata ? ` (uyarı: ${[geriTasks.hata, geriSonuc.hata].filter(Boolean).join(" | ")})` : ""}. ` +
          `Tam döküm ayrıca '${SIFIRLA_YEDEK_ANAHTAR}' anahtarında duruyor.`,
      },
      { status: 502 }
    );
  }

  const mesaj =
    `Sıfırlandı ve yeniden aktarıldı: yedek ${tasksDokum.rows.length} maç + ` +
    `${sonucDokum.rows.length} sonuç satırı '${SIFIRLA_YEDEK_ANAHTAR}'de ` +
    `(~${yedekBoyutKb} KB), silinen ${tasksSilme.silinen} maç + ${sonucSilme.silinen} sonuç, ` +
    `elle eklenen ${korunanTaskSayisi} maç + ${korunanSonucSayisi} sonuç KORUNDU, ` +
    `baştan aktarılan ${senkron.insertedCount} yeni maç${senkron.updated > 0 ? `, ${senkron.updated} skor` : ""}.`;

  return NextResponse.json({
    ok: true,
    islem: "sifirla",
    yedek: {
      tasks_assignments: tasksDokum.rows.length,
      match_results: sonucDokum.rows.length,
      korunan_tasks: korunanTaskSayisi,
      korunan_results: korunanSonucSayisi,
      boyut_kb: yedekBoyutKb,
    },
    yedek_anahtari: SIFIRLA_YEDEK_ANAHTAR,
    silinen: {
      tasks_assignments: tasksSilme.silinen,
      match_results: sonucSilme.silinen,
    },
    korunan: {
      tasks_assignments: korunanTaskSayisi,
      match_results: korunanSonucSayisi,
    },
    eklenen: senkron.insertedCount,
    guncellenen: senkron.updated,
    atlanan: senkron.skipped,
    senkron_mesaji: senkron.message,
    mesaj,
  });
}
