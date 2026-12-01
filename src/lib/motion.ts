import type { Transition, Variants } from "framer-motion";

export const EASE = {
  yumusak: [0.32, 0.72, 0, 1] as const,
  posta: [0.16, 1, 0.3, 1] as const,
  veda: [0.4, 0, 0.2, 1] as const,
  manyetik: [0.22, 1, 0.36, 1] as const,
};

export const SPRING = {
  yumusak: { type: "spring", stiffness: 220, damping: 26, mass: 0.9 },
  keskin: { type: "spring", stiffness: 360, damping: 32, mass: 0.75 },
  yay: { type: "spring", stiffness: 420, damping: 26, mass: 0.7 },
} satisfies Record<string, Transition>;

export const SAHNE: Variants = {
  initial: { opacity: 0, y: 16, scale: 0.995 },
  animate: {
    opacity: 1,
    y: 0,
    scale: 1,
    transition: { duration: 0.58, ease: EASE.posta },
  },
  exit: {
    opacity: 0,
    y: -10,
    transition: { duration: 0.2, ease: EASE.veda },
  },
};

export function sekmeGecis(yon: number): Variants {
  return {
    initial: { opacity: 0, x: yon * 36 },
    animate: {
      opacity: 1,
      x: 0,
      transition: { duration: 0.42, ease: EASE.yumusak },
    },
    exit: {
      opacity: 0,
      x: yon * -24,
      transition: { duration: 0.18, ease: EASE.veda },
    },
  };
}

export const VITRIN: Variants = {
  gizli: { opacity: 0, y: 20 },
  acik: {
    opacity: 1,
    y: 0,
    transition: { duration: 0.65, ease: EASE.posta },
  },
};

export const SIRA: Variants = {
  gizli: {},
  acik: {
    transition: { staggerChildren: 0.065, delayChildren: 0.04 },
  },
};

export const KART_HOVER = { y: -4, scale: 1.008 } as const;

export const VITRIN_PORT = {
  once: true,
  margin: "-56px 0px -28px 0px",
} as const;