import Link from "next/link";
import { SayfaBasligi } from "@/components/ikbal/SayfaBasligi";

export default function GizlilikPolitikasiPage() {
  return (
    <div className="space-y-8 tabular-nums">
      {/* 28.12: ortak SayfaBasligi (k-sahne bandı + breadcrumb) bu sayfada
          eksikti; diğer tüm halka açık sayfalarla aynı ritim (space-y-8). */}
      <SayfaBasligi
        rozet="Kurumsal — KVKK Bilgilendirmesi"
        baslik="Gizlilik ve KVKK"
        aciklama="Çorum İkbal Spor Kulübü gizlilik politikası ve 6698 sayılı Kanun kapsamındaki aydınlatma metni."
      />

      <section className="k-artik p-6 sm:p-8 space-y-6 max-w-4xl mx-auto">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[var(--border-subtle)]">
          <div>
            <span className="k-koz text-[10px] !text-[var(--brand-red-text)] block">
              6698 SAYILI KANUN KAPSAMINDA
            </span>
            {/* SayfaBasligi sayfanın tek h1'ini taşıyor — burası h2'ye
                indirildi (görsel sınıflar birebir aynı, erişilebilirlik). */}
            <h2 className="k-posta text-2xl sm:text-3xl text-[var(--text-primary)]">
              Gizlilik Politikası ve KVKK Aydınlatma Metni
            </h2>
          </div>
          <Link
            href="/"
            className="k-buton k-buton--hayalet !py-2 !px-3.5 !text-xs"
          >
            ← Ana Sayfa
          </Link>
        </div>

        <div className="space-y-4 text-xs sm:text-sm text-[var(--text-secondary)] leading-relaxed">
          <div className="space-y-1.5">
            <h2 className="text-base font-black text-[var(--text-primary)]">
              1. Veri Sorumlusu
            </h2>
            <p>
              İşbu aydınlatma metni, veri sorumlusu sıfatıyla hareket eden{" "}
              <strong className="text-[var(--text-primary)]">
                Çorum İkbal Spor Kulübü
              </strong>{" "}
              tarafından, 6698 sayılı Kişisel Verilerin Korunması Kanunu
              (&ldquo;KVKK&rdquo;) ve ilgili mevzuat uyarınca hazırlanmıştır.
            </p>
          </div>

          <div className="space-y-1.5">
            <h2 className="text-base font-black text-[var(--text-primary)]">
              2. İşlenen Kişisel Veriler ve Amaçları
            </h2>
            <p>
              Kulüp sitesi ve ön kayıt/başvuru süreçleri aracılığıyla
              paylaşılan sporcu ve veli/yasal temsilci ad-soyad, doğum tarihi,
              iletişim bilgileri, kategori/mevki ve başvuru notları; altyapı
              ve takım yerleştirme, antrenman ve müsabaka planlaması, lisans ve
              yoklama süreçlerinin yürütülmesi ile kulüp bilgilendirmelerinin
              sağlanması amaçlarıyla işlenir.
            </p>
          </div>

          <div className="space-y-1.5">
            <h2 className="text-base font-black text-[var(--text-primary)]">
              3. İlgili Kişinin Hakları (KVKK m. 11)
            </h2>
            <p>
              Kişisel verilerinizin işlenip işlenmediğini öğrenme, işlenmişse
              buna ilişkin bilgi talep etme, işlenme amacını öğrenme, eksik veya
              yanlış işlenmiş verilerin düzeltilmesini isteme ve KVKK&apos;da
              öngörülen şartlar çerçevesinde silinmesini veya yok edilmesini
              talep etme haklarına sahipsiniz.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}