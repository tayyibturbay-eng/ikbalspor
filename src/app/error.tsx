"use client";

import React from "react";

/**
 * Hata sınırları (17.12 denetimi): daha önce hiçbir error.tsx yoktu —
 * hydration/render'da atılan tek hata tüm sayfayı beyaza çevirebiliyordu.
 * Bu dosya route segment'lerindeki hataları karşılar; sade tutulur
 * (framer-motion/veri bağımlılığı yok — hâli hazırda bozuk bir ağaçta çalışacak).
 */
export default function HataEkrani({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  React.useEffect(() => {
    // Digest, Vercel log'larında hatanın karşılığını bulmak için yeterli kimlik.
    console.error("Uygulama hatası:", error.digest, error.message);
  }, [error]);

  return (
    <div className="min-h-[60vh] flex flex-col items-center justify-center gap-4 px-5 text-center">
      <div className="text-[10px] font-black uppercase tracking-wider text-[var(--brand-red-text)]">
        Çorum İkbal Spor Kulübü
      </div>
      <h1 className="text-2xl sm:text-3xl font-black text-[var(--text-primary)]">
        OYUN DURDU
      </h1>
      <p className="max-w-md text-sm font-semibold text-[var(--text-secondary)]">
        Bir şeyler ters gitti. Maç devam ediyor — sayfayı yenile ya da ana
        sayfadan devam et. Sorun sürerse kulüp yönetimine haber ver.
      </p>
      <div className="flex flex-wrap items-center justify-center gap-2">
        <button
          type="button"
          onClick={reset}
          className="px-5 py-2.5 rounded-xl bg-[var(--brand-navy)] hover:bg-[var(--brand-navy-hover)] active:scale-[0.98] text-white text-xs font-extrabold cursor-pointer transition-[background-color,transform]"
        >
          Yeniden dene
        </button>
        <a
          href="/"
          className="px-5 py-2.5 rounded-xl border border-[var(--border-strong)] hover:border-[var(--brand-ink)] text-[var(--text-primary)] text-xs font-extrabold transition-colors"
        >
          Ana sayfaya dön
        </a>
      </div>
    </div>
  );
}
