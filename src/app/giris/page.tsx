import { redirect } from "next/navigation";

// Eski "Sporcu Girişi" sayfası — tek ve güvenli giriş akışı artık
// /sporcu rotasında (PlayerLogin + /api/auth/pin-login) yaşar.
export default function GirisPage() {
  redirect("/sporcu");
}
