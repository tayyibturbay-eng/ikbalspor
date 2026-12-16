-- ============================================================
-- 20261216000000_stat_taban_20.sql
-- STAT TABANI 20 — yeni kayıtlarda statlar boş kalmasın; taban değer 20.
--
-- Canlı şema doğrulaması (2026-12-16, salt-okur PostgREST yoklaması):
--   public.players'ta ALTI yeni ad DA mevcut:
--       pace, shooting, passing, dribbling, defending, physical
--   ve ESKI altı kolon DA hâlâ mevcut (terk edilmedi, kod ikisini de
--   grant listesinde tutuyor — guvenlik_faz1 §7a):
--       stat_pac, stat_sho, stat_pas, stat_dri, stat_def, stat_phy
--   → SET DEFAULT + NULL doldurma HER İKİ isim setine de uygulanır.
--
-- Örnek veri (20 sporcu): yeni kolonlarda NULL yok; yine de WHERE col
-- IS NULL korumalı UPDATE idempotentdir ve yalnız gerçekten boş
-- satırları doldurur. SET DEFAULT yalnız BUNDAN SONRAKİ insert'leri
-- etkiler, mevcut satırları değiştirmez.
--
-- Tamamen idempotenttir: tekrar çalıştırmak güvenlidir.
-- ============================================================

-- 1) VARSAYILANLAR — yeni insert'ler 20 tabanıyla doğsun
alter table public.players alter column pace       set default 20;
alter table public.players alter column shooting   set default 20;
alter table public.players alter column passing    set default 20;
alter table public.players alter column dribbling  set default 20;
alter table public.players alter column defending  set default 20;
alter table public.players alter column physical   set default 20;

-- Eski adlı kolonlar da aynı tabanı alsın (kod hâlâ okuyor/yazıyor).
alter table public.players alter column stat_pac   set default 20;
alter table public.players alter column stat_sho   set default 20;
alter table public.players alter column stat_pas   set default 20;
alter table public.players alter column stat_dri   set default 20;
alter table public.players alter column stat_def   set default 20;
alter table public.players alter column stat_phy   set default 20;

-- 2) MEVCUT NULL'LARI 20'YE ÇEK — NULL olmayan hiçbir değere dokunulmaz.
update public.players set pace      = 20 where pace      is null;
update public.players set shooting  = 20 where shooting  is null;
update public.players set passing   = 20 where passing   is null;
update public.players set dribbling = 20 where dribbling is null;
update public.players set defending = 20 where defending is null;
update public.players set physical  = 20 where physical  is null;

update public.players set stat_pac  = 20 where stat_pac  is null;
update public.players set stat_sho  = 20 where stat_sho  is null;
update public.players set stat_pas  = 20 where stat_pas  is null;
update public.players set stat_dri  = 20 where stat_dri  is null;
update public.players set stat_def  = 20 where stat_def  is null;
update public.players set stat_phy  = 20 where stat_phy  is null;
