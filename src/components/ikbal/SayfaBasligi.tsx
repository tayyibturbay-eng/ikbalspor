import type { ReactNode } from "react";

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
      <div className="relative z-10 max-w-7xl mx-auto flex flex-col lg:flex-row lg:items-center lg:justify-between gap-6">
        <div className="space-y-3 max-w-3xl">
          <span className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-white/10 border border-white/20 text-[11px] font-extrabold uppercase tracking-wider text-white/85">
            <span
              aria-hidden="true"
              className="w-2 h-2 rounded-full bg-[var(--brand-red)]"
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
