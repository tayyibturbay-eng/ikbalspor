-- =====================================================================
--  KAYIT FORMU — ONAY KOLONLARI VE ZORUNLU ALANLAR
--  (2026-12-01 — /api/membership-request 500 hatasının çözümü)
--
--  TANI (canlıda ölçüldü)
--  membership_requests tablosu boş olduğu için select=* satır döndürmüyor,
--  bu yüzden kolon listesi çıkarılamıyordu. Kolon kolon yoklama:
--      GET /membership_requests?select=parent_name        → 400
--      GET /membership_requests?select=kvkk_approved      → 400  42703
--      GET /membership_requests?select=consent_approved   → 400  42703
--      GET /membership_requests?select=guardian_approved  → 400  42703
--      GET /membership_requests?select=license_no         → 400
--      message: "column membership_requests.kvkk_approved does not exist"
--  /api/membership-request bu beş kolonu gönderiyor; "yedek" insert aynı
--  kolonları taşıdığı için o da patlıyor ve gerçek hata loglanmadan
--  kullanıcıya jenerik 500 dönüyordu. (Vercel panelindeki "2 external POST"
--  aslında Supabase'e atılan bu iki başarısız insert'ti.)
--
--  Bu script kolonları EKLER (hiçbir kolon düşürülmez/meşgul edilmez), bu
--  yüzden FAZ 1.1'deki "drop column"a bağlı trigger sürprizi burada yok.
--  Yine de alıştırma olarak: kolon EKLEMEK tetikleyici bağımlılığı üretmez.
-- =====================================================================

begin;

alter table public.membership_requests
  add column if not exists parent_name       text,
  add column if not exists license_no        text,
  add column if not exists kvkk_approved     boolean,
  add column if not exists consent_approved  boolean,
  add column if not exists guardian_approved boolean,
  add column if not exists consent_at        timestamptz;

comment on column public.membership_requests.consent_at is
  'Formun gönderildiği an. KVKK/veli onay kutularının NE ZAMAN verildiğine dair kanıt.';

comment on column public.membership_requests.kvkk_approved is
  'Aydınlatılmış metin onayı. Yalnızca true kaydedilir; hukuki kanıt için consent_at ile birlikte okunur.';

-- Panel "bekleyen" listesini MEMBERSHIP_STATUS.PENDING = 'bekliyor' üzerinden
-- filtreliyor (isPendingStatus 'yeni' değerini TANIMIYOR). Eski/boş durumları
-- normalize etmezsek başvuru oluşsa bile yönetici ekranında görünmez.
update public.membership_requests
   set status = 'bekliyor'
 where status is null or btrim(status) = '' or lower(status) in ('yeni','yeni başvuru');

-- Onay kolonları istemciden GELEN alanlar; RLS zaten tabloyu koruyor ama
-- anon'un bu kolonları sonradan değiştirememesi için yazma yetkisini
-- FAZ 2'de tablo bazında API'ye taşıyacağız (bkz. docs/FAZ2.md 2.2).

commit;

-- ---------------------------------------------------------------------
--  DOĞRULAMA (SQL editöründe)
--    select column_name, data_type
--      from information_schema.columns
--     where table_schema='public' and table_name='membership_requests'
--     order by ordinal_position;
--  Beklenen: parent_name, license_no, kvkk_approved, consent_approved,
--            guardian_approved, consent_at listede.
-- ---------------------------------------------------------------------
