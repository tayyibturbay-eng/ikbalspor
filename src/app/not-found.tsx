import Link from "next/link";
import Image from "next/image";

const BOLUMLER = [
  { label: "ANA SAYFA", href: "/" },
  { label: "KULÜBÜMÜZ", href: "/kulubumuz" },
  { label: "BİLDİRİMLER", href: "/bildirimler" },
  { label: "FİKSTÜR", href: "/fikstur" },
  { label: "MEDYA", href: "/medya" },
  { label: "İLETİŞİM", href: "/iletisim" },
] as const;

export default function NotFound() {
  return (
    <main className="relative min-h-screen overflow-hidden bg-[#061121] text-white flex flex-col items-center justify-center px-4 py-14">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-35"
        style={{
          backgroundImage:
            "repeating-linear-gradient(135deg, rgba(255,255,255,0.04) 0px, rgba(255,255,255,0.04) 2px, transparent 2px, transparent 14px)",
        }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute top-1/3 left-1/2 -translate-x-1/2 -translate-y-1/2 h-72 w-72 rounded-full bg-red-600/15 blur-3xl"
      />

      <div className="relative z-10 w-full max-w-2xl flex flex-col items-center text-center">
        <div className="mb-6 h-24 w-24 rounded-full border-2 border-amber-400/50 bg-[#0b2545] p-2 shadow-xl shadow-black/50 flex items-center justify-center overflow-hidden">
          <Image
            src="/logo-square.png"
            alt="Çorum İkbal Spor Kulübü Arması"
            width={88}
            height={88}
            sizes="88px"
            className="h-full w-full object-contain rounded-full"
          />
        </div>

        <p className="text-6xl sm:text-7xl font-black tracking-tight text-red-500 leading-none">
          404
        </p>

        <h1 className="mt-4 text-xl sm:text-3xl font-extrabold tracking-[0.12em] uppercase text-white">
          BU SAYFA SAHADA DEĞİL
        </h1>

        <p className="mt-3 max-w-md text-sm sm:text-base text-slate-300 leading-relaxed">
          Aradığın sayfa taşınmış ya da hiç var olmamış olabilir. Aşağıdan
          devam edebilirsin.
        </p>

        <div className="mt-8 w-full max-w-xl">
          <p className="mb-3 text-[11px] font-bold tracking-[0.22em] uppercase text-slate-400">
            BÖLÜMLER
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-left">
            {BOLUMLER.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className="group flex items-center justify-between rounded-xl border border-white/10 bg-[#0b2545]/75 px-4 py-3.5 text-xs sm:text-sm font-bold tracking-[0.12em] text-slate-100 transition hover:border-amber-400/60 hover:bg-[#0f315c]"
              >
                <span>{item.label}</span>
                <span className="text-slate-400 transition-transform group-hover:translate-x-1 group-hover:text-amber-300">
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