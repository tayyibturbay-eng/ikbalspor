import type { Metadata } from "next";
import { Plus_Jakarta_Sans } from "next/font/google";
import "./globals.css";

const jakartaSans = Plus_Jakarta_Sans({
  subsets: ["latin", "latin-ext"],
  weight: ["400", "500", "600", "700", "800"],
  variable: "--font-club-sans",
  display: "swap",
});

const SITE_URL = "https://www.ikbalspor.com";
const LOGO_URL = `${SITE_URL}/logo-square.png`;
const SITE_TITLE = "Çorum İkbal Spor Kulübü • Fikstür, Kadro ve Duyurular";
const SITE_DESCRIPTION =
  "Fikstür, puan durumu, kadro, duyurular ve medya arşivi — Çorum İkbal Spor Kulübü.";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: SITE_TITLE,
  description: SITE_DESCRIPTION,
  manifest: "/manifest.json",
  icons: {
    icon: [
      { url: "/logo-square.png", sizes: "192x192", type: "image/png" },
      { url: "/logo-square.png", sizes: "512x512", type: "image/png" },
      { url: "/favicon.ico", type: "image/x-icon" },
    ],
    apple: [{ url: "/logo-square.png", sizes: "180x180", type: "image/png" }],
    shortcut: [{ url: "/logo-square.png", type: "image/png" }],
  },
  openGraph: {
    type: "website",
    locale: "tr_TR",
    url: SITE_URL,
    siteName: "Çorum İkbal Spor Kulübü",
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    images: [
      {
        url: LOGO_URL,
        width: 512,
        height: 512,
        alt: "Çorum İkbal Spor Kulübü Logosu",
        type: "image/png",
      },
    ],
  },
  twitter: {
    card: "summary",
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    images: [LOGO_URL],
  },
};

const organizationJsonLd = {
  "@context": "https://schema.org",
  "@type": "SportsOrganization",
  name: "Çorum İkbal Spor Kulübü",
  alternateName: ["Çorum İkbalspor", "İkbalspor"],
  url: SITE_URL,
  logo: LOGO_URL,
  image: LOGO_URL,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    // suppressHydrationWarning: (genel) layout'taki erken tema script'i
    // hydration'dan önce html'e class/attribute yazıyor — bilinen, kasıtlı fark.
    <html lang="tr" className={jakartaSans.variable} suppressHydrationWarning>
      <body className="font-sans antialiased bg-[var(--bg-canvas)] text-[var(--text-primary)] selection:bg-[var(--brand-red)] selection:text-white">
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(organizationJsonLd) }}
        />
        {children}
      </body>
    </html>
  );
}