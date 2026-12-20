-- ============================================================================
-- 20261220190000 — K2 FAZ 2: SELECT KİLİDİ (PII okumasını anon'dan kesme)
-- ⛔ KAPILI — aşağıtaki ÜÇ kapı doğrulanmadan ÇALIŞTIRILMAZ.
--    Yürütme sırası ve gerekçe: docs/K2-OKUMA-GOÇU.md (bölüm f).
--
--  KAPILAR (koşmadan önce bu üçlüyü doğrula):
--    [ ] 1. Web okuma göcü deploy edildi VE FAZ 1
--           (20261220180000_k2_gorunum_hazirlik.sql) CANLIDA ZATEN KOŞTU:
--           public okumalar players_halka / coaches_halka + açık kolon
--           listelerine geçti; panel PII okumaları personel uçlarına geçti.
--           (Kod view'lara muhtaç — FAZ 1 koşmadıysa bu kapı zaten bozuk.)
--           Env: docs/K2-OKUMA-GOÇU.md (a)(b)(c).
--    [ ] 2. Mobil okuma göcü yeni AAB'de ve Play yayılımı yeterli
--           (kriter push token takvimiyle aynı: docs/FAZ2.md §2.7 — aktif
--           kullanıcıların çoğu güncel; eski AAB hâlâ players/prayer_*
--           tablolarını select("*") ile doğrudan okuyor, revoke onu ANINDA
--           kırar — eski AAB'ler kadro/yoklama/talep ekranlarını o anda
--           kaybeder; Supabase log'unda eski kalıp okumalar birkaç gündür
--           seyrekleşmiş olmalı).
--    [ ] 3. SUPABASE_SERVICE_ROLE_KEY Vercel Production'da tanımlı
--           (yeni okuma uçları service_role ile çalışıyor).
--
--  ============================================================
--  NEDEN İKİ DOSYAYA BÖLÜNDÜ — DEPLOY KİLİDİNİN KALDIRILIŞI
--  ============================================================
--  Eski tek taslak (20261220180000_k2_select_daraltma.sql) view'ları yaratıp
--  aynı dosyada revoke da yapıyordu: kod view'lar varken deploy edilebilir,
--  revoke ise AAB yayılımını beklemek ZORUNDA — tek dosya ikisini aynı anda
--  zorunlu kılıp SQL'i hiç koşulamaz hale getiriyordu (deploy kilidi).
--  FAZ 1 (20261220180000_k2_gorunum_hazirlik.sql) kapısızdır ve HER ZAMAN
--  güvenle koşar (view'lar + servis güvenceleri); BU dosya yalnız YIKICI
--  yarım içerir (kolon-ACL temizliği + tablo revoke'ları + RPC kilidi) ve
--  kapının arkasında bekler. Eski taslağın §0 service_role güvencesi ve
--  §0.5 şema enanteri ekleyici olduğu için FAZ 1'e taşındı.
--
--  ============================================================
--  BU DOSYA NEDEN VAR — KANIT ZİNCİRİ (ölçülen gerçek)
--  ============================================================
--  FAZ 1 (20261201120000) PII'yi KOLON yetkisiyle gizlemeye çalıştı:
--      revoke select on players/coaches ... (satır 461, 486)
--      grant select (PII'siz 31 kolon) on players to anon (satır 464-471)
--      grant select (... parent_phone, birth_date, tff_kisi_id, license_no,
--                    bound_device_id ...) on players to authenticated  (475-483)
--      grant select (id, full_name, assigned_groups, is_active, created_at)
--                    on coaches to anon (488)
--      grant select (... coach_code ..., phone ...) on coaches
--                    to authenticated (489)
--  FAZ 1.1 (20261201140000) "select(*) 42501 vermesin" diye TABLO düzeyi
--  SELECT'i geri verdi ve FAZ 1'in kolon planını fiilen İPTAL etti:
--      grant select on public.players to anon, authenticated (satır 138)
--      grant select on public.coaches to anon, authenticated (satır 139)
--  Sonuç (K2, 19.12 denetimi): publishable/anon anahtar bugün
--      players.parent_phone / birth_date / license_no / tff_kisi_id /
--      bound_device_id  + coaches.phone / coach_code
--  kolonlarını TAM TABLO olarak okuyabiliyor; membership_requests,
--  prayer_sessions, prayer_attendance satırları da anon'a açık.
--  (FAZ2.md §2.4 bunu "yapılacak" olarak tutuyor; 20261219120000 dosyası
--   "UYGULANMADI — SELECT daraltması (SIRA 4) ayrı iş" notuyla dokunmadı.)
--
--  Kolon yetkileriyle gizleme Postgres'te İKİ kez kanıtlanmış şekilde çalışmaz
--  (yetkiler toplamdır; tablo SELECT'i varsa kolon revoke'u hiçbir şey gizlemez
--  — FAZ1.1 başlığı + 20261219120000 §2 dersi). Tek doğru yol FAZ1.1'in kendi
--  notunda yazılı: "gerçek çözüm: PII kolonlarını ayırmak VEYA view".
--  Çözümün VIEW yarımı FAZ 1'de kuruldu (players_halka / coaches_halka —
--  PII kolonları tablodan DÜŞMÜYOR, yazma göçleri + RPC'ler kolon adlarına
--  bağımlı). "İstemci tabloya hiç erişemesin" yarımı — yani K2'yi gerçekten
--  kapatan kilitleme — BU dosyadır.
--
--  ============================================================
--  REALTIME UYARISI — EN AĞIR YAN ETKİ, SESLİ OKU
--  ============================================================
--  postgres_changes aboneliği, abone rolüyle ANA TABLO üzerinde yetki
--  sorgusu çalıştırır: rolün tablo düzeyinde SELECT'i yoksa o tablonun
--  olayları aboneliğe DÜŞER ("SUBSCRIBED" görünür, olay gelmez — sessiz
--  ölüm). VIEW'lar olay üretmez; kanal tablo-bazlıdır. Bu dosya
--  players/coaches/membership_requests/prayer_* SELECT'ini kapattığı için
--  bu beş tablonun anon realtime olayları BİLEREK kesilir.
--
--  Etkilenen abonelikler (20.12 envanteri, satırlar kod üzerinden doğrulandı):
--    WEB (tümü refetch-tetikli; payload'tan PII/alan okuyan abone yok):
--      src/lib/realtime-club.ts:97-134 (kanal "ikbalspor-live-sync": players
--        + prayer_attendance; kullanıcısı InventoryManager.tsx:678),
--      src/app/(genel)/HomeView.tsx:388-396 ("web-home-live"; players +
--        kalan tasks/match_results/club_messages),
--      src/app/(genel)/kadro-kur/page.tsx:346-356 ("web-squad-builder-live";
--        YALNIZ players'a abone — kesintide tek başına ölür, yerine odakta
--        tazeleme/periyodik çekme konur),
--      src/app/(panel)/admin/page.tsx:860-870+ ("web-admin-<role>"; players/
--        membership_requests/prayer_*/coaches kesilir, dues+tasks kalır),
--      src/app/(panel)/sporcu/page.tsx:434-444+ ("web-sporcu-<pid>"; players/
--        prayer_* kesilir, dues(filterli)/tasks/trainings kalır),
--      src/components/ikbal/MatchPredictionCard.tsx:301-311
--        ("web-match-predictions-live"; players kesilir, 3 tablo kalır).
--    MOBİL src/hooks/useClubRealtime.ts:55-76 (kanal "ikbalspor-mobile-sync-N";
--          staff-home + staff-score + staff-qr genel abonelikleri players /
--          prayer_sessions / prayer_attendance'ı İÇERİR — payload'ı bu tablolar
--          için refetch/tazeleme dışında okuyan ekran yok) ve
--          src/features/staff/StaffQrScreen.tsx:257-287 (kanal
--          "staff-qr-attendance-<id>", filter session_id=eq. — handler SADECE
--          silentReload() çağırır ve 278-280'de ZATEN 3 sn'lik sessiz polling
--          paralel çalışıyor).
--
--  DEĞERLENDİRİLEN SEÇENEKLER:
--    A) Realtime'lı tablolarda (en azından players'ta) süreli tablo SELECT'i
--       bırak, realtime view/broadcast'a taşınınca kapat → REDDEDİLDİ:
--       players'ta tablo SELECT'i = PII'nin tamamı açık demek; K2'nin
--       kendisi kapanmaz. "Süre"nin bitişi takvim değil AAB yayılımı;
--       emsal: push token "süresi" 19.12'den beri açık (20261219120000
--       BEKLİYOR 2). Yarım önlem burada tam açıklık demek.
--    B) Anon'a tablo SELECT'i yerine PII'siz AÇIK KOLON SELECT'i ver,
--       abonelikleri kolon beyaz listesiyle sürdür → REDDEDİLDİ: PostgREST
--       kolon yetkisine uyar ama Realtime'ın yetki sorgusunun kolon
--       beyaz listesiyle çalıştığı bu projede hiç doğrulanmadı; kolon
--       ACL'i sessizce olay düşürürse teşhisi en zor arızayı üretiriz.
--       Ayrıca FAZ 1'in çöpe giden kolon-ACL katmanını geri getirir.
--    C) (SEÇİLEN) Tam revoke + olay kaybını mimariyle yut:
--       • Her iki depodaki TÜM players/prayer_* abonelikleri "değişti →
--         yeniden çek" kalıbında; hiçbir ekran bu beş tablonun olay
--         payload'ındaki alana davranış bağlamadı. Aynı kanalda KAPATILMAYAN
--         tablolar da var (club_messages, tasks_assignments, match_predictions,
--         dues) — sporcu ana / panel ana / ana sayfa canlılığı bu tabloların
--         olaylarıyla çalışmaya devam eder; yalnız "sadece players değişti"
--         tetiklemesi düşer (en kötü: ~bir sonraki açık-tablolu olaya veya
--         ekran tazelemesine kadar bayat kadro — kadro zaten nadir değişir).
--       • En canlı ekran (mobil staff-qr) BİLE 3 sn'lik sessiz polling ile
--         çalışıyor (StaffQrScreen.tsx:278-280); realtime kesintisi en kötü
--         ~3 sn gecikme demektir. Yine de prayer_* okumaları yeni
--         personeliDogrula uçlarına taşınıyor (docs/K2-OKUMA-GOÇU.md (c)/(d))
--         ve her işaretleme sonrası yenileme uca bağlanır.
--       • Orta vade kalıcı çözüm (ayrı iş kalemi): view-uyumlu yayın —
--         sunucu tarafında tetikleyiciden pg_notify('realtime:<kanal>') →
--         istemcide channel.on('broadcast'). Bu, tablo SELECT'ine hiç
--         ihtiyaç duymaz; SIRA olarak FAZ2.md §2.7'ye "SIRA 6" işlenmeli.
--       GEREKÇE: K2 ancak revoke ile kapanır; refetch-only tüketicilerde
--       olay kaybının UX bedeli ~sıfır, tek gerçek tüketici (staff-qr)
--       zaten API'ye taşınıyor.
--
--  ============================================================
--  ÇALIŞTIRMA SIRASI (özet — detay docs/K2-OKUMA-GOÇU.md §f)
--  ============================================================
--  1) FAZ 1 (20261220180000_k2_gorunum_hazirlik.sql) canlıda KOŞTU;
--  2) docs/K2-OKUMA-GOÇU.md (a)-(d) kod göçü web'de deploy + okuma uçları
--     canlı;  3) mobil göç + yeni AAB yayıldı (kapı 2);  4) BU DOSYA;
--  5) aşağıdaki DOĞRULAMA bloğu + panel/kamu/mobil smoke;
--  6) K1 yazma kilidi (20261219120000 — kendi kontrol listesiyle; teknik
--     olarak bu dosyadan bağımsız/sırasız, planlanan sıra SONRA).
--  Bu dosya yalnız SELECT ve finalize_match_score_rpc EXECUTE'a dokunur;
--  INSERT/UPDATE/DELETE ve RLS'e dokunmaz (yazma kilidi 20261219120000'nin
--  işidir). service_role güvencesi FAZ 1 §0'da önceden garanti edildi.
--  İdempotentir: grant/revoke'lar tekrar koşuşta hatasız, DO blokları
--  temizlik sonrası 0 satırla döner.
-- ============================================================================

begin;

-- (0) service_role güvencesi + şema enanteri FAZ 1'dedir
--     (20261220180000_k2_gorunum_hazirlik.sql §0/§0.5) — ekleyici oldukları
--     için kapatmayı beklemezler, oradan buraya taşınmadı.

-- ---------------------------------------------------------------------
-- 2) KOLON-DÜZEYİ SELECT KALINTILARI — 20261219120000 §2'nin okuma eşleniği.
--    FAZ 1, players/coaches için GRANT SELECT(kolon...) verdi
--    (20261201120000:464,475,488,489). Kolon yetkileri pg_attribute.attacl'de
--    ayrı durur; TABLO düzeyindeki REVOKE onları DÜŞÜRMEZ. Bu blok olmadan
--    `revoke select on players` sonrası authenticated, FAZ1 listesinden
--    parent_phone/birth_date/tff_kisi_id/license_no/bound_device_id okumaya
--    devam ederdi (20261201120000:475-483) — yani K2 yarık kalırdı.
--    (20261219120000 yalnız UPDATE kolon ACL'lerini temizlemişti; SELECT
--     orada bilinçli olarak "okumalar açık kalacak" diye bırakılmıştı.)
-- ---------------------------------------------------------------------
do $$
declare r record; n integer := 0;
begin
  for r in
    select cls.relname as tablo, att.attname as kolon,
           case m.grantee when 0 then 'public'
                else pg_get_userbyid(m.grantee) end as rol
      from pg_attribute att
      join pg_class cls     on cls.oid = att.attrelid
      join pg_namespace nsp on nsp.oid = cls.relnamespace
      cross join lateral aclexplode(att.attacl) as m
     where nsp.nspname = 'public'
       and att.attacl is not null
       and m.privilege_type = 'SELECT'
       and cls.relname in ('players','coaches','membership_requests',
                           'prayer_sessions','prayer_attendance')
       -- to_regrole YOK rol için NULL döner; `grantee IN (..., NULL)` o rolü
       -- sessizce atlar (20261219120000'deki coalesce(...,0) kalıbı PUBLIC'i
       -- de yakaladığı için burada kasıtlı olarak kullanılmadı).
       and m.grantee in (0, to_regrole('anon'), to_regrole('authenticated'))
     order by 1, 2
  loop
    execute format('revoke select (%I) on public.%I from %I', r.kolon, r.tablo, r.rol);
    n := n + 1;
    raise notice 'K2 — kolon yetkisi geri alındı: %.% SELECT -> %', r.tablo, r.kolon, r.rol;
  end loop;
  raise notice 'K2 — toplam kolon-düzeyi SELECT kapatıldı: % (FAZ1 dökümüne göre beklenen ~79: players 31(anon)+36(authenticated) + coaches 5(anon)+7(authenticated); PIN kolonları FAZ1.1de düştüğü için eksik satır normaldir; tekrar koşuşta 0)', n;
end $$;

-- ---------------------------------------------------------------------
-- 3) ASIL KAPATMA — beş tabloda istemci SELECT'i sıfır.
--    PUBLIC'tan da alınıyor (Supabase'te yetki bazen PUBLIC üzerinden
--    gelir; 20261219120000 §3 gerekçesi aynen geçerli).
--    View'lar (players_halka / coaches_halka) FAZ 1'de kuruldu ve bu
--    revoke'lardan ETKİLENMEZ (definer semantik — sahibi postgres tabloya
--    erişmeye devam eder); kamu kesintisiz view'dan okur.
--    * players/coaches   → kamu artık players_halka / coaches_halka okur;
--                          panel PII'yi personel ucundan.
--    * membership_requests → istemci okuması YOK (onay /api/requests/decide,
--                          liste yeni GET /api/admin/requests — bkz. goç docs).
--                          INSERT zaten FAZ2A'da kapandı (20261201180000:137),
--                          UPDATE/DELETE FAZ1'de (20261201120000:522) —
--                          tablo böylece istemciye tamamen kapanır; kayıt
--                          formu service-role yazmaya devam eder.
--    * prayer_sessions/prayer_attendance → kamu okuması yok; panel/mobil
--                          staff ekranları GET /api/admin/prayer-sessions
--                          (yeni) + mevcut POST /api/admin/prayer-history
--                          (toplu temizleme) uçlarına taşındıysa çalışır.
--    REALTIME: bu satırlar yukarıdaki "REALTIME UYARISI"ndaki olay kesimini
--    üretir — bilinen ve kabul edilmiş bedel (seçenek C).
-- ---------------------------------------------------------------------
revoke select on public.players             from public, anon, authenticated;
revoke select on public.coaches             from public, anon, authenticated;
revoke select on public.membership_requests from public, anon, authenticated;
revoke select on public.prayer_sessions     from public, anon, authenticated;
revoke select on public.prayer_attendance   from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 4) finalize_match_score_rpc → yalnız service_role (K1 kapanışının SQL
--    ayağı). Bu RPC HİÇBİR migration'da tanımlı değil (grep boş); canlı DB'de
--    elle oluşturuldu — imzası /api/admin/match-score/route.ts:119-131
--    sözleşmesinden: (p_match_title text, p_actual_home int,
--    p_actual_away int, p_actual_scorer_name text). Ad-bazlı DO bloku tüm
--    overloadları tarar (FAZ1:316-326 deseni); SIRA: /api/admin/match-score
--    ucu (personeliDogrula) deploy edilmiş olmalı — route.ts repoda, yayın
--    doğrulandı (K1, 19.12; kapı 1 kapsamındadır).
-- ---------------------------------------------------------------------
do $$
declare r record; n integer := 0;
begin
  for r in
    select p.oid::regprocedure::text as sig
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = 'finalize_match_score_rpc'
  loop
    execute format('revoke all on function %s from public, anon, authenticated', r.sig);
    execute format('grant execute on function %s to service_role', r.sig);
    n := n + 1;
    raise notice 'K2 — finalize_match_score_rpc service_role''e kilitlendi: %', r.sig;
  end loop;
  if n = 0 then
    raise warning 'K2 — finalize_match_score_rpc bulunamadı! Route ''dan çağrılıyor '
      '(api/admin/match-score/route.ts:124) ama pg_proc''ta yok; imzayı canlıda '
      'kontrol edin — RPC yoksa maç skoru ucu zaten bozuk demektir.';
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 5) PostgREST'a duyur (acl değişti; view'lar FAZ 1'de duyurulmuştu ama
--    bu bildirim tekrar zararsızdır).
-- ---------------------------------------------------------------------
notify pgrst, 'reload schema';

commit;

-- =====================================================================
--  DOĞRULAMA (Supabase SQL editörü — publishable/anon curl'ler aşağıda)
--  View'ların varlığı/PII'sizliği FAZ 1'in DOĞRULAMA bloğunda; buradakiler
--  KAPATMA sonrası durumu doğrular.
-- =====================================================================
--  (a) Tablo ACL'leri — players/coaches/membership_requests/prayer_*
--      relacl'inde anon/authenticated/public GÖRÜNMEMELİ; *_halka view'larında
--      anon+authenticated=SELECT görünmeli (FAZ 1'den beri; regresyon):
--      select relname, relacl from pg_class
--       where relnamespace = 'public'::regnamespace
--         and relname in ('players','coaches','membership_requests',
--                         'prayer_sessions','prayer_attendance',
--                         'players_halka','coaches_halka');
--
--  (b) Kolon yetkisi kalıntısı — İKİSİ DE 0 SATIR dönmeli:
--      select table_name, grantee, privilege_type
--        from information_schema.column_privileges
--       where table_schema = 'public'
--         and table_name in ('players','coaches','membership_requests',
--                            'prayer_sessions','prayer_attendance')
--         and privilege_type = 'SELECT'
--         and grantee in ('anon','authenticated','public');
--      select * from information_schema.column_privileges
--       where table_schema='public' and table_name='players'
--         and grantee in ('anon','authenticated')
--         and column_name in ('parent_phone','birth_date','license_no',
--                             'tff_kisi_id','bound_device_id');
--
--  (c) RPC — proacl yalnız service_role göstermeli:
--      select p.oid::regprocedure, p.proacl
--        from pg_proc p join pg_namespace n on n.oid = p.pronamespace
--       where n.nspname='public' and p.proname='finalize_match_score_rpc';
--      (GİRİŞ RPC'leri bilinçli açık kalır — verify_pin_login_rpc /
--       update_player_pin_rpc anon'a AÇIK; bu dosya onlara dokunmaz.)
--
--  (d) Anon smoke (publishable anahtar; $A = anon, $U = proje URL'si):
--      NOT: FAZ 1'den sonra halka curl'leri 200'dü ve players select=*
--      HÂLÂ 200'dü; bu dosyadan sonra tablo curl'leri 401/42501'e dönmeli,
--      halka 200 kalmalı (regresyon).
--      curl -s -o /dev/null -w "players(*)      %{http_code}\n" \
--        "$U/rest/v1/players?select=*&limit=1" \
--        -H "apikey: $A" -H "Authorization: Bearer $A"                    -- 401/42501
--      curl -s -o /dev/null -w "players(PII)    %{http_code}\n" \
--        "$U/rest/v1/players?select=parent_phone&limit=1" \
--        -H "apikey: $A" -H "Authorization: Bearer $A"                    -- 401/42501
--      curl -s -o /dev/null -w "halka(*)        %{http_code}\n" \
--        "$U/rest/v1/players_halka?select=*&limit=1" \
--        -H "apikey: $A" -H "Authorization: Bearer $A"                    -- 200, PII yok
--      curl -s "$U/rest/v1/players_halka?select=parent_phone&limit=1" \
--        -H "apikey: $A" -H "Authorization: Bearer $A" \
--        -o /dev/null -w "halka(PII)        %{http_code}\n"               -- 400 (kolon yok)
--      curl -s -o /dev/null -w "coaches_halka   %{http_code}\n" \
--        "$U/rest/v1/coaches_halka?select=*&limit=1" \
--        -H "apikey: $A" -H "Authorization: Bearer $A"                    -- 200, phone yok
--      for T in membership_requests prayer_sessions prayer_attendance \
--               player_credentials coach_credentials; do
--        curl -s -o /dev/null -w "$T %{http_code}\n" \
--          "$U/rest/v1/$T?select=id&limit=1" \
--          -H "apikey: $A" -H "Authorization: Bearer $A"; done             -- hepsi 401
--      curl -s -o /dev/null -w "finalize_rpc    %{http_code}\n" \
--        -X POST "$U/rest/v1/rpc/finalize_match_score_rpc" \
--        -H "apikey: $A" -H "Authorization: Bearer $A" \
--        -H "Content-Type: application/json" -d '{}'                       -- 401/42883(rol)
--
--  (e) REALTIME beklentisi (kabul edilen bedel): kamu sayfası açıkken
--      players satırı güncelle → aboneye olay GELMEMELİ; club_messages
--      duyurusu at → olay GELMELİ (kapanmayan tablolar çalışıyor).
--      staff-qr ekranında canlı liste polling/odak-tazeleme ile dolmalı.
--
--  (f) Uçlar: /api/admin/requests, /api/admin/prayer-sessions,
--      /api/admin/players, /api/admin/coaches, /api/admin/match-score
--      personel çereziyle 200; çerezsiz 401.

-- =====================================================================
--  GERİ ALMA (acil durum — tek tabloyu geri aç, sorunu kapat, tekrar kapat)
--    grant select on public.<tablo> to anon, authenticated;
--    NOT 0: FAZ 1 (20261220180000_k2_gorunum_hazirlik.sql) GERİ ALINMAZ —
--      view'lar tablo açıkken de kapalıyken de zararsızdır.
--    NOT 1: FAZ1 kolon ACL'leri bu dosyayla SİLİNDİ (§2); tablo-düzeyi geri
--      açış FAZ1'in PII'siz kolon planını da geri vermez — acil durum tam
--      tablo erişimi demektir, mümkün olan en kısa süre tutun.
--    NOT 2: RPC geri alma (yalnız finalize_match_score_rpc'nin web ucu
--      gerçekten bozuksa):
--      grant execute on function <pg_proc'taki imza> to anon, authenticated;
--      (sonra bu dosyayı tekrar koşup yeniden kilitle.)
-- =====================================================================
