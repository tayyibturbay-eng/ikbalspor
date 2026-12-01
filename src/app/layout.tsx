import type { Metadata } from "next";
import { Plus_Jakarta_Sans } from "next/font/google";
import "./globals.css";

const jakartaSans = Plus_Jakarta_Sans({
  subsets: ["latin", "latin-ext"],
  weight: ["400", "500", "600", "700", "800"],
  variable: "--font-club-sans",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Çorum İkbal Spor Kulübü • Resmi Dijital Kulüp Portalı",
  description:
    "Altyapıdan amatöre Çorum İkbal Spor Kulübü fikstür, kadro, duyuru ve medya platformu.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="tr" className={jakartaSans.variable}>
      <body className="font-sans antialiased bg-[var(--bg-canvas)] text-[var(--text-primary)] selection:bg-[#b91c1c] selection:text-white">
        {children}
      </body>
    </html>
  );
}