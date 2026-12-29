import Link from "next/link";
import { SayfaBasligi } from "@/components/ikbal/SayfaBasligi";
import { ANDROID_APP_CONFIG } from "@/lib/app-release-config";

// Play Store bağlantısının tek kaynağı HomeView ile birebir aynı: lib/app-release-config.
// Yayın durumu buradan kopyalanmaz, aynı koşul okunur.
const playStoreCanli =
  ANDROID_APP_CONFIG.isPublished && Boolean(ANDROID_APP_CONFIG.playStoreUrl);

const OZELLIKLER = [
  {
    etiket: "Maç & Geri Sayım",
    baslik: "Sıradaki Maç & Geri Sayım",
    metin:
      "Sıradaki fikstür, rakip ve başlama saati; hemen altında maça kalan süre (\"3 gün 4 sa\"). Geri sayım yaklaşık 1 dakikada bir kendiliğinden tazelenir.",
  },
  {
    etiket: "Son Duyuru",
    baslik: "Son Duyuru",
    metin:
      "Kulübün en son herkese açık duyurusu ana ekranda durur; uygulamayı açmadan antrenman, sınav ve maç günü haberlerini tek bakışta görürsünüz.",
  },
  {
    etiket: "Refleks Ligi",
    baslik: "Refleks Ligi En İyi Skor",
    metin:
      "Refleks Kaleci oyununun haftalık tablosundan en iyi skor: haftanın zirvesindeki puan, uygulama açmadan cebinizde.",
  },
] as const;

const KURULUM_ADIMLARI = [
  "Ana ekranda boş bir alanı parmağınızla basılı tutun.",
  "Açılan menüden \"Widget'lar\"a dokunun (bazı Android sürümlerinde \"Ana ekran öğeleri\" olarak geçebilir).",
  "Listeden ya da arama kutusundan \"İkbal Spor\"u bulun.",
  "2×2 boyutundaki widget'ı basılı tutup ana ekrana sürükleyin; bıraktığınız yerde yerine oturur.",
] as const;

export default function WidgetPage() {
  return (
    <div className="space-y-8 tabular-nums">
      <SayfaBasligi
        rozet="Mobil • Ana Ekran Aracı"
        baslik="Widget"
        aciklama="Çorum İkbal Spor Android widget'ı: telefonunuzun ana ekranına yerleştirirsiniz; uygulama açmadan sıradaki maça kalan süreyi, son duyuruyu ve Refleks Ligi'nin haftanın en iyi skorunu görürsünüz."
      />

      {/* Tanıtım */}
      <section className="k-artik p-6 sm:p-8 max-w-4xl mx-auto space-y-2.5">
        <span className="k-koz text-[10px] !text-[var(--brand-red-text)] block">
          ANDROID ANA EKRAN ARACI
        </span>
        <p className="k-govde text-xs sm:text-sm">
          Widget, kulübün resmî Android uygulamasıyla birlikte gelen küçük bir
          ana ekran aracıdır. Parmağınızı ana ekranda basılı tutup{" "}
          <strong className="text-[var(--text-primary)]">
            2×2 boyutundaki İkbal Spor kutusunu
          </strong>{" "}
          sürüklediğinizde, telefonunuzun kilit ekranının hemen ardından gelen
          ilk yüzeyde yaşar. Veriler ikbalspor.com'un herkese açık
          yayınlarından gelir; giriş yapmanıza gerek yoktur.
        </p>
      </section>

      {/* Üç özellik kartı */}
      <section className="max-w-4xl mx-auto">
        <span className="k-koz text-[10px] block mb-3">NELER GÖSTERİR?</span>
        <div className="grid gap-4 sm:grid-cols-3">
          {OZELLIKLER.map((ozellik) => (
            <div
              key={ozellik.etiket}
              className="k-artik--yumusuk rounded-2xl border p-5 space-y-2.5"
            >
              <span className="k-etiket k-etiket--lacivert">
                {ozellik.etiket}
              </span>
              <h2 className="k-posta text-base text-[var(--text-primary)]">
                {ozellik.baslik}
              </h2>
              <p className="k-govde text-xs">{ozellik.metin}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Sahte ekran görüntüsü değil — div'lerle çizili sade önizleme.
          29.12: önizleme düz beyaz kartın üstünden indirildi, kulübün kendi
          lacivert sahnesinde yüzüyor (santra dokusu + tek kehribar göz) —
          koyu widget mock'ü koyu sahnede kontrast kaybetmesin diye mock'ün
          zemini stage-panel-bg'de kaldı, etrafına ince ışık halkası döndü. */}
      <section className="k-sahne rounded-3xl text-white p-6 sm:p-10 max-w-4xl mx-auto border border-white/10">
        <span aria-hidden="true" className="k-santra-doku" />
        <span
          aria-hidden="true"
          className="k-nefes pointer-events-none absolute -top-10 right-1/4 w-72 h-52 rounded-full bg-amber-300/10 blur-3xl"
        />
        <figure className="relative z-10 flex flex-col items-center gap-5">
          <figcaption className="text-center space-y-1">
            <span className="k-koz text-[10px] block !text-amber-200/90">
              ANA EKRANDA NASIL GÖRÜNÜR
            </span>
            <span className="block text-[11px] font-bold text-slate-300">
              Gerçek görünümün sadeleştirilmiş önizlemesi — veriler örnektir.
            </span>
          </figcaption>
          <div
            role="img"
            aria-label="Önizleme widget: sıradaki maç İkbal Spor ile Rakip Takım, Pazar 14:00, geri sayım 3 gün 4 saat; altında son duyuru ve Refleks Ligi haftanın en iyi skoru 1.240 puan."
            className="w-full max-w-[300px] rounded-[28px] border border-white/15 bg-[var(--stage-panel-bg)] p-4 pt-3.5 text-white shadow-2xl"
          >
            {/* Altın üst kural */}
            <span
              aria-hidden="true"
              className="mb-3 block h-[3px] w-10 rounded-full bg-[var(--brand-amber)]"
            />
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-black uppercase tracking-wider text-white/85">
                Çorum İkbal Spor
              </span>
              <span className="rounded-full border border-white/15 bg-white/10 px-2 py-0.5 text-[9px] font-extrabold text-white/70">
                2×2
              </span>
            </div>

            <div className="mt-3 rounded-2xl border border-white/10 bg-white/5 p-3">
              <div className="text-[8px] font-black uppercase tracking-[0.14em] text-white/55">
                Sıradaki Maç
              </div>
              <div className="mt-1.5 flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate text-xs font-black">
                  İkbal Spor
                </span>
                <span
                  aria-hidden="true"
                  className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--brand-red)] text-[8px] font-black"
                >
                  VS
                </span>
                <span className="min-w-0 flex-1 truncate text-right text-xs font-black">
                  Rakip Takım
                </span>
              </div>
              <div className="mt-2 flex items-center justify-between gap-2">
                <span className="text-[10px] font-bold text-white/65">
                  Pazar • 14:00
                </span>
                <span className="rounded-lg border border-amber-300/40 bg-[var(--stage-badge-beta-bg)] px-2 py-0.5 text-[10px] font-black text-amber-300">
                  3 gün 4 sa
                </span>
              </div>
            </div>

            <div className="mt-2.5 rounded-2xl border border-white/10 bg-white/5 p-3">
              <div className="text-[8px] font-black uppercase tracking-[0.14em] text-white/55">
                Son Duyuru
              </div>
              <p className="mt-1 truncate text-[10px] font-bold leading-snug text-white/85">
                Altyapı antrenman programı güncellendi
              </p>
            </div>

            <div className="mt-2.5 flex items-center justify-between gap-2 rounded-2xl border border-white/10 bg-white/5 p-3">
              <div className="min-w-0 text-[8px] font-black uppercase tracking-[0.14em] text-white/55">
                Refleks Ligi • Haftanın En İyisi
              </div>
              <span className="shrink-0 text-[10px] font-black text-amber-300">
                1.240 puan
              </span>
            </div>
          </div>
        </figure>
      </section>

      {/* Kurulum + dürüst notlar */}
      <section className="k-artik p-6 sm:p-8 max-w-4xl mx-auto space-y-5">
        <div className="space-y-1.5">
          <span className="k-koz text-[10px] !text-[var(--brand-red-text)] block">
            ADIM ADIM KURULUM • ANDROID
          </span>
          <h2 className="k-posta text-xl sm:text-2xl text-[var(--text-primary)]">
            Widget&apos;ı ana ekrana ekleyin
          </h2>
        </div>

        <ol className="space-y-3">
          {KURULUM_ADIMLARI.map((adim, i) => (
            <li key={adim} className="flex items-start gap-3">
              <span className="mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--brand-red)] text-[11px] font-black text-white">
                {i + 1}
              </span>
              <span className="text-xs sm:text-sm font-bold leading-relaxed text-[var(--text-secondary)]">
                {adim}
              </span>
            </li>
          ))}
        </ol>

        <div className="k-artik--yumusuk rounded-2xl border p-5 space-y-2.5">
          <span className="k-etiket k-etiket--bilgi">NASIL ÇALIŞIR • KVKK</span>
          <ul className="space-y-2 text-xs sm:text-sm leading-relaxed text-[var(--text-secondary)]">
            <li>
              Geri sayım yaklaşık 1 dakikada bir kendiliğinden tazelenir.
            </li>
            <li>
              İnternet bağlantısı olmadığında widget en son bilinen maç,
              duyuru ve skor bilgilerini göstermeye devam eder (cache-first).
            </li>
            <li>
              Widget yalnızca kulübün{" "}
              <strong className="text-[var(--text-primary)]">
                HERKESE AÇIK
              </strong>{" "}
              bilgilerini gösterir: fikstür, skor, duyuru ve Refleks Ligi
              puanları. Kişisel veriniz widget&apos;ta görünmez; normal
              herkese açık veri okumaları dışında cihazınızdan dışarı veri
              çıkmaz.{" "}
              <Link
                href="/gizlilik-politikasi"
                className="k-altcizgi font-black text-[var(--text-primary)]"
              >
                Gizlilik ve KVKK aydınlatma metni
              </Link>
              .
            </li>
          </ul>
        </div>

        <div className="k-artik--yumusuk rounded-2xl border p-5 space-y-1.5">
          <span className="k-koz text-[10px] block">iOS</span>
          <p className="text-xs sm:text-sm font-bold leading-relaxed text-[var(--text-secondary)]">
            iOS widget&apos;ı planlanan yüzeylerde — geldiğinde bu sayfada
            duyurulacak.
          </p>
        </div>
      </section>

      {/* CTA — Play bağlantısı tek kaynaktan (ANDROID_APP_CONFIG) */}
      <section className="k-artik p-6 sm:p-8 max-w-4xl mx-auto text-center space-y-4">
        <span className="k-koz text-[10px] block">TELEFONA KURUN</span>
        <div className="flex justify-center">
          {playStoreCanli ? (
            <Link
              href={ANDROID_APP_CONFIG.playStoreUrl}
              target="_blank"
              rel="noreferrer"
              className="k-buton k-buton--kirmizi"
            >
              {ANDROID_APP_CONFIG.buttonLabel}
            </Link>
          ) : (
            <button type="button" disabled className="k-buton k-buton--kirmizi">
              {ANDROID_APP_CONFIG.buttonLabel}
            </button>
          )}
        </div>
        {!playStoreCanli && (
          <p className="mx-auto max-w-md text-[11px] font-bold leading-relaxed text-[var(--text-muted)]">
            {ANDROID_APP_CONFIG.comingSoonNotice}
          </p>
        )}
      </section>
    </div>
  );
}
