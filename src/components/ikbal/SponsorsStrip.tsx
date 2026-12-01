"use client";

import React from "react";
import Link from "next/link";

export function SponsorsStrip() {
  return (
    <section className="k-artik p-6 sm:p-8 space-y-6 border-t-4 border-t-[var(--brand-red)]">
      <div className="space-y-1.5">
        <span className="k-koz text-[10px] !text-[var(--brand-red)] block">
          KULÜP İŞBİRLİKLERİ
        </span>
        <h2 className="k-posta text-xl sm:text-2xl text-[var(--text-primary)]">
          Sponsorluk Paketleri &amp; İletişim
        </h2>
        <p className="text-xs sm:text-sm text-[var(--text-secondary)] max-w-2xl leading-relaxed">
          Altyapıdan A takıma uzanan gelişim yolculuğumuzda Çorum İkbal Spor
          Kulübü&apos;ne destek olan ve marka görünürlüğü sağlayan iş ortakları.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-strong)] p-5 space-y-2">
          <div className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--brand-red)]">
            Resmi Sponsorluk E-Postası
          </div>
          <div className="text-sm sm:text-base font-black text-[#02274c] dark:text-amber-200 break-all">
            sponsorluk@ikbalspor.com
          </div>
          <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
            Forma, tesis, maç günü ve altyapı sponsorluk paketleri için
            doğrudan iletişime geçebilirsiniz.
          </p>
        </div>

        <div className="rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-strong)] p-5 flex flex-col justify-between gap-3">
          <div className="space-y-1.5">
            <div className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--brand-ink)]">
              İletişim &amp; Başvuru
            </div>
            <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
              Sponsorluk taleplerinizi iletişim sayfamızdaki form üzerinden
              hızlıca iletebilirsiniz.
            </p>
          </div>
          <div>
            <Link
              href="/iletisim"
              className="k-buton k-buton--lacivert !py-2 !px-4 !text-xs inline-flex"
            >
              İletişim Sayfasına Git →
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}