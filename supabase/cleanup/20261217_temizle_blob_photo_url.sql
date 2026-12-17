-- TEMİZLİK (UYGULANMADI — elle çalıştırılacak) — 17.12.2026
-- Kök neden: InventoryManager'ın ESKİ sürümü, club-media'ya doğrudan yazma
-- başarısız olduğunda blob: nesne-URL'sini photo_url olarak DB'ye kaydediyordu.
-- blob:/data: URL'leri yalnız o tarayıcı oturumunda yaşar; yenilemede ölür →
-- "eklediğim görseller gözükmüyor". Kod tarafı artık blob yazmıyor ve yükleme
-- başarısızsa /api/admin/media sunucu ucuna düşüyor.
--
-- Bu betik, DB'de kirlenmiş satırları yer tutucuya döndürür. Yalnızca
-- KALICI olarak doğrulanamayan (oturum-ömrü) değerleri temizler; gerçek
-- public URL'lere ve club-media bucket yollarına (/inventory/...) DOKUNMAZ —
-- bucket yolları istemcide normalizePhotoUrl ile public URL'ye çevriliyor.
--
-- Çalıştırmadan önce göz at:
--   SELECT id, set_name, photo_url FROM public.jersey_sets
--    WHERE photo_url IS NULL OR photo_url ILIKE 'blob:%'
--       OR photo_url ILIKE 'data:%' OR btrim(photo_url) = '';
--   SELECT id, product_name, photo_url FROM public.equipment_stock
--    WHERE photo_url IS NULL OR photo_url ILIKE 'blob:%'
--       OR photo_url ILIKE 'data:%' OR btrim(photo_url) = '';

BEGIN;

UPDATE public.jersey_sets
   SET photo_url = '/icon.png'
 WHERE photo_url IS NULL
    OR btrim(photo_url) = ''
    OR photo_url ILIKE 'blob:%'
    OR photo_url ILIKE 'data:%';

UPDATE public.equipment_stock
   SET photo_url = '/icon.png'
 WHERE photo_url IS NULL
    OR btrim(photo_url) = ''
    OR photo_url ILIKE 'blob:%'
    OR photo_url ILIKE 'data:%';

COMMIT;

-- NOT: Temizlenen kayıtların görselleri KAYBOLMUŞTUR (blob hiç sunucuya
-- ulaşmadı) — kullanıcıdan yeniden yüklemesi istenmeli. Ayrıca club-media
-- bucket'ının varlığı + public okuma politikası Supabase tarafında
-- doğrulanmalı (ayrı ajanın canlı kontrolü): kod, {bucket}/inventory/...
-- yolları için club-media public URL Sözleşmesini kullanıyor.
