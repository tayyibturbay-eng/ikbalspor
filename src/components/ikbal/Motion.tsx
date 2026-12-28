"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  animate,
  motion,
  useInView,
  useMotionValue,
  useReducedMotion,
  useScroll,
  useTransform,
} from "framer-motion";
import { EASE, SIRA, SPRING, VITRIN } from "@/lib/motion";

/* KaydirmaCubugu (18.12): framer `useScroll`+`useSpring` yerine saf CSS
   scroll-driven animation — layout.tsx'te `.k-scroll-ilerleme` span'ı.
   framer artık layout bundle'ına girmiyor; hareket azaltmada CSS kapatır. */

export function Vitrin({
  children,
  className,
  delay = 0,
  y = 12,
}: {
  children: React.ReactNode;
  className?: string;
  delay?: number;
  y?: number;
}) {
  const azaltilmis = useReducedMotion();
  if (azaltilmis) return <div className={className}>{children}</div>;
  return (
    <motion.div
      className={className}
      initial={{ opacity: 0.92, y }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.45, ease: EASE.posta, delay }}
    >
      {children}
    </motion.div>
  );
}

/**
 * Sıra: görünüme girince çocukları yay sırasıyla açan kurgu kabı.
 * Çocuklar SiraOgesi ise ve ebeveynin variant durumunu devralır.
 */
export function Sira({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  const azaltilmis = useReducedMotion();
  if (azaltilmis) return <div className={className}>{children}</div>;
  return (
    <motion.div
      className={className}
      variants={SIRA}
      initial="gizli"
      whileInView="acik"
      viewport={{ once: true, amount: 0.12 }}
    >
      {children}
    </motion.div>
  );
}

/**
 * Sıra öğesi: Sira içindeyse perde arkasından yayla doğar;
 * üzerine gelince hafifçe kalkar.
 */
export function SiraOgesi({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  const azaltilmis = useReducedMotion();
  if (azaltilmis) return <div className={className}>{children}</div>;
  return (
    <motion.div
      className={className}
      variants={VITRIN}
      whileHover={{ y: -2 }}
      transition={SPRING.keskin}
    >
      {children}
    </motion.div>
  );
}

export function BolumBasligi({
  koz,
  baslik,
  giris,
  saga,
  className,
}: {
  koz?: string;
  baslik: React.ReactNode;
  giris?: React.ReactNode;
  saga?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`flex flex-wrap items-end justify-between gap-x-6 gap-y-3 ${
        className ?? ""
      }`}
    >
      <div className="min-w-0 space-y-1.5">
        {koz ? <div className="k-koz text-koz">{koz}</div> : null}
        <h2 className="k-posta text-baslik text-[var(--text-primary)]">
          {baslik}
        </h2>
        {giris ? (
          <p className="k-govde text-giris max-w-2xl">{giris}</p>
        ) : null}
      </div>
      {saga ? <div className="shrink-0">{saga}</div> : null}
    </div>
  );
}

export function Iskelet({
  className,
  radius = 12,
}: {
  className?: string;
  radius?: number;
}) {
  return (
    <div
      className={`k-iskelet ${className ?? ""}`}
      style={{ borderRadius: radius }}
      aria-hidden="true"
    />
  );
}

export function Metrik({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return <div className={className}>{children}</div>;
}

/**
 * Sayaç: görünüme girince sayı 0'dan değerine yumuşakça sayar.
 * Azaltılmış hareket açıksa değeri doğrudan gösterir.
 */
export function Sayac({
  deger,
  sonEk = "",
  className,
}: {
  deger: number;
  sonEk?: string;
  className?: string;
}) {
  const ref = useRef<HTMLSpanElement | null>(null);
  const azaltilmis = useReducedMotion();
  const gorunur = useInView(ref, { once: true, margin: "-40px" });
  const mv = useMotionValue(0);
  const [goster, setGoster] = useState(azaltilmis ? deger : 0);

  useEffect(() => {
    if (azaltilmis || !gorunur) {
      setGoster(deger);
      return;
    }
    const kontrol = animate(mv, deger, {
      duration: 1.15,
      ease: EASE.posta,
    });
    const abonelik = mv.on("change", (v) => setGoster(Math.round(v)));
    return () => {
      kontrol.stop();
      abonelik();
    };
  }, [deger, gorunur, azaltilmis, mv]);

  return (
    <span ref={ref} className={`k-sayi ${className ?? ""}`}>
      {goster}
      {sonEk}
    </span>
  );
}

/**
 * Ölçek: bölüm görünüm merkezine doğru ilerlerken yumuşakça büyür.
 * Yalnızca transform kullanır — yerleşim kayması olmaz.
 */
export function Olcek({
  children,
  className,
  kucuk = 0.94,
  buyuk = 1,
}: {
  children: React.ReactNode;
  className?: string;
  kucuk?: number;
  buyuk?: number;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const azaltilmis = useReducedMotion();
  const { scrollYProgress } = useScroll({
    target: ref,
    offset: ["start end", "center center"],
  });
  const scale = useTransform(scrollYProgress, [0, 1], [kucuk, buyuk]);

  if (azaltilmis) {
    return (
      <div ref={ref} className={className}>
        {children}
      </div>
    );
  }

  return (
    <div ref={ref} className={className}>
      <motion.div style={{ scale }} className="h-full">
        {children}
      </motion.div>
    </div>
  );
}

/* Kayıt Bandı 28.12'de framer'sız KayitBandi.tsx modülüne taşındı (saf CSS
   marquee; framer bağı yalnız useReducedMotion'dı → matchMedia kancası).
   Buradan yeniden dışa aktarılıyor ki eski `@/components/ikbal/Motion`
   importları kırılmasın. */
export { KayitBandi } from "@/components/ikbal/KayitBandi";
