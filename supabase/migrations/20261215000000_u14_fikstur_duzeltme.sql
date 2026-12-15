-- ============================================================
-- 20261215000000_u14_fikstur_duzeltme.sql
-- U14 LİGİ maçları 20261213000000_veri_temizligi.sql §5 ile toptan 'U15'e
-- çekilmişti; kullanıcı bildirimi: U14 maçları yanlışlıkla U15 görünüyor.
--
-- Geri alma sezgisi (idempotent):
--   * Yalnız age_group='U15' olan GÖREV satırlarını geri çevirir.
--   * Yalnız başlığında U14 geçip U15 GEÇMEYEN satırlar — böylece gerçek
--     U15 maçları ve "U14-U15" gibi ortak grup etiketleri (başlığında U15
--     geçenler) etkilenmez.
--   * Başlığında yaş etiketi olmayan satırlara dokunulmaz (belirsiz);
--     gerekirse yönetim panelinden tek tek düzeltilir.
-- ============================================================

update public.tasks_assignments
   set age_group = 'U14'
 where trim(age_group) = 'U15'
   and coalesce(title, '') ~* 'u14'
   and coalesce(title, '') !~* 'u15';
