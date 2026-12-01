"use client";

import React from "react";
import { usePathname } from "next/navigation";

export function KulupGenelKapsayici({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname() || "";
  const isIndependentPanel =
    pathname.startsWith("/yonetim") || pathname.startsWith("/sporcu");

  if (isIndependentPanel) {
    return <>{children}</>;
  }

  return (
    <div className="w-full max-w-7xl mx-auto px-4 sm:px-6 py-6 sm:py-8">
      {children}
    </div>
  );
}