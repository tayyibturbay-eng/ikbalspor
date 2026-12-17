"use client";

import Image from "next/image";
import type { ImgHTMLAttributes } from "react";

/**
 * next/image sarmalayıcısı.
 *
 * next/image, remotePatterns'te OLMAYAN bir host'a 400 döner. Medya akışı ve
 * duyuru görselleri gibi URL'ler serbest metinden kazındığı için her host
 * olabilir; data:/blob: (canvas önizlemeleri) hiç optimize edilemez.
 * Bu yüzden: yerel yol + izinli host → next/image (CLS/lazy kazanımı),
 * diğer her şey → ham <img> (eski davranış, bozulma yok).
 *
 * İzin listesi next.config.ts images.remotePatterns ile AYNI tutulmalı.
 */
const ALLOWED_HOSTS = /(^|\.)supabase\.co$|^www\.ikbalspor\.com$|^ikbalspor\.com$/i;

export function isOptimizableImageSrc(src: string): boolean {
  if (!src) return false;
  if (src.startsWith("/")) return true;
  if (!/^https?:\/\//i.test(src)) return false; // data:, blob:, tel:…
  try {
    const host = new URL(src).hostname;
    return ALLOWED_HOSTS.test(host);
  } catch {
    return false;
  }
}

export interface SmartImageProps
  extends Omit<ImgHTMLAttributes<HTMLImageElement>, "src" | "width" | "height"> {
  src: string;
  alt: string;
  width: number;
  height: number;
  priority?: boolean;
  sizes?: string;
}

export default function SmartImage({
  src,
  alt,
  width,
  height,
  priority,
  sizes,
  loading,
  ...rest
}: SmartImageProps) {
  if (!isOptimizableImageSrc(src)) {
    // İzinli olmayan host / data: URI → optimize hattına sokma, ham bırak.
    // Ham <img> varsayılanı eager'dir; bilinçli lazy + async decode verilir.
    return (
      <img
        src={src}
        alt={alt}
        width={width}
        height={height}
        loading={loading ?? "lazy"}
        decoding="async"
        {...rest}
      />
    );
  }
  return (
    <Image
      src={src}
      alt={alt}
      width={width}
      height={height}
      priority={priority}
      sizes={sizes}
      loading={loading}
      {...rest}
    />
  );
}
