import Link from "next/link";
import Image from "next/image";

const BOLUMLER = [
  { label: "ANA SAYFA", href: "/" },
  { label: "KULÜBÜMÜZ", href: "/kulubumuz" },
  { label: "BİLDİRİMLER", href: "/bildirimler" },
  { label: "MAÇ MERKEZİ", href: "/mac-merkezi" },
  { label: "MEDYA", href: "/medya" },
  { label: "İLETİŞİM", href: "/iletisim" },
] as const;

/**
 * 404 (28.12): sabit koyu hex'ler yerine tema token'ları — sayfa (genel)
 * layout'unun DIŞINDA (Navbar/Footer yok; bu yapı bilinçli, eklenmeyecek).
 * Koyu temada eskisine çok yakın koyu bir zemin, açık temada artık sitenin
 * kendi açık yüzeylerini kullanır; metin ve kenarlık renkleri tema
 * token'ları üzerinden her iki temada da okunur. Logo dairesi --brand-navy (tema
 * sabiti) ve dev "404" kırmızısı (text-red-500, büyük yazı kontrastını
 * açık temada da sağlar) eskisiyle birebir aynı kalır.
 */
export default function NotFound() {
  return (
    <main className="relative min-h-screen overflow-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)] flex flex-col items-center justify-center px-4 py-14">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-35"
        style={{
          backgroundImage:
            "repeating-linear-gradient(135deg, rgba(255,255,255,0.04) 0px, rgba(255,255,255,0.04) 2px, transparent 2px, transparent 14px)",
        }}
      />
      <div className="relative z-10 w-full max-w-2xl flex flex-col items-center text-center">
        <div className="mb-6 h-24 w-24 rounded-full border-2 border-amber-400/50 bg-[var(--brand-navy)] p-2 shadow-xl shadow-black/50 flex items-center justify-center overflow-hidden">
          <Image
            src="/logo-square.png"
            alt="Çorum İkbal Spor Kulübü Arması"
            width={88}
            height={88}
            sizes="88px"
            priority
            className="h-full w-full object-contain rounded-full"
          />
        </div>

        <p className="text-6xl sm:text-7xl font-black tracking-tight text-red-500 leading-none">
          404
        </p>

        <h1 className="mt-4 text-xl sm:text-3xl font-extrabold tracking-[0.12em] uppercase text-[var(--text-primary)]">
          BU SAYFA SAHADA DEĞİL
        </h1>

        <p className="mt-3 max-w-md text-sm sm:text-base text-[var(--text-secondary)] leading-relaxed">
          Aradığın sayfa taşınmış ya da hiç var olmamış olabilir. Aşağıdan
          devam edebilirsin.
        </p>

        <div className="mt-8 w-full max-w-xl">
          <p className="mb-3 text-[11px] font-bold tracking-[0.22em] uppercase text-[var(--text-muted)]">
            BÖLÜMLER
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-left">
            {BOLUMLER.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className="group flex items-center justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3.5 text-xs sm:text-sm font-bold tracking-[0.12em] text-[var(--text-primary)] transition hover:border-amber-400/60 hover:bg-[var(--bg-subtle)]"
              >
                <span>{item.label}</span>
                <span className="text-[var(--text-muted)] transition-transform group-hover:translate-x-1 group-hover:text-amber-300">
                  →
                </span>
              </Link>
            ))}
          </div>
        </div>
      </div>
    </main>
  );
}