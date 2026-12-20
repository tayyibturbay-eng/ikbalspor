-- ============================================================================
-- 20261220180000 — K2 FAZ 1: GÖRÜNÜM HAZIRLIĞI (players_halka / coaches_halka)
--
-- UYGULAMA: bu dosya HER ZAMAN güvenle çalıştırılabilir (sıra gözetimsiz,
-- kod deploy'undan önce de sonra da) — 20261219180000'in "HER ZAMAN" başlığı
-- ile aynı sınıf:
--   * Yalnız EKLEYİCİ iş yapar: service_role güvencesi + şema enanteri
--     (NOTICE) + iki PII'siz view ve SELECT yetkileri. Tablolarda veya
--     kolonlarda HİÇBİR ŞEYİ GERİ ALAN (revoke) bir satır, kolon-ACL
--     temizliği YOK — mevcut anon/authenticated okumaları bu SQL'den sonra
--     da aynen çalışmaya devam eder. K2 kapatması (revoke'lar) ⛔ kapılı
--     FAZ 2'nin işidir: 20261220190000_k2_select_kilidi.sql.
--   * İdempotentir: view'lar create or replace; yetki blokları tekrar
--     koşuşta hatasız döner.
--   * Kod bu dosyaya MUHTAÇ (okuma göcü view'lardan okuyacak), ters
--     bağımlılık YOK — view'ları henüz hiçbir kod okumasa da zararsız.
--     Bu yüzden sıra (docs/K2-OKUMA-GOÇU.md §f): FAZ 1 → web deploy →
--     mobil AAB → yayılım eşiği → FAZ 2.
--   * Dosya sonunda `notify pgrst, 'reload schema'` var: view'lar koşu
--     anında API'den sorgulanabilir olur (kullanıma hazır).
--   * Bu dosyadaki TEK revoke, iki YENİ VIEW NESNESİNİN kendisine yöneliktir
--     (default-privileges fazlalıklarının sıfırlanması — gerekçe §1); hiç-
--     bir istemci okuma yetkisi geri alınmaz.
--   * KANIT ZİNCİRİ ("K2 neden hâlâ açık"), REALTIME UYARISI ve
--     değerlendirilen seçenekler FAZ 2 başlığında; bu dosyanın kapsamı
--     yalnızca view'ları kurmak.
-- ============================================================================

begin;

-- ---------------------------------------------------------------------
-- 0) service_role güvencesi (idempotent; 20261201180000 §1 deseni).
--    Yeni okuma uçları view'dan değil service_role okumalarıyla çalışıyor;
--    FAZ 2 kapatmaları API uçlarını (service_role) vurmamalı. Şimdiden
--    garanti — FAZ 2'ye yarık kalmaz. (Eski taslağın §0 bloğu buraya
--    taşındı: grant'ler ekleyicidir, kapatmayı beklemez.)
-- ---------------------------------------------------------------------
do $$
declare r record;
begin
  for r in
    select c.oid::regclass as tbl
      from pg_class c join pg_namespace ns on ns.oid = c.relnamespace
     where ns.nspname = 'public' and c.relkind in ('r','p')
       and c.relname in ('players','coaches','membership_requests',
                         'prayer_sessions','prayer_attendance')
     order by 1
  loop
    execute format('grant select, insert, update, delete on %s to service_role', r.tbl);
  end loop;
  raise notice 'K2 FAZ1 — service_role yetkisi 5 hedef tabloda garanti edildi';
end $$;

-- ---------------------------------------------------------------------
-- 0.5) KOLON ENANTERİ (log) — view listesini şema ile kıyaslamak için.
--      Çalıştırma sonrası bu NOTICE'ları oku: view'da eksik NON-PII kolon
--      varsa kamu ekranı sessiz veri kaybeder → view'a ekle ve bu dosyayı
--      tekrar koş (idempotent).
--      PII kolonları (parent_phone, birth_date, license_no, tff_kisi_id,
--      bound_device_id, coaches.phone, coaches.coach_code, coaches.is_admin)
--      view'a ASLA eklenmez.
-- ---------------------------------------------------------------------
do $$
declare r record;
begin
  for r in
    select table_name,
           string_agg(column_name, ', ' order by ordinal_position) as kolonlar
      from information_schema.columns
     where table_schema = 'public'
       and table_name in ('players','coaches','membership_requests',
                          'prayer_sessions','prayer_attendance')
     group by table_name
     order by table_name
  loop
    raise notice 'K2 ENANTER %.%: %', 'public', r.table_name, r.kolonlar;
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- 1) KAMU VIEW'LARI — PII'siz kadro ve antrenör listesi.
--    View sahibi (postgres) tabloya erişir; istemci view'a erişir, tabloya
--    erişemez. security_invoker BİLEREK kullanılmadı: invoker modunda view,
--    çağıranın ANA TABLO yetkisini ister — FAZ 2'nin 3. bloku
--    (20261220190000) onu kaldıracağı için view ancak definer (sahibine
--    devreden) semantiğiyle çalışır.
--
--    NOT (PostgREST embed): `player:players(full_name)` tarzı FK embed'leri
--    view üzerinden ÇALIŞMAZ (view'da FK yok, PostgREST ilişkiyi çözemez).
--    Kamu/panel çağrıları view + istemci-join'e göçtü; view'a @foreignKey
--    akıllı-yorumu EKLEME — players ve players_halka arasında çift ilişki
--    belirsizliği üretir (PGRST200 ailesi).
-- ---------------------------------------------------------------------
-- KOLON LİSTESİ KAYNAĞI (20.12 kod taraması): FAZ1 anon kolon listesi
-- (20261201120000:464-471) + welcome_bonus_claimed (20261212000000:11)
-- + secondary_age_group (20261215020000:19)
-- + MatchResultsTab'ın ödüle baktığı points.
-- own_category_matches_count / nationality_status BİLEREK YOK:
-- (genel)/kadro-kur/page.tsx:291-294 bu kolonları istiyor AMA 299-302'de
-- 42703 "kolon yok" YEDEK DALI var — yani şemada olmayabilirler; view'ı
-- düşürmesinler. 0.5 NOTICE'ta VARLARI doğrulanırsa buraya eklenir.
-- points de aynı süzgeçten geçsin (tek kanıt yazma payload'ı).
-- birth_date yerine TÜRETİLMİŞ dogum_yili: /kadro-kur TFF yaş
-- kontrolünü doğum YILI üzerinden yapıyor (sezon çıpası 2026); tam tarih
-- kamu view'ına GİRMEZ — itiraz gelirse doğum yılı da çıkarılır, doğrulama
-- /api/squad/validate ucuna taşınır (insan onayı: docs/K2-OKUMA-GOÇU.md §b).
-- 0.5 bloğunun NOTICE dökümüyle karşılaştır: listede olup view'da olmayan
-- NON-PII kolon olursa kamu ekranı sessiz veri kaybeder → ekle.
create or replace view public.players_halka
with (security_invoker = false)
as
select
  id, player_code, full_name, age_group, secondary_age_group, position,
  jersey_number, is_representative, representative_group,
  created_at, photo_url, avatar_url,
  card_theme, card_badge, card_motto, card_title,
  -- NOT (20.12 canlı kanıt): "points" kolonu players'ta YOK (42703) — taslak
  -- uydurmaydı; select("*") da hiç dönürmüyordu, kaldırıldı. skill_points gerçek.
  skill_points, streak_count, welcome_bonus_claimed,
  -- doğum YILI: birth_date'in tipi (date/text) ne olursa olsun çalışır —
  -- ISO string'in ilk 4 hanesi; NULL → NULL.
  nullif(substring(birth_date::text from 1 for 4), '')::int as dogum_yili,
  stat_pac, stat_sho, stat_pas, stat_dri, stat_def, stat_phy,
  pace, shooting, passing, dribbling, defending, physical, goals_scored
from public.players;

comment on view public.players_halka is
  'K2 (20261220): kamu/istemci kadro okuması. players.parent_phone, birth_date '
  '(yerine türetilmiş dogum_yili), license_no, tff_kisi_id, bound_device_id ve '
  'PIN kalıntıları BİLEREK yok. Panel PII okumaları view''dan DEĞİL '
  'personeliDogrula uçlarından gelir. Realtime bu view için olay üretmez '
  '(kanal tablo-bazlıdır).';

create or replace view public.coaches_halka
with (security_invoker = false)
as
select id, full_name, assigned_groups, is_active, created_at
from public.coaches;

comment on view public.coaches_halka is
  'K2 (20261220): herkese açık antrenör listesi (FAZ1''in anon kolon '
  'listesiyle birebir — 20261201120000:488). phone, coach_code, is_admin '
  'bilerek yok; panel tam liste için personel ucunu kullanır.';

-- View yetkileri: önce sıfırla (Supabase default-privileges yeni view'ı
-- otomatik anon'a açabiliyor), sonra yalnız SELECT ver.
-- BU REVOKE K2 KAPATMASI DEĞİLDİR: hedefi yalnızca az önce yaratılan İKİ
-- YENİ VIEW nesnesi — kimsenin var olmayan bir view üzerinde geri alınan
-- yetkisi yok. Sıfırlama ŞARTTIR çünkü security_invoker=false (definer
-- semantiği): default-privileges'ın verebileceği INSERT/UPDATE/DELETE,
-- view ÜZERİNDEN SAHİBİ (postgres) haklarıyla tabloya yazmak demek olurdu.
-- FAZ 1'de hiçbir istemci okuma yetkisi geri alınmaz; tablo revoke'ları
-- FAZ 2'dedir (20261220190000 §3).
revoke all on public.players_halka from public, anon, authenticated, service_role;
revoke all on public.coaches_halka from public, anon, authenticated, service_role;
grant select on public.players_halka to anon, authenticated, service_role;
grant select on public.coaches_halka to anon, authenticated, service_role;

-- ---------------------------------------------------------------------
-- 1.5) PostgREST'a duyur — view'lar anında API'de görünsün (ekleyici;
--      FAZ 2'nin ACL değişikliği bildirimi oranın 5. blokunda).
-- ---------------------------------------------------------------------
notify pgrst, 'reload schema';

commit;

-- =====================================================================
--  DOĞRULAMA (Supabase SQL editörü — koşudan hemen sonra).
--  Kapatma sonrası kontroller (tablolarda 401, kolon-ACL sıfırı, RPC
--  kilidi) FAZ 2 dosyasının DOĞRULAMA bloğundadır:
--  20261220190000_k2_select_kilidi.sql
-- =====================================================================
--  (a) View'lar var (2 satır dönmeli):
--      select table_name from information_schema.views
--       where table_schema = 'public'
--         and table_name in ('players_halka','coaches_halka');
--
--  (b) View ACL'leri — YALNIZ SELECT görünmeli (anon+authenticated+
--      service_role); default-privileges artığı INSERT/UPDATE/DELETE
--      KALMAMIŞ olmalı (definer view'da yazma yetkisi = sahibin
--      haklarıyla tabloya yazım demek — tehlikeli):
--      select relname, relacl from pg_class
--       where relnamespace = 'public'::regnamespace
--         and relname in ('players_halka','coaches_halka');
--
--  (c) PostgREST görüyor mu + PII'sizlik ($A = publishable/anon,
--      $U = proje URL'si):
--      curl -s -o /dev/null -w "halka(*)        %{http_code}\n" \
--        "$U/rest/v1/players_halka?select=*&limit=1" \
--        -H "apikey: $A" -H "Authorization: Bearer $A"                    -- 200, payload'ta PII yok
--      curl -s "$U/rest/v1/players_halka?select=parent_phone&limit=1" \
--        -H "apikey: $A" -H "Authorization: Bearer $A" \
--        -o /dev/null -w "halka(PII)        %{http_code}\n"               -- 400 (kolon yok)
--      curl -s -o /dev/null -w "dogum_yili      %{http_code}\n" \
--        "$U/rest/v1/players_halka?select=dogum_yili&limit=1" \
--        -H "apikey: $A" -H "Authorization: Bearer $A"                    -- 200 (türetilmiş kolon)
--      curl -s -o /dev/null -w "coaches_halka   %{http_code}\n" \
--        "$U/rest/v1/coaches_halka?select=*&limit=1" \
--        -H "apikey: $A" -H "Authorization: Bearer $A"                    -- 200, phone/coach_code yok
--
--  (d) REGRESYON — bu dosya HİÇBİR şeyi kırmamalı: tablo okumaları hâlâ
--      AÇIK olmalı (FAZ 2'ye kadar BEKLENEN durum budur):
--      curl -s -o /dev/null -w "players(*)      %{http_code}\n" \
--        "$U/rest/v1/players?select=*&limit=1" \
--        -H "apikey: $A" -H "Authorization: Bearer $A"                    -- 200 (K2 FAZ 2'ye kadar açık)
--
--  (e) 0.5 NOTICE enanterini view kolonlarıyla kıyasla: listede olup
--      view'da olmayan NON-PII kolon varsa view'a ekle ve dosyayı tekrar
--      koş. Özellikle own_category_matches_count / nationality_status /
--      points varlığını doğrula (§1 notu).
