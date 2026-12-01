-- =====================================================================
--  FAZ 2 — ANA YETKİ SIKILAŞTIRMASI (ekran kırmadan kapatılabilen kısım)
--  Çalıştırma: Supabase SQL Editor. FAZ 1 ve FAZ 1.1 uygulanmış olmalı.
--
--  ============================================================
--  ÖNCE ENVANTER (script bunu kendisi basar, siz yalnızca NOTICE'ları okursunuz)
--  ============================================================
--  Bu script bilinçli olarak ÇOK AZ yetki geri alır. Sebep, iki depoda
--  yapılan tam envanterin (file:line ile) gösterdiği gerçek:
--
--    • Web panelindeki ve mobil uygulamadaki TÜM sorgular yayındaki
--      (publishable/anon) anahtarla çalışır. Antrenör/sporcu girişi PostgREST
--      rolünü DEĞİŞTİRMEZ; koç `localStorage.ikbal_coach`, sporcu
--      `localStorage.ikbal_logged_player_id` ile oturur ve ikisi de veritabanı
--      açısından `anon`dur. (web: src/lib/supabase/client.ts:7-13,25,
--      admin/page.tsx:256-290, sporcu/page.tsx:37,202-208)
--    • Dolayısıyla `anon`dan SELECT almak = /admin, /sporcu ve tüm kamu
--      sayfalarını + Realtime canlı güncellemelerini anında öldürür.
--    • Yazma tarafında: web'de 77, mobilde 6 olmak üzere 83 istemci yazma
--      noktası var. Bunlar API'ye taşınmadan ilgili tablodaki INSERT/UPDATE/
--      DELETE yetkisini geri almak, o ekranı çalışmaz hale getirir.
--
--  Bu yüzden FAZ 2 ikiye ayrıldı:
--    FAZ 2A (BU DOSYA) : hiçbir ekranı kırmayan, kanıtlı kapatmalar
--    FAZ 2B (YORUM BLOĞU): dosya dosya taşınması listelenen işler bittikten
--                          sonra çalıştırılacak asıl revoke listesi
--
--  ============================================================
--  FAZ 2A KAPSAMI — neden bunlar güvenli?
--  ============================================================
--  1) membership_requests INSERT
--     İstemci yazması: 0 (envanter: web'de membership_requests için tek
--     istemci kullanımı SELECT — admin/page.tsx:213)
--     Kayıt artık yalnızca POST /api/membership-request üzerinden service-role
--     ile yazılıyor. update/delete FAZ 1'de zaten alınmıştı; onay
--     /api/requests/decide üzerinden yapılıyor.
--     → KAPATILIYOR. (Bu, "herkes kendi başvurusunu onaylayabilir" deliğinin
--       son parçasıydı.)
--
--  2) player_push_tokens / admin_push_tokens SELECT
--     Okuma: web yalnızca sunucu tarafında okuyor (src/lib/club-push.ts:81,
--     service-role); mobil 0 okuma. Realtime aboneliği yok.
--     → SELECT KAPATILIYOR. Push token hırsızlığı (anon anahtarla tüm sporcu
--       ve personel cihazlarının dökülüp duyuruların başka cihazlara
--       yönlendirilebilmesi) böylece kapanıyor.
--     INSERT/UPDATE/DELETE ŞİMDİLİK AÇIK KALIYOR, çünkü mobil uygulama token
--     kaydını doğrudan yapıyor:
--       mobil: src/lib/push.ts:84 (upsert: INSERT+UPDATE ister), :111, :123-124 (DELETE)
--     Kaldırmak, Play'deki MEVCUT kurulumlarda push kaydını sessizce bozar.
--     Sıra: /api/push/register ucu kullanılacak yeni AAB yayınlanmalı,
--     ardından FAZ 2B'deki kalan revoke çalıştırılmalı.
--
--  3) service_role yetki güvencesi
--     Panel yazmaları API'ye taşındıkça service_role'in tüm tablolarda yazma
--     yetkisi şart. Bu blok idempotent olarak garanti eder; ayrıca FAZ 2B'deki
--     revokelerin API'yi kırmasını önler.
--     UYARI: src/lib/supabase/server.ts:19 — SUPABASE_SERVICE_ROLE_KEY tanımsız
--     ise sunucu istemcisi SESSIZCE anon anahtara düşer ve bu API'ler de
--     aynı akıbete uğrar. Değişkenin Production'da tanımlı olması zorunludur.
-- =====================================================================

begin;

-- ---------------------------------------------------------------------
-- 0) ÖN KONTROL: mevcut politikalar ve tetikleyiciler (log çıktısı)
--    FAZ 1.1'de "drop column"a bağlı tetikleyici bağımlılığı canlıda üç
--    denemeye mal oldu. Alışkanlık haline geliyor: her yetki değişikliğinden
--    önce pg_policies ve pg_trigger dökümü.
-- ---------------------------------------------------------------------
do $$
declare r record; n integer := 0;
begin
  raise notice 'FAZ2 — MEVCUT RLS POLİTİKALARI';
  -- DÜZELTME (canlıda 42703 verdi): pg_policy tablosunda `tablename` DİYE bir
  -- sütun yok; politikanın tabloya bağlı olduğu polrelid'den çözülür.
  for r in
    select cls.relname as tablename, pol.polname, pol.polcmd,
           pg_get_expr(pol.polqual, pol.polrelid) as using_expr,
           pg_get_expr(pol.polwithcheck, pol.polrelid) as check_expr
      from pg_policy pol
      join pg_class cls on cls.oid = pol.polrelid
      join pg_namespace ns on ns.oid = cls.relnamespace
     where ns.nspname = 'public'
     order by cls.relname, pol.polname
  loop
    n := n + 1;
    raise notice '  % [%] cmd=% | using=% | check=%',
      r.tablename, r.polname, r.polcmd,
      left(coalesce(r.using_expr,'-'),60), left(coalesce(r.check_expr,'-'),60);
  end loop;
  raise notice 'FAZ2 — toplam politika: %', n;

  n := 0;
  raise notice 'FAZ2 — MEVCUT TETİKLEYİCİLER';
  for r in
    select c.relname as tablo, t.tgname
      from pg_trigger t join pg_class c on c.oid = t.tgrelid
     join pg_namespace ns on ns.oid = c.relnamespace
     where ns.nspname='public' and not t.tgisinternal
     order by c.relname
  loop
    n := n + 1;
    raise notice '  % -> %', r.tablo, r.tgname;
  end loop;
  raise notice 'FAZ2 — toplam tetikleyici: %', n;
end $$;

-- ---------------------------------------------------------------------
-- 1) service_role yazma yetkisi güvencesi (idempotent)
-- ---------------------------------------------------------------------
do $$
declare r record;
begin
  for r in
    select c.oid::regclass as tbl
      from pg_class c join pg_namespace ns on ns.oid = c.relnamespace
     where ns.nspname = 'public' and c.relkind in ('r','p')
     order by 1
  loop
    execute format('grant select, insert, update, delete on %s to service_role', r.tbl);
  end loop;
  raise notice 'FAZ2 — service_role yetkisi tüm public tablolarında garanti edildi';
end $$;

-- ---------------------------------------------------------------------
-- 2) Kimlik bilgisi tabloları: istemci rollerine sıfır yetki (teyit)
--    FAZ 1.1 bunları create etti; bu blok, biri dashboard'dan yetki verdiyse
--    geri alır. RLS açık + politika yok zaten yeterli ama grant seviyesinde
--    de kapalı olmaları savunma derinliği sağlar.
-- ---------------------------------------------------------------------
revoke all on public.player_credentials from public, anon, authenticated;
revoke all on public.coach_credentials  from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 3) membership_requests: anon INSERT kapatılıyor
-- ---------------------------------------------------------------------
revoke insert on public.membership_requests from anon, authenticated;

-- ---------------------------------------------------------------------
-- 4) Push token tabloları: okuma kapatılıyor
-- ---------------------------------------------------------------------
revoke select on public.player_push_tokens from anon, authenticated;
revoke select on public.admin_push_tokens  from anon, authenticated;

commit;

-- ---------------------------------------------------------------------
-- 5) DOĞRULAMA (publishable anahtarla)
--   a) POST /rest/v1/membership_requests {...}      → 401/42501  (kayıt API'den)
--      GET  /rest/v1/membership_requests?select=id   → 200       (panel okumaya devam)
--   b) GET /rest/v1/player_push_tokens?select=*      → 401
--   c) GET /rest/v1/admin_push_tokens?select=*       → 401
--   d) GET /rest/v1/players?select=*&limit=1         → 200       (dokunulmadı)
--   e) /kayit formu yine çalışmalı (servis service-role ile yazıyor)
-- ---------------------------------------------------------------------

-- =====================================================================
--  FAZ 2B — EKRAN KIRMADAN YAPILACAK TAŞIMALAR ve SONRAKİ REVOKE'LAR
--  Aşağıdaki revoke'lar, karşısındaki iş BİTMEDEN çalıştırılırsa o ekran ölü
--  doğar. Sayılar envanterden geldi (web 77 + mobil 6 yazma noktası).
--
--  Hedef uçlar (kodda hazır / hazırlanacak):
--    POST /api/admin/record   { table, islem, veri, filtre }  personeliDogrula
--    POST /api/player/record  { islem, ... }                  sporcuyuDogrula
--      (sporcuyuDogrula: src/lib/player-session.ts — imzalı oyuncu token'ı;
--       sporcu kimliği gövdeden DEĞİL token'dan alınır)
--
--  --- SIRA 1: sporcu kimliği taklidi (en tehlikelisi, anon her sporcunun
--      adına yoklama/tahmin yazabiliyor ve puan devşirebiliyor) ---
--    web  src/components/sporcu/PlayerQrTab.tsx:165,204   prayer_attendance insert
--    web  src/components/ikbal/MatchPredictionCard.tsx:539,598,647,653
--         match_predictions insert/update + players.skill_points update
--    mobil src/services/clubDataService.ts:212,268        prayer_attendance insert
--    mobil src/services/clubDataService.ts:283            match_predictions insert
--    → /api/player/record altına alınmalı. PIN doğrulaması sunucuda
--      (verify_pin_login_rpc) + imzalı token.
--    → PUANLAMA KURALI SUNUCUYA TAŞINMALI: bugün puanı istemci hesaplıyor
--      (MatchPredictionCard.tsx:428 resolvePredictionPoints +
--       scorePredictionAgainstResult, match_results.goal_events üzerinden).
--      Port edilmeden "puan hırsızlığı" tam kapanmaz; yalnızca kimlik
--      taklidi ve başkasının ödülünü talep kapanır. Port için kulübün puan
--      tablosunun teyidi gerekir.
--
--  --- SIRA 2: push token yazımı ---
--    mobil src/lib/push.ts:84,111,123,124 → /api/push/register
--    sonra: revoke insert, update, delete on player_push_tokens, admin_push_tokens
--           from anon, authenticated;
--
--  --- SIRA 3: yönetim paneli yazmaları (/api/admin/record) ---
--    players            web 22 (PlayersTab, MatchResultsTab, MatchPredictionCard)
--    coaches            web 5  (CoachesTab)
--    dues               web 2 + mobil 1 (DuesTab.tsx:226,281; clubDataService.ts:121)
--    trainings          web 3  (TrainingsTab.tsx:172,224,361)
--    prayer_sessions    web 3 + mobil 2 (QrAttendanceTab.tsx:158,167,204; clubDataService.ts:237,257)
--    prayer_attendance  web 3 (QrAttendanceTab:241,264; AttendanceReport:106)
--    equipment_*        web 20 (InventoryManager.tsx, EquipmentLogsSection.tsx, JerseySetsSection.tsx)
--    jersey_sets        web 8
--    tasks_assignments  web 4  (TasksTab.tsx:285,402,442,493)
--    club_settings      web 4 upsert (InventoryManager.tsx:277,294,336,352)
--    activity_logs      web 3  (admin/page.tsx:321, ActivityLogsTab.tsx:43,62)
--    sponsors           web 4  (SponsorsTab.tsx)
--    match_results      web 1 upsert (MatchResultsTab.tsx:296)
--    club_messages      web 16 (MediaTab, NotificationsTab, TasksTab, TrainingsTab,
--                       DuesTab, EquipmentLogsSection + KAMUYA AÇIK:
--                       (genel)/iletisim/page.tsx:32, (genel)/hesap-silme/page.tsx:33)
--      club_messages'ın kamuya açık iki insert'i /api/feedback gibi ayrı,
--      hız sınırlı bir uca taşınmalı; panelden gelenler /api/admin/record'a.
--
--  Sonra çalıştırılacak blok (SIRA 1-3 bittiğinde):
--    revoke insert, update, delete on public.players             from anon, authenticated;
--    revoke insert, update, delete on public.coaches             from anon, authenticated;
--    revoke insert, update, delete on public.dues                from anon, authenticated;
--    revoke insert, update, delete on public.trainings           from anon, authenticated;
--    revoke insert, update, delete on public.prayer_sessions     from anon, authenticated;
--    revoke insert, update, delete on public.prayer_attendance   from anon, authenticated;
--    revoke insert, update, delete on public.equipment_stock     from anon, authenticated;
--    revoke insert, update, delete on public.equipment_logs      from anon, authenticated;
--    revoke insert, update, delete on public.jersey_sets         from anon, authenticated;
--    revoke insert, update, delete on public.tasks_assignments   from anon, authenticated;
--    revoke insert, update, delete on public.club_settings       from anon, authenticated;
--    revoke insert, update, delete on public.activity_logs       from anon, authenticated;
--    revoke insert, update, delete on public.sponsors            from anon, authenticated;
--    revoke insert, update, delete on public.match_results       from anon, authenticated;
--    revoke insert, update, delete on public.club_messages       from anon, authenticated;
--    revoke insert, update, delete on public.match_predictions   from anon, authenticated;
--
--  --- SIRA 4: SELECT daraltması (PII) ---
--  Yazmalar bittikten sonra, kamu sayfalarının gerçekten okuduğu kolonlar
--  listelenip (web'de 49 adet select("*") çağrısı var — hepsi açık kolon
--  listesine çevrilmeden bu DENENMEZ; FAZ 1'de ölçülen 42501 tuzağı geri gelir)
--  parent_phone / birth_date / tff_kisi_id / license_no / bound_device_id
--  anonim okumadan kaldırılır.
--
--  --- SIRA 5: rol kaynağı ---
--  staff_roles tablosu + /api/me; panel rolü localStorage'dan değil sunucudan.
--  Personel token'ı (staff-session) STAFF_EMAILS ortam değişkeni yerine bu
--  tabloya bağlanır.
-- =====================================================================
