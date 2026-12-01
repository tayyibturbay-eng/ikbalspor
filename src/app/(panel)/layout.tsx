export default function PanelLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // Yönetim ve sporcu panelleri kendi tam ekran gezinme kabuğunu
  // (kendi başlık barı + sekme navigasyonu) çizer. Global Navbar/Footer
  // burada bilinçli olarak YOKTUR — çift header bu şekilde engellenir.
  return <div className="flex-1 flex flex-col min-h-screen">{children}</div>;
}
