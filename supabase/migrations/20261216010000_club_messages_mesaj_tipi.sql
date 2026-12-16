-- ============================================================
-- 20261216010000_club_messages_mesaj_tipi.sql
-- club_messages → mesaj_tipi kolonu (duyuru | medya | envanter |
-- iletisim | sistem) + mevcut satırların işaretçiden sınıflandırılması
-- + (mesaj_tipi, created_at desc) indeksi.
--
-- CANLI DOĞRULAMA (2026-12-16, salt-okur): mesaj_tipi kolonu canlıda
-- YOK (42703). club_messages'te 8 satır var; kolonlar:
--   id, sender_name, age_group, message_text, created_at, body,
--   image_url, icon_url, sound_key
-- Canlı örnekte görülen gerçek kalıplar:
--   * "[MEDYA:Antrenman] [TARIH:2026-12-15] ..." + age_group
--     "Medya • Antrenman"            → medya
--   * message_text "Belge talebi oluşturuldu (...)" + body
--     "<oyuncu> için belge talebi: ..." (sender "Personel",
--     age_group "Yönetim")           → sistem  (/api/documents üretimi)
--   * düz metinler ("Deneme", "156") → duyuru
--
-- KOD TARAFI İŞARETÇİLERİ (grep'le doğrulandı):
--   * web MediaTab.tsx:209,224 + mobil StaffMediaScreen.tsx:174,187
--       [MEDYA:<kategori>] işareti + age_group "Medya • <kategori>"
--   * club-utils.ts isEnvanterMediaRow (268-270):
--       /\[MEDYA:\s*Envanter\]/i, /^Medya\s*•\s*Envanter\b/i
--       (metin VEYA age_group)       → envanter (medya BEFORE koşulundan
--                                       ÖNCE sınanmalı — ikisi de
--                                       [MEDYA: içerir)
--   * web iletisim/page.tsx:34-35: age_group "İletişim", body
--       "İletişim Mesajı (...): ..."  → iletisim
--   * web hesap-silme/page.tsx:35-36: age_group "Hesap Silme Talebi",
--       body "Hesap Silme Talebi | Tel: ..." → sistem
--   * /api/documents sistem bildirimleri:
--       message_text "Belge talebi oluşturuldu%" veya body
--       "%için belge talebi:%"       → sistem
--   * medya URL varyantı (media-utils.ts:39): [MEDYA:https://...] ve
--     "Medya •" öneki                  → medya
-- Kalan her satır duyuru'dur.
--
-- Kolon add ... not null default 'duyuru' ile açılıyor: eski satırlar
-- önce 'duyuru' olur, aşağıdaki UPDATE hepsini işaretçiden yeniden
-- sınıflandırır. UPDATE deterministiktir; dosya tekrar çalıştırılırsa
-- (idempotent) aynı sonucu üretir.
-- ============================================================

-- 1) KOLON
alter table public.club_messages
  add column if not exists mesaj_tipi text not null default 'duyuru';

-- 2) CHECK — PG "add constraint if not exists" desteklemez; DO +
--    duplicate_object yutma deseni (replikleme güvenliği için).
do $$
begin
  alter table public.club_messages
    add constraint club_messages_mesaj_tipi_check
    check (mesaj_tipi in ('duyuru', 'medya', 'envanter', 'iletisim', 'sistem'));
exception
  when duplicate_object then null;
end;
$$;

-- 3) MEVCUT SATIRLARI İŞARETÇİDEN SINIFLANDIR
--    Sıra önemli: envanter, düz medya koşulundan ÖNCE sınanır;
--    iletisim ve sistem hesap-silme düz medya/belge kalıplarından önce.
update public.club_messages
set mesaj_tipi = case
  -- Envanter (Forma & Ekipman) kayıtları — club-utils.ts
  -- isEnvanterMediaRow ile birebir aynı üç işaretçi.
  when coalesce(message_text, '') ~* '\[MEDYA:\s*Envanter\]'
    or coalesce(body, '')         ~* '\[MEDYA:\s*Envanter\]'
    or coalesce(age_group, '')    ~* '^Medya\s*•\s*Envanter\b'
    then 'envanter'

  -- İletişim formu (web /iletisim): body her zaman "İletişim Mesajı (…): …",
  -- age_group her zaman "İletişim".
  when coalesce(message_text, '') like 'İletişim Mesajı%'
    or coalesce(body, '')         like 'İletişim Mesajı%'
    or coalesce(age_group, '') = 'İletişim'
    then 'iletisim'

  -- Hesap silme talebi (web /hesap-silme): age_group + gövde öneki.
  when coalesce(age_group, '')    = 'Hesap Silme Talebi'
    or coalesce(message_text, '') like 'Hesap Silme Talebi%'
    or coalesce(body, '')         like 'Hesap Silme Talebi%'
    then 'sistem'

  -- Sunucu üretimi sistem bildirimleri (/api/documents).
  when coalesce(message_text, '') like 'Belge talebi oluşturuldu%'
    or coalesce(body, '')         like '%için belge talebi:%'
    then 'sistem'

  -- Gerçek medya paylaşımları: [MEDYA:...] işareti (kategori veya URL
  -- varyantı) ya da "Medya • " öneki (metin/age_group).
  when coalesce(message_text, '') ~* '\[MEDYA:'
    or coalesce(body, '')         ~* '\[MEDYA:'
    or coalesce(message_text, '') like 'Medya •%'
    or coalesce(body, '')         like 'Medya •%'
    or coalesce(age_group, '')    like 'Medya •%'
    then 'medya'

  else 'duyuru'
end;

-- 4) İNDEKS — bildirim ekranlarının "tip + en yeni" sorguları.
create index if not exists club_messages_mesaj_tipi_created_at_idx
  on public.club_messages (mesaj_tipi, created_at desc);
