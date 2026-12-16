/**
 * Duyuru (club_messages) ortak tipi ve public süzgeci.
 * Eskiden AnnouncementCard.tsx içinde tanımlıydı; veri katmanı RSC'ye
 * çıkınca sunucu tarafında da kullanılır oldu — buraya taşındı.
 */
export interface AnnouncementItem {
  id: string;
  title?: string | null;
  body?: string | null;
  message_text?: string | null;
  message?: string | null;
  age_group?: string | null;
  target_group?: string | null;
  sender_name?: string | null;
  image_url?: string | null;
  photo_url?: string | null;
  imageUrl?: string | null;
  created_at?: string | null;
}

/**
 * Bir club_messages satırı public duyuru akışına düşer mi?
 * (İletişim formu mesajları ve [MEDYA]/Medya • etiketli satırlar elenir.)
 * Ana sayfa, /bildirimler ve RSC veri katmanı AYNI süzgeci kullanır.
 */
export function publicAnnouncementMi(row: AnnouncementItem): boolean {
  const raw = row as AnnouncementItem & { title?: string | null };
  const txt = `${raw.title || ""} ${row.body || ""} ${
    row.message_text || ""
  }`.trim();
  if (!txt) return false;
  if (txt.startsWith("İletişim Mesajı")) return false;
  if (txt.includes("[MEDYA:")) return false;
  if (txt.startsWith("Medya •")) return false;
  return true;
}
