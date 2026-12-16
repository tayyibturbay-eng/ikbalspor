"use client";

import React from "react";
import Image from "next/image";
import { motion, useReducedMotion } from "framer-motion";
import { EASE } from "@/lib/motion";

interface SayfaBasligiProps {
  rozet: string;
  baslik: string;
  aciklama?: string;
  sagIcerik?: React.ReactNode;
}

export function SayfaBasligi({
  rozet,
  baslik,
  aciklama,
  sagIcerik,
}: SayfaBasligiProps) {
  const azaltilmis = useReducedMotion();

  return (
    <section className="k-sahne text-white py-10 sm:py-14 px-5 sm:px-7 rounded-3xl border-b-4 border-[var(--brand-red)] shadow-lg">
      {/* Filigran arma — dekoratif */}
      <Image
        src="/logo-square.png"
        alt=""
        aria-hidden="true"
        width={288}
        height={288}
        sizes="(min-width: 640px) 288px, 208px"
        className="pointer-events-none absolute -right-6 -bottom-12 w-52 sm:w-72 h-auto opacity-[0.07] select-none rotate-[-8deg]"
      />
      {/* Yumuşak ışık gözü — dekoratif */}
      <span
        aria-hidden="true"
        className="k-nefes pointer-events-none absolute -top-20 -left-16 w-72 h-72 rounded-full bg-amber-300/12 blur-3xl"
        style={{ "--nefes-sure": "11s" } as React.CSSProperties}
      />

      <div className="relative z-10 max-w-7xl mx-auto flex flex-col lg:flex-row lg:items-center lg:justify-between gap-6">
        <motion.div
          initial={azaltilmis ? false : { opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.55, ease: EASE.posta }}
          className="space-y-3 max-w-3xl"
        >
          <span className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-white/10 border border-amber-300/35 text-[11px] font-extrabold uppercase tracking-wider text-amber-200">
            <span
              aria-hidden="true"
              className="w-2 h-2 rounded-full bg-amber-300"
            />
            {rozet}
          </span>

          <h1 className="k-perde">
            <span
              className="k-posta text-3xl sm:text-5xl text-white"
              style={
                {
                  "--perde-gecikme": azaltilmis ? "0s" : "0.08s",
                } as React.CSSProperties
              }
            >
              {baslik}
            </span>
          </h1>

          {aciklama && (
            <motion.p
              initial={azaltilmis ? false : { opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5, ease: EASE.posta, delay: 0.18 }}
              className="text-xs sm:text-sm text-slate-100/95 leading-relaxed max-w-2xl"
            >
              {aciklama}
            </motion.p>
          )}
        </motion.div>

        {sagIcerik && <div className="shrink-0">{sagIcerik}</div>}
      </div>
    </section>
  );
}
