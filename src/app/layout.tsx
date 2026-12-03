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
const OG_IMAGE_URL = `${SITE_URL}/logo-square.png`;
const SITE_TITLE = "Çorum İkbal Spor Kulübü • Resmi Dijital Kulüp Portalı";
const SITE_DESCRIPTION =
  "Altyapıdan amatöre Çorum İkbal Spor Kulübü fikstür, kadro, duyuru ve medya platformu.";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: SITE_TITLE,
  description: SITE_DESCRIPTION,
  icons: {
    icon: [
      { url: "/logo-square.png", sizes: "192x192", type: "image/png" },
      { url: "/logo-square.png", sizes: "96x96", type: "image/png" },
    ],
    apple: [{ url: "/logo-square.png", sizes: "180x180", type: "image/png" }],
    shortcut: ["/logo-square.png"],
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
        url: OG_IMAGE_URL,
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
    images: [OG_IMAGE_URL],
  },
};

const organizationJsonLd = {
  "@context": "https://schema.org",
  "@type": "SportsOrganization",
  name: "Çorum İkbal Spor Kulübü",
  url: SITE_URL,
  logo: OG_IMAGE_URL,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="tr" className={jakartaSans.variable}>
      <body className="font-sans antialiased bg-[var(--bg-canvas)] text-[var(--text-primary)] selection:bg-[#b91c1c] selection:text-white">
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(organizationJsonLd) }}
        />
        {children}
      </body>
    </html>
  );
}