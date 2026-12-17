-- ============================================================
-- 20261217104500_belge_expires_at.sql
-- Belge Süre Sonu: player_documents.expires_at (nullable date).
--
-- Sağlık raporu / vukuatlı nüfus gibi belgeler sürelidir; yönetim bir
-- belgeye opsiyonel "Süre Sonu" girer. Süresi dolan belge web panelde
-- (Belge Merkezi) ve mobilde (Belgelerim) rozetle işaretlenir — kayıt
-- silinmez, yalnız vurgulanır. NULL = süre tanımlanmamış (esnek).
--
-- NOT: Bu dosya PROD'A OTOMATİK UYGULANMAZ; supabase db push veya SQL
-- editöründen elle çalıştırılır.
-- ============================================================

alter table public.player_documents
  add column if not exists expires_at date;

comment on column public.player_documents.expires_at is
  'Belgenin geçerlilik süre sonu (opsiyonel, YYYY-MM-DD). NULL = süre tanımlanmamış.';
