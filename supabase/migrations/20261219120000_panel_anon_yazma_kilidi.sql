-- =====================================================================
--  PANEL ANON YAZMA KİLİDİ (FAZ 2B revokelerinin DOĞRULANMIŞ resmî hâli)
--  Dosya: 20261219120000_panel_anon_yazma_kilidi.sql
--  Duruş: ⛔ HAZIR — ANCAK AŞAĞIDAKİ KAPANIŞ LİSTESİ BİTMEDEN ÇALIŞTIRILMAZ.
--         2026-12-19'da TASLAK (supabase/TASLAK-panel-anon-yazma-2026-12-17.md)
--         bugünkü kod + migration gerçeğiyle karşılaştırılarak doğrulandı.
--         Eski taslak SQL: git 778d534 (silinmişti); bu dosya onun yerine geçer.
--         Kaynak blok   : 20261201180000_guvenlik_faz2.sql:209-225 (FAZ 2B)
--         Yöntem        : 19.12 kod taraması (her iki depo, file:line) +
--                         21 migration'ın grant/policy/RLS denetimi.
--
--  ============================================================
--  UYGULANDI (bu dosya çalıştırıldığında olanlar)
--  ============================================================
--  * 15 tablo: INSERT/UPDATE/DELETE → public, anon, authenticated'dan geri.
--      players, club_messages, tasks_assignments, dues,
--      prayer_sessions, prayer_attendance, match_results, match_predictions,
--      coaches, equipment_logs, equipment_stock, jersey_sets,
--      trainings, sponsors, activity_logs
--  * Kolon-düzeyi UPDATE kalıntılarının temizliği (2) — TASLAK'ta YOKTU,
--      19.12 denetiminde bulundu: FAZ1 (20261201120000:499,512) players ve
--      coaches için GRANT UPDATE(kolon...) verdi. Kolon yetkileri Postgres'te
--      pg_attribute.attacl'de ayrı durur; TABLO düzeyi REVOKE onları düşürmez.
--      Bu blok olmadan players kilidi delik kalırdı (anon, FAZ1 kolon
--      listesindeki 33 kolonu yazmaya devam ederdi).
--  * service_role yazma güvencesi (1) — API uçları bu dosyadan etkilenmez.
--
--  UYGULANMADI (bilerek; gerekçeleri aşağıdaki bloklarda yorumda duruyor)
--  * club_settings revokesi        → ZİMMET SÖZLEŞMESİ, bkz. "BEKLİYOR 1"
--  * push token INSERT/UPDATE/DEL. → eski AAB takvimi, bkz. "BEKLİYOR 2"
--  * SELECT daraltması (SIRA 4)    → ayrı iş (select("*") taraması şart)
--  * Storage politikaları          → /api/admin/media taşımasıyla ayrı iş
--  * /api/feedback + iletisim/hesap-silme taşıması → kod işi, bkz. ön koşul 3
--
--  ============================================================
--  TASLAK'TAN SAPILANLAR (19.12 doğrulamasının değişiklikleri)
--  ============================================================
--  S1. club_settings 16'lı listeden ÇIKARILDI (TASLAK ana blopta tutuyordu).
--      Kanıt — bugün ANON yazan üç canlı akış:
--        web   InventoryManager.tsx:582,599 (zimmet birim listesi upsert)
--        web   DuesTab.tsx:537              (monthly_fee upsert)
--        mobil features/staff/inventory-alt/envanter-ortak.ts:155
--                                            (zimmet birim upsert — mobil AAB)
--      corumfit_sifirla_yedek / mac_yedek / mac_yedek_kaza YALNIZ sunucuda
--      yazılıyor (api/sync-corumfit-matches "sifirla" dalı, api/mac-yedek,
--      api/admin/mac-geri-yukle — hepsi createServerSupabaseClient →
--      service_role); bunlar revokeden ETKİLENMEZ, ama tablo PK'sı ortak
--      olduğu için club_settings bu dosyada KİLİTLENEMEZ.
--  S2. server.ts sessiz anon düşüşü ARTIK YOK (17.12 "BONUS FACİASI" düzeltmesi,
--      src/lib/supabase/server.ts:40-52). TASLAK §4.9'un "mümkünse kaldırın"
--      maddesi kapanmıştır; kalan koşul anahtarın Production'da tanımlı
--      olduğunun doğrulanmasıdır (ön koşul 5).
--  S3. AttendanceReport.tsx artık HİÇ yazmıyor (TASLAK'ın 107/111 satırları
--      kaldırılmış) — envanter 19.12 satır numaralarıyla yeniden sayıldı.
--  S4. DuesTab.tsx:486 yeni bir anonim silme noktası (dönem bazlı "Ödemeyi
--      İptal Et ve Sil", .in(ids) toplu) ve :537 yeni club_settings upsert'i
--      eklendi — TASLAK envanterinde yoktu.
--  S5. coaches'ta anon UPDATE zaten kapalı (FAZ1 revoke + FAZ1.1 yalnız
--      authenticated'a grant — 20261201140000:144). CoachesTab'ın 5 yazma
--      noktası yalnız Supabase oturumu olan (authenticated) panelde çalışır;
--      anon koç oturumunda update bugün de 42501 üretir. Bu dosya INSERT/
--      DELETE'yi ve authenticated UPDATE'yi de kapatarak kapatır.
--  S6. Yeni tablolarda (game_scores, game_round_claims, document_requests,
--      player_documents, refleks_weekly_rewards, yonetici_point_grants) RLS
--      AÇIK + istemci yazma politikası YOK ("POLİTİKA BİLEREK YOK" notları,
--      20261215010000 / 20261215040000 / 20261216180000 / 20261217020000 /
--      20261217102300) → istemci yazmaları ZATEN reddediliyor; ekstra revoke
--      gerekmiyor (aşağıdaki DOĞRULANDI bloğu). 2026-12-02'den sonra hiçbir
--      migration istemci rollerine tablo yetkisi VERMEDİ (grep kanıtı).
--  S7. 16→15: ana blok 15 tablo içeriyor; FAZ2B'nin 16 satırlık listesiyle
--      tek fark club_settings'tir (S1).
--
--  ============================================================
--  ÇALIŞTIRMA ÖN KOŞULLARI (hepsi ✅ olmadan ÇALIŞTIRMA YOK)
--  ============================================================
--  [ ] 1. WEB paneli: 15 tabloya ait 68 anonim yazma noktası API'ye taşındı.
--         19.12 envanteri (satır no bugünkü koddan):
--           PlayersTab.tsx        191,441,469,507,540,750 upd | 646,654 ins | 822 del
--           MatchResultsTab.tsx   345 match_results upsert(onConflict match_id),
--                                 398+514 players upd, 473 match_predictions upd
--           PlayerCardSection 461 | PlayerProfileTab 61   (players upd)
--           CoachesTab.tsx        72,128,174 upd | 207 ins | 250 del
--           DuesTab.tsx           301 ins | 376,486 del
--           TrainingsTab.tsx      175 upd | 226 ins | 383 del | 285 club_messages ins
--           TasksTab.tsx          438 ins | 541,774 upd | 581,632,669 del | 754 msg ins
--           MediaTab.tsx          221,231 ins | 266 del
--           NotificationsTab.tsx  312,338 del
--           SponsorsTab.tsx       130,182 upd | 138 ins | 204 del
--           QrAttendanceTab.tsx   138,184 ps upd (138 = toplu kapatma),
--                                 146 ps ins | 221 pa del | 244 pa ins
--           InventoryManager.tsx  jersey 479,788,1458 upd/1073 del/1147,1165 ins;
--                                 stock 491,833,1573 upd/1111 del/1334 ins;
--                                 logs  731,743,763 ins/1623,1641 del
--           ActivityLogsTab.tsx   212,244 del
--           (panel)/admin/page.tsx 853 activity_logs ins (logActivity ORTAK yardımcısı)
--           (genel)/iletisim:32 + (genel)/hesap-silme:33  club_messages ins (kamuya açık)
--         Kapanış kanıtı (sıfır sonuç beklenir; club_settings + storage
--         upload'ları bilinçli olarak bu kilidin dışındadır):
--           rg -U --multiline-dotall "\.from\(['\"][a-z_]+['\"]\)\s*\.(insert|upsert|update|delete)\(" \
--             src/components "src/app/(panel)" "src/app/(genel)"
--           (çok satırlı zincirler için uzun desen:
--            "\.from\(\s*['\"][a-z_]+['\"]\s*\)[\s\S]{0,300}?\.(insert|upsert|update|delete)\(")
--  [ ] 2. MOBİL: 4 nokta kapandı — clubDataService.ts:302,307,322
--         (prayer_sessions; StaffQrScreen → /api/admin/record) ve :516
--         match_results yedek dalı KALDIRILDI (upsert RPC'si canlıda
--         doğrulanmıştı). YENİ AAB Play'de yayılmadan web tarafı tek başına
--         yetmez: eski AAB kullanıcıları anon yazmaya devam eder.
--  [ ] 3. POST /api/feedback yazıldı ve iletisim + hesap-silme sayfaları
--         oraya bağlandı (club_messages'ın son kamuya açık anon insert'leri;
--         mesaj_tipi + sender_name sunucuda sabitlenir, hız sınırlı).
--         NOT: bu iki sayfa 19.12'de başka bir işin kapsamındaydı — taşıma
--         yapılmadan 3. satır ✅ sayılamaz.
--  [ ] 4. /api/admin/record boşlukları kapatıldı (TASLAK §4, 19.12'de hâlâ
--         AÇIK — route.ts okundu):
--           a) toplu silme yok (daima tek filtre.id; :376'lık .in(ids)
--              akışları: DuesTab 376/486, NotificationsTab 338,
--              ActivityLogsTab 244, TasksTab 669, QrAttendanceTab 221,
--              InventoryManager 1641) → ids[] (≤200) veya tablo-bazlı
--              güvenli filtre beyaz listesi eklensin;
--           b) prayer_sessions "kapat-aktif" dalı yok (QrAttendanceTab:138
--              .eq(is_active,true) + mobil createPrayerSession);
--           c) match_results upsert(onConflict:"match_id") dalı yok
--              (update yolu UUID filtre.id ister, MatchResultsTab:345
--              match_id ile yazar);
--           d) players insert'te welcome_bonus_claimed beyaz listede yok
--              (PlayersTab:603,642 yazar, fallback :655 düşürür) — uçta
--              sunucu "true" saysın;
--           e) club_messages.mesaj_tipi beyaz listede yok — uç işleme göre
--              sunucuda türetsin (duyuru/medya/sistem/iletisim).
--  [ ] 5. SUPABASE_SERVICE_ROLE_KEY Vercel Production'da tanımlı ve canlı
--         (server.ts sessiz anon'a düşmüyor — anahtar yoksa tüm API uçları
--         503 "config" verir). Smoke: /api/admin/record'a yetkili istek →
--         503 gelmemeli.
--  [ ] 6. Push token revokeleri BU DOSYADA DEĞİL (BEKLİYOR 2).
--  [ ] 7. Çalıştırdıktan sonra aşağıdaki DOĞRULAMA bloğu + panel smoke'ı +
--         club_settings anonim yazmasının HALA 200 olduğu teyit edilmediyse
--         iş bitmiş sayılmaz.
--
--  Etki: 15 tabloda istemci rollerinin (public/anon/authenticated) yazması
--  kapanır. SELECT'E dokunulmaz — panel, /sporcu ve kamu sayfaları anon
--  okumaya devam eder; realtime çalışmaya devam eder. Storage politikalarına
--  dokunulmaz. Fonksiyon/RPC yetkilerine dokunulmaz — pin-login
--  (verify_pin_login_rpc, update_player_pin_rpc anon'a açık) ve depolama
--  x-staff-session akışları bu dosyadan ETKİLENMEZ.
--  İdempotentir: GRANT/REVOKE ve DO blokları ikinci kez güvenle koşar.
-- =====================================================================

begin;

-- ---------------------------------------------------------------------
-- 0) ÖN ENVANTER: istemci rollerine yazma veren mevcut politikaları bas.
--    Revoke yetkiyi kapıdan keser; bu blok hiçbir şeyi kendisi düşürmez,
--    dashboard'dan elle açılmış bir yazma politikası varsa operatör görür.
--    (polcmd 'a' eski PG, 'i' PG17 — ikisi birden sayıldı.)
-- ---------------------------------------------------------------------
do $$
declare r record; n integer := 0;
begin
  for r in
    select cls.relname as tablo, pol.polname, pol.polcmd::text,
           pg_get_expr(pol.polqual, pol.polrelid) as using_expr
      from pg_policy pol
      join pg_class cls on cls.oid = pol.polrelid
      join pg_namespace ns on ns.oid = cls.relnamespace
     where ns.nspname = 'public'
       and pol.polcmd in ('a', 'i', 'w', 'd')
       and exists (
         select 1 from unnest(pol.polroles) pr
          where pr in (to_regrole('anon'), to_regrole('authenticated'),
                       to_regrole('public'), 0 /* PUBLIC */)
       )
     order by cls.relname, pol.polname
  loop
    n := n + 1;
    raise notice 'YAZMA POLİTİKASI (istemci rolü): % [%] cmd=% using=%',
      r.tablo, r.polname, r.polcmd, left(coalesce(r.using_expr,'-'),80);
  end loop;
  raise notice 'Toplam istemci-yazma politikası: % (2026-12-19 Migration denetiminde beklenti: 0; ', n;
  raise notice '  sıfır değilse dashboard''dan kim eklemiş inceleyin)';
end $$;

-- ---------------------------------------------------------------------
-- 1) service_role yazma güvencesi (idempotent; FAZ2 §1 ile birebir aynı).
--    Bu blok olmadan aşağıdaki revokeler API uçlarını da kırabilir.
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
  raise notice 'service_role yazma yetkisi tüm public tablolarında garanti edildi';
end $$;

-- ---------------------------------------------------------------------
-- 2) KOLON-DÜZEYİ UPDATE KALINTILARI (S1/S5 keşfi — TASLAK'TA YOKTU).
--    FAZ1, players (33 kolon) ve coaches (5 kolon) için GRANT UPDATE(kolon...)
--    verdi. Kolon yetkileri pg_attribute.attacl'de ayrı tutulur ve TABLO
--    düzeyindeki REVOKE bunları DÜŞÜRMEZ. Kilit 15 tabloda istemci rollerinin
--    kalan kolon-düzeyi UPDATE yetkilerini de teker teker geri alır.
--    (SELECT kolon yetkilerine dokunulmaz — okumalar açık kalacak.)
-- ---------------------------------------------------------------------
do $$
declare r record; n integer := 0;
begin
  for r in
    select cls.relname as tablo, att.attname as kolon,
           case m.grantee when 0 then 'public'
                else pg_get_userbyid(m.grantee) end as rol
      from pg_attribute att
      join pg_class cls   on cls.oid = att.attrelid
      join pg_namespace nsp on nsp.oid = cls.relnamespace
      cross join lateral aclexplode(att.attacl) as m
     where nsp.nspname = 'public'
       and att.attacl is not null
       and m.privilege_type = 'UPDATE'
       and cls.relname in ('players','club_messages','tasks_assignments','dues',
                           'prayer_sessions','prayer_attendance','match_results',
                           'match_predictions','coaches','equipment_logs',
                           'equipment_stock','jersey_sets','trainings','sponsors',
                           'activity_logs')
       and m.grantee in (0, coalesce(to_regrole('anon'),  0),
                            coalesce(to_regrole('authenticated'), 0))
     order by 1, 2
  loop
    execute format('revoke update (%I) on public.%I from %I', r.kolon, r.tablo, r.rol);
    n := n + 1;
    raise notice 'Kolon yetkisi geri alındı: %.% UPDATE -> %', r.tablo, r.kolon, r.rol;
  end loop;
  raise notice 'Toplam kolon-düzeyi istemci UPDATE yetkisi kapatıldı: % (FAZ1 dökümüne göre beklenen ~71: players 33 kolon x 2 rol + coaches 5 kolon x 1 rol; tekrar koşuşta 0)', n;
end $$;

-- ---------------------------------------------------------------------
-- 3) ASIL KİLİT — 15 tablo (FAZ2B listesi − club_settings, bkz. S1/S7).
--    PUBLIC'tan da alınıyor: Supabase kurulumlarında yetki bazen PUBLIC
--    üzerinden gelir; yalnız anon/authenticated kesmek o yolu açık bırakırdı.
--    (public'ten revoke, doğrudan yetkisi olan rolleri — service_role 1.
--    blokta garanti — ve tablo sahibini etkilemez.)
-- ---------------------------------------------------------------------

-- P1 — sporcu kimliği/puanı (panel: PlayersTab, MatchResultsTab, sporcu kartı)
revoke insert, update, delete on public.players             from public, anon, authenticated;
-- P1 — duyuru/push zinciri (panel: MediaTab, NotificationsTab, TasksTab,
--      TrainingsTab; kamuya açık: iletisim, hesap-silme → /api/feedback)
revoke insert, update, delete on public.club_messages       from public, anon, authenticated;
-- P1 — maç/görev duyurusu (TasksTab; corumfit senkronu service uçtan yazmaya devam eder)
revoke insert, update, delete on public.tasks_assignments   from public, anon, authenticated;
-- P1 — mali veri (DuesTab)
revoke insert, update, delete on public.dues                from public, anon, authenticated;
-- P1 — yoklama (web QrAttendanceTab + mobil StaffQrScreen; mobil AAB
--      yayılmadan bu iki satır ÇALIŞTIRILMAMALI)
revoke insert, update, delete on public.prayer_sessions     from public, anon, authenticated;
revoke insert, update, delete on public.prayer_attendance   from public, anon, authenticated;

-- P2 — skor ve puanlama (MatchResultsTab; tahmin insert'i zaten RPC'de,
--      skoru sunucu yazan corumfit rotası service_role'dür)
revoke insert, update, delete on public.match_results       from public, anon, authenticated;
revoke insert, update, delete on public.match_predictions   from public, anon, authenticated;
-- P2 — antrenör kayıtları (CoachesTab; anon UPDATE zaten kapalıydı — bkz. S5 —
--      bu satır insert/delete'yi ve authenticated UPDATE'yi de kapatır)
revoke insert, update, delete on public.coaches             from public, anon, authenticated;
-- P2 — envanter üçlüsü (InventoryManager)
revoke insert, update, delete on public.equipment_logs      from public, anon, authenticated;
revoke insert, update, delete on public.equipment_stock     from public, anon, authenticated;
revoke insert, update, delete on public.jersey_sets         from public, anon, authenticated;
-- P2 — antrenmanlar (TrainingsTab)
revoke insert, update, delete on public.trainings           from public, anon, authenticated;
-- P2 — sponsorlar (SponsorsTab)
revoke insert, update, delete on public.sponsors            from public, anon, authenticated;
-- P2 — işlem günlükleri (admin/page.tsx logActivity + ActivityLogsTab)
revoke insert, update, delete on public.activity_logs       from public, anon, authenticated;

commit;

-- =====================================================================
--  BEKLİYOR 1 — club_settings BU DOSYADA KİLİTLENMİYOR (S1)
--  Anon yazan CANLI sözleşmeler (19.12 kod kanıtı):
--    • web   InventoryManager.tsx:582,599  — zimmet birim listesi upsert'i
--    • web   DuesTab.tsx:537               — monthly_fee upsert'i
--    • mobil envanter-ortak.ts:155         — zimmet birim upsert'i (yayındaki AAB)
--  Sunucu tarafı anahtarlar (corumfit_sifirla_yedek, mac_yedek, mac_yedek_kaza)
--  service_role uçlardan yazılıyor; bu akışlar aşağıdaki satır açılırken de
--  kapanırken de etkilenmez.
--  AÇILMA KOŞULU: üç anonim nokta da /api/admin/record'un club_settings
--  filtre.key dalına (hazır) taşındığında + eski AAB'mdaki zimmet yolu
--  güncellendiğinde bu satır yorumdan çıkarılır.
--
--  revoke insert, update, delete on public.club_settings   from public, anon, authenticated;
-- =====================================================================

-- =====================================================================
--  BEKLİYOR 2 — AYRI TAKVİM (BU DOSYAYLA BİRLİKTE KOŞTURULMAZ)
--  Push token INSERT/UPDATE/DELETE: FAZ2A yalnız SELECT'i kapattı.
--  Mobil push.ts /api/push/register kullanıyor ANCAK Play'deki eski AAB
--  kurulumları hâlâ doğrudan yazıyor. Ön koşullar (docs/FAZ2.md §2.7):
--    a) yeni AAB Play'de yayında ve aktif kullanıcıların çoğu güncel;
--    b) sunucu günlüğünde birkaç gündür temiz push/register kaydı;
--    c) token tablosu satır sayısı güncel (club-push.ts temizliği çalışıyor).
--
--  revoke insert, update, delete on public.player_push_tokens from public, anon, authenticated;
--  revoke insert, update, delete on public.admin_push_tokens  from public, anon, authenticated;
-- =====================================================================

-- =====================================================================
--  DOĞRULANDI — ZATEN KAPALI OLANLAR (bu dosya yalnız teyit eder)
--  * membership_requests UPDATE/DELETE → 20261201120000 §7d; INSERT → §FAZ2A 3
--  * player_credentials / coach_credentials → 20261201140000 + FAZ2A §2
--  * push token SELECT → FAZ2A §4
--  * Puanlama RPC'leri service_role'e kilitli (20261201190000, 20261201200000,
--    20261216180000, 20261217020000); giriş RPC'leri anon'a AÇIK KALIR
--    (verify_pin_login_rpc, update_player_pin_rpc — bu dosyaya dokunmaz).
--  * RLS AÇIK + istemci yazma politikası YOK ("POLİTİKA BİLEREK YOK"):
--      game_scores (20261215040000:35), game_round_claims (20261217102300:43),
--      document_requests + player_documents (20261215010000:44-45),
--      refleks_weekly_rewards + yonetici_point_grants (20261216180000,
--      20261217020000). Yazmalar yalnız /api/player/game, /api/documents,
--      /api/refleks-odul, /api/admin/yonetici-bonus (service_role).
--  * coaches UPDATE anon'da zaten kapalıydı (S5).
--  * 2026-12-02'den sonraki hiçbir migration istemci rollerine tablo
--    yetkisi vermedi (tüm migration'larda grant/insert/update/delete grep'i
--    20261212000000+ için boş döndü).
-- =====================================================================

-- =====================================================================
--  DOĞRULAMA (çalıştırdıktan sonra, publishable/anon anahtarla)
--  Beklenen YAZMA: 401/403 + PostgreSQL 42501. OKUMALAR 200 kalmalı.
-- =====================================================================
-- for T in players club_messages tasks_assignments dues prayer_sessions \
--     prayer_attendance match_results match_predictions coaches \
--     equipment_logs equipment_stock jersey_sets trainings sponsors \
--     activity_logs; do
--   curl -s -o /dev/null -w "$T YAZMA: %{http_code}\n" \
--     -X POST "$SUPABASE_URL/rest/v1/$T" \
--     -H "apikey: $ANON" -H "Authorization: Bearer $ANON" \
--     -H "Content-Type: application/json" -d '{}'
--   curl -s -o /dev/null -w "$T OKUMA: %{http_code}\n" \
--     "$SUPABASE_URL/rest/v1/$T?select=id&limit=1" \
--     -H "apikey: $ANON" -H "Authorization: Bearer $ANON"
-- done
--
--  KİLİTLİ OLMAYANLAR (kontrol — bunlar BOZULMAMALI):
--   club_settings upsert (panel Zimmet + DuesTab aylık aidat)  → hâlâ 200/201
--   POST /rest/v1/match_results service başlığıyla              → 201 (API yolu)
--   verify_pin_login_rpc (pin-login)                            → 200
--   storage upload (x-staff-session akışları)                   → bozulmadı
--
--  Panel smoke (hepsi /api uçlarından 200 dönmeli):
--   kadro düzenle/ekle/sil, aidat yaz+sil, duyuru at+sil, yoklama aç/işaretle/
--   kapat, malzeme teslim+iade+set sil, maç sonucu gir, koç düzenle, sponsor
--   ekle, son N log temizle, corumfit senkron + sıfırla(yedekle), iletisim +
--   hesap-silme formu, sporcu kartı/görsel güncelle, mobil StaffQr (yeni AAB).
--
--  GERİ ALMA (acil durum — tek tabloyu geri aç, sorunu kapat, tekrar kapat):
--    grant insert, update, delete on public.<tablo> to anon, authenticated;
--    NOT 1: players/coaches'ta kolon-düzeyi yetkiler bu dosyayla SİLİNDİ;
--      table-level grant acil durumu çözer. FAZ1'in kolon listesinin tarihi
--      kaydı 20261201120000:499,512'dedir (uzun süre açık kalacaksa oradan
--      kolon kolon yeniden verin).
--    NOT 2: coaches status-quo'su yalnız-authenticated UPDATE idi (S5);
--      acil rollback yukarıdaki satır anon'a da açar — iş bitince tekrar
--      kapatın.
--    NOT 3: service_role güvencesi ayrı dosyalarda da var (FAZ2 §1) — bu
--      dosya yalnız tekrarlar, geri almayı gerektirmez.
-- =====================================================================
