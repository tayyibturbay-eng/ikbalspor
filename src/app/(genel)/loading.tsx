import React from "react";

/**
 * (genel) grubunun bekleme kabuğu (28.12): Navbar/Footer layout'ta zaten
 * çizili; burası yalnız <main> içindeki içeriğin askıda olduğu an görünür.
 * k-artik + k-iskelet deseni — hero + şerit + kart ızgarası silüeti, böylece
 * gerçek içerik geldiğinde yerleşim sıçramaz.
 */
export default function GenelLoading() {
  return (
    <div className="space-y-6" aria-busy="true" aria-live="polite">
      <div className="k-iskelet h-56 sm:h-72 w-full !rounded-3xl" aria-hidden="true" />
      <div className="k-iskelet h-8 w-full !rounded-xl" aria-hidden="true" />
      <div className="k-artik overflow-hidden">
        <div className="grid grid-cols-2 lg:grid-cols-4 divide-x divide-y lg:divide-y-0 divide-[var(--border-subtle)]">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="p-5 sm:p-7 space-y-3">
              <div className="k-iskelet h-3 w-20 !rounded-md" aria-hidden="true" />
              <div className="k-iskelet h-10 w-24 !rounded-[10px]" aria-hidden="true" />
            </div>
          ))}
        </div>
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="k-artik p-6 space-y-3">
          <div className="k-iskelet h-6 w-48 !rounded-lg" aria-hidden="true" />
          <div className="k-iskelet h-20 w-full !rounded-2xl" aria-hidden="true" />
          <div className="k-iskelet h-20 w-full !rounded-2xl" aria-hidden="true" />
        </div>
        <div className="k-artik p-6 space-y-3">
          <div className="k-iskelet h-6 w-40 !rounded-lg" aria-hidden="true" />
          <div className="grid grid-cols-2 gap-3">
            <div className="k-iskelet h-24 w-full !rounded-2xl" aria-hidden="true" />
            <div className="k-iskelet h-24 w-full !rounded-2xl" aria-hidden="true" />
          </div>
        </div>
      </div>
    </div>
  );
}
