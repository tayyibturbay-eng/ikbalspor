"use client";

import React, { useSyncExternalStore } from "react";

/* 28.12 framer split: KayitBandi Motion.tsx'ten buraya taşındı. Bant zaten
   saf CSS marquee'ydi (k-kayit + k-parilti deseni); tek framer bağı
   useReducedMotion'dı ve o matchMedia ile birebir aynı işi yapan bağımsız
   bir kancayla değişti. Böylece layout'taki ClubFooter (→KayitBandi) artık
   framer-motion'ı tüm genel sayfalara taşımıyor (/kayit, /iletisim...).
   Motion.tsx uyumluluk için bu modülü yeniden dışa aktarıyor. */

let mq: MediaQueryList | null = null;
function hareketQuery(): MediaQueryList {
  if (!mq) mq = window.matchMedia("(prefers-reduced-motion: reduce)");
  return mq;
}

/** framer'sız prefers-reduced-motion okuyucusu (SSR'de false, değişince tazelenir). */
function useAzaltilmisHareket(): boolean {
  return useSyncExternalStore(
    (abone) => {
      const q = hareketQuery();
      q.addEventListener("change", abone);
      return () => q.removeEventListener("change", abone);
    },
    () => hareketQuery().matches,
    () => false
  );
}

/**
 * Kayıt Bandı: sonsuz kayan fuar şeridi; üzerine gelinir durur.
 * Azaltılmış harekette duruk ve sarılı liste olarak gösterilir.
 */
export function KayitBandi({
  ogeler,
  sure = 42,
  ariaLabel,
  className,
}: {
  ogeler: readonly string[];
  sure?: number;
  ariaLabel?: string;
  className?: string;
}) {
  const azaltilmis = useAzaltilmisHareket();

  if (azaltilmis) {
    return (
      <div
        aria-label={ariaLabel}
        className={`flex flex-wrap items-center justify-center gap-x-8 gap-y-2 ${
          className ?? ""
        }`}
      >
        {ogeler.map((o) => (
          <span key={o}>{o}</span>
        ))}
      </div>
    );
  }

  return (
    <div
      aria-label={ariaLabel}
      role="marquee"
      className={`k-kayit ${className ?? ""}`}
      style={{ "--kayit-sure": `${sure}s` } as React.CSSProperties}
    >
      <div className="k-kayit-iz">
        {[0, 1].map((kume) => (
          <div
            key={kume}
            aria-hidden={kume === 1 ? true : undefined}
            className="flex shrink-0 items-center gap-[var(--kayit-bosluk,3.5rem)]"
          >
            {ogeler.map((o) => (
              <span key={`${kume}-${o}`} className="shrink-0">
                {o}
              </span>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
