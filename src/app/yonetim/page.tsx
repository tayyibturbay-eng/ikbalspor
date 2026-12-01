import { redirect } from "next/navigation";

// Eski parola kapılı "Yönetim" sayfası kaldırıldı: gerçek yönetim
// paneli /admin rotasında (Supabase Auth + Antrenör kodu) çalışır.
export default function YonetimPage() {
  redirect("/admin");
}
