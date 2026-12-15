-- ============================================================
-- 20261215020000_ikinciyas_grubu.sql
-- İKİNCİ YAŞ GRUBU (secondary_age_group)
--
-- players.age_group (ANA grup) sporcunun doğru yaş grubunu tutar
-- (TFF sezon formülü: sezon_yili - dogum_yili; örn. 2011 → U16).
-- players.secondary_age_group ise sporcunun AYNI SEZONDA ayrıca
-- oynayabildiği ligi tutar — ör. ana=U16, ikinci=U14. Bir sporcu
-- ikinci grubunun lig maçlarında da forma giyebilir; eşleştirme
-- (club-sync playerMatchesAgeGroup) ana + ikinci kümenin birleşimine
-- bakar. Boş/null → sporcunun tek ligi vardır (eski davranış).
--
-- IF NOT EXISTS: kolon erken faz migration'larında (guvenlik_faz1 RPC
-- kolon listeleri) zaten referanslıydı; bu dosya varlığı garanti eder
-- ve idempotenttir.
-- ============================================================

alter table public.players
  add column if not exists secondary_age_group text;

comment on column public.players.age_group is
  'Ana yaş grubu (TFF sezon formülüyle hesaplanır; örn. U16).';
comment on column public.players.secondary_age_group is
  'İkinci yaş grubu (opsiyonel): sporcunun ayrıca oynayabildiği lig (örn. ana=U16, ikinci=U14).';
