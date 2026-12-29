import type { ReactNode } from "react";
import Link from "next/link";

interface SayfaBasligiProps {
  rozet: string;
  baslik: string;
  aciklama?: string;
  sagIcerik?: ReactNode;
}

export function SayfaBasligi({
  rozet,
  baslik,
  aciklama,
  sagIcerik,
}: SayfaBasligiProps) {
  return (
    <section className="k-sahne text-white py-10 sm:py-14 px-5 sm:px-7 rounded-3xl border-b-4 border-[var(--brand-red)] shadow-lg">
      {/* 29.12: hero ile aynı saha dili — sağda santra çemberi + orta çizgi.
          Tek bileşen olduğu için tüm genel alt sayfalar (Maç
          Merkezi, Kulübümüz, Medya, İletişim, Sponsorluk, Başvuru…) bedava
          kazanır. */}
      <span aria-hidden="true" className="k-santra-doku" />
      <div className="relative z-10 max-w-7xl mx-auto flex flex-col lg:flex-row lg:items-center lg:justify-between gap-6">
        <div className="space-y-3 max-w-3xl">
          {/* 18.12 (kullanıcı: "Anasayfa / Maç Merkezi yazısı iyi olmuş, bütün
              sayfalara ekle") — kilit nokta bu bileşende: her SayfaBasligi
              artık ekmek kırıntısını otomatik basar. */}
          <nav
            aria-label="İçinde bulunulan sayfa"
            className="flex items-center gap-2 text-[11px] font-bold text-white/60"
          >
            <Link href="/" className="transition-colors hover:text-white">
              Anasayfa
            </Link>
            <span aria-hidden="true">/</span>
            <span className="font-extrabold text-white">{baslik}</span>
          </nav>

          <span className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-white/10 border border-white/20 text-[11px] font-extrabold uppercase tracking-wider text-white/85">
            {/* 29.12 (kullanıcı: renkli nokta "yapay zeka işi" duruyor) — canlı
                yayın klişesi gitti, yerine kulübün altın çizgisi geldi. */}
            <span
              aria-hidden="true"
              className="w-3 h-0.5 rounded-full bg-amber-300/80"
            />
            {rozet}
          </span>

          <h1 className="k-perde">
            <span className="k-posta text-3xl sm:text-5xl text-white">
              {baslik}
            </span>
          </h1>

          {aciklama && (
            <p className="text-xs sm:text-sm text-slate-100/95 leading-relaxed max-w-2xl">
              {aciklama}
            </p>
          )}
        </div>

        {sagIcerik && <div className="shrink-0">{sagIcerik}</div>}
      </div>
    </section>
  );
}
