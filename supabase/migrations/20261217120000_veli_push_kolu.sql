-- 20261217120000_veli_push_kolu.sql
-- Push bildirimlerinde AYRI "veli" kolu: panel bildirimi sporculara ve/veya
-- velilere ayrı ayrı gönderebilsin.
--
-- DURUM: henüz PROD'A UYGULANMADI. Uygulama sırası: ÖNCE bu migration, SONRA
-- web deploy (kod kolon yoksa 42703'e düşüp eski şemayla çalışmaya devam
-- eder, ama veli hedefli gönderim o zaman 0 cihaz görür).
--
-- Mevcut şema gerçeği (kod tabanından doğrulandı):
--   • Kullanıcı tipleri yalnız sporcu (PIN) ve antrenör/personel; veli diye
--     bir giriş rolü YOK. Veli, players satırında parent_name/parent_phone
--     niteliği olarak duruyor (membership_requests'te guardian_* da var).
--   • player_push_tokens: anahtar expo_push_token (upsert onConflict bu
--     kolonla), yaninda player_id + age_group. Tablo bu depodaki
--     migration'larla oluşturulmadı (dashboard'dan kuruldu); kolon listesi
--     kod kullanımından çıkarıldı.
--   • admin_push_tokens: id, expo_push_token, updated_at (docs/FAZ2.md s.240).
--     Personel cihazları bilerek TÜM sporcu tarafı duyuruları alır; veli
--     kolu yalnız sporcu tablosuna eklenir, personel davranışı değişmez.
--
-- Geriye dönük uyum: DEFAULT 'sporcu' → eski token satırlarının tamamı
-- "sporcu" kitleye sayılır; bugünkü gibi hem "Sporcular" hem "Herkes"
-- gönderimlerini alır. "Veliler" gönderimi yeni bir akıştır; eski tokenlar
-- bundan etkilenmez, davranışları bozulmaz.

alter table public.player_push_tokens
  add column if not exists push_kitle text not null default 'sporcu'
    constraint player_push_tokens_push_kitle_check check (push_kitle in ('sporcu', 'veli'));

comment on column public.player_push_tokens.push_kitle is
  'Bu cihaz hangi taraftan bildirim alır: sporcu (''sporcu'') veya veli (''veli''). '
  'Mobil /api/push/register gövdesindeki kitle/audience alanı yazılır; alan '
  'gönderilmezse varsayılan ''sporcu'' (eski davranış) kalır. Panel "Herkes" '
  'seçimi iki kitleyi de kapsar.';

-- Personel (admin_push_tokens) bilinçli olarak dokunulmadı: personel cihazları
-- kitle 'veli' olmayan her gönderimi bugünkü gibi almaya devam eder.

-- UYGULAMA SONRASI DOĞRULAMA (kolon görünmeli; öncesi 42703 beklenir):
--   select column_name, column_default, is_nullable
--     from information_schema.columns
--    where table_schema = 'public'
--      and table_name = 'player_push_tokens'
--      and column_name = 'push_kitle';
--   -- tüm eski satırlar 'sporcu' olmalı:
--   select push_kitle, count(*) from public.player_push_tokens group by push_kitle;
