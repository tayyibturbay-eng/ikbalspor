-- ============================================================
-- BEKLEYEN SQL — 17.12.2026 (canlı Supabase yoklaması sonucu)
--
-- DURUM: Bu dosyada TEK bir bekleyen iş var. Depodaki migration'ların
-- canlı doğrulaması API üzerinden (salt-okur) yapıldı:
--
--   ✔ 20261216180000_refleks_haftalik_odul.sql  → UYGULANMIŞ
--     (refleks_weekly_rewards tablosu var; refleks_odul_topla_rpc var ve
--      anon'a "permission denied" (= service_role-only, beklenen duruş).)
--   ✔ 20261216000000_stat_taban_20.sql          → UYGULANMIŞ
--     (19 sporcu; pace..physical VE stat_pac..stat_phy kolonlarının
--      hepsinde NULL sayısı 0. SET DEFAULT kısmı REST'ten okunamaz ama
--      dosya tek parça çalışır; NULL-fill doğrulandı.)
--   ✔ 20261216120000_tasks_lig_grubu.sql         → UYGULANMIŞ
--     (tasks_assignments.lig_grubu kolonu canlıda VAR; tüm satırlar NULL —
--      migration tasarımı gereği doldurma Yenileme ucu/yeni senkronlarla.)
--   ✔ 20261216010000_club_messages_mesaj_tipi.sql → UYGULANMIŞ
--     (club_messages.mesaj_tipi kolonu canlıda VAR ve değer döndürüyor.
--      Dikkat: web+mobil kaynak kodunda mesaj_tipi YAZAN/OKUYAN hiçbir yer
--      yok (0 referans) — yeni INSERT'ler default 'duyuru' kalır; sınıf
--      UPDATE'i yalnız çalıştırma anındaki satırları sınıflandırdı. Yeni
--      medya/iletişim satırlarının sınıflandırılması AYRI bir iş kararıdır.)
--   ✔ club-documents bucket                      → VAR ve PRIVATE
--     (public uç "Bucket not found" veriyor = public değil; authlu uç
--      "Object not found" veriyor = bucket mevcut. Kodun beklediği
--      private + imzalı URL (KVKK) duruşuyla birebir uyumlu.)
--
--   ✘ club-media bucket                          → YOK (EKSİK)
--     Mobil duyuru/medya görseli yüklemesi bu yüzden patlıyor:
--     /api/admin/media (web sunucusu, service role) club-media'ya
--     yazamıyor → kullanıcıya "Yükleme başarısız: Bucket not found"
--     dönüyor. Kod bu bucket'ı PUBLIC olarak bekliyor (her yerde
--     getPublicUrl: admin/media route, MediaTab, NotificationsTab,
--     InventoryManager, SponsorsTab yedeği).
--     Bu bucket HİÇBİR migration'da tanımlı değil (jersey-photos ve
--     avatars gibi elle Dashboard'dan kurulmuş olmalı; şu an yok).
--
-- Çalıştırma yeri: Supabase Dashboard → SQL Editor → New query → yapıştır → Run.
-- (Bu, projenin yerleşik migration uygulama yoludur; betik tek satır, idempotent.)
-- ============================================================

insert into storage.buckets (id, name, public)
values ('club-media', 'club-media', true)
on conflict (id) do nothing;

-- ---------- DOĞRULAMA (aynı editörde çalıştır) ----------
select id, public, created_at
  from storage.buckets
 order by id;
-- Beklenen satırlar:
--   avatars        | true
--   club-documents | false   (PRIVATE — KVKK, imzalı URL; DOKUNMA)
--   club-media     | true    (yeni)
--   jersey-photos  | true

-- NOT: Bucket oluşturmak mobil medyayı (sunucu yolu, service role) hemen
-- düzeltir. Web panelindeki MediaTab/SponsorsTab/NotificationsTab'ın
-- DOĞRUDAN istemci yüklemeleri hâlâ "row-level security" hatası verirse
-- storage.objects INSERT politikası gerekir — bu YENİ bir migration kararıdır,
-- burada kasıtlı olarak yok; gerekirse ayrı iş olarak onaylayın.

-- ---------- GÖRSEL GÖRÜNMEMESİ — canlı veri taraması (17.12) ----------
-- Bu bucket (club-media) YOK olduğu için DB'de club-media'ya işaret eden
-- HİÇBİR kayıt yok (equipment_stock 4/4, jersey_sets 2/2, players, son 300
-- club_messages tarandı). Yani bucket'ı kurmak ESKİ görselleri geri getirmez —
-- geri getirelecek eski görsel yok; kural: yeni yüklemeler bundan sonra çalışır.
--
-- Bulunan asıl görsel bozukluğu (forma): jersey_sets.photo_url satırlarından
-- birinde DB'ye "blob:https://ikbalspor.com/..." KAYDEDİLMİŞ — blob: URL'si
-- yalnız üreten sekmede yaşar, hiçbir tarayıcı/kişi açamaz. Bu bir UI hatasıdır
-- (kaydetmeden önce blob yerine gerçek yükleme URL'si yazılmalı; başka ajanın
-- envanter/forma UI işi). Düzeltme: UI düzelince görseli yeniden yüklemek —
-- satır overwrite olur, burada UPDATE SQL'i KASITLI YOK (onaysız veri değişimi
-- yapmıyoruz).
--
-- Sağlam olanlar: players.photo_url 3 kayıt jersey-photos (public, VAR) →
-- gösterim çalışıyor; club_messages medya görselleri avatars (public, VAR) →
-- gösterim çalışıyor (MediaTab'ın club-media→avatars yedeği bu yüzden çalıştı).

-- ============================================================
-- BÖLÜM B — 17.12.2026 öğleden sonra üretilen migration'lar
-- (Bugünkü iş dalgasının canlıya bekleyen şema değişiklikleri.
--  SIRA ÖNEMLİ: B1 → B2 → B3 → B4; B2 web deploy'undan ÖNCE çalışmalı.
--  Hepsi idempotent — iki kez çalıştırmak güvenlidir.)
-- ============================================================

-- ---------- B1) VELİ PUSH KOLU (20261217120000) — deploy'dan ÖNCE ----------
-- Panel "Sporcular / Veliler / Herkes" kitle seçiminin şema ayağı.
alter table public.player_push_tokens
  add column if not exists push_kitle text not null default 'sporcu'
    constraint player_push_tokens_push_kitle_check check (push_kitle in ('sporcu', 'veli'));
comment on column public.player_push_tokens.push_kitle is
  'Bu cihaz hangi taraftan bildirim alır: sporcu (''sporcu'') veya veli (''veli'').';

-- ---------- B2) REFLEKS ANTI-CHEAT (20261217102300) ----------
-- Tur idempotency tablosu + skor aralığı emniyet kilidi (yalnız yeni yazımlar).
create table if not exists public.game_round_claims (
  id         uuid primary key default gen_random_uuid(),
  player_id  uuid not null references public.players(id) on delete cascade,
  game       text not null default 'refleks',
  hafta      text not null,
  tur_id     text not null,
  skor       integer not null,
  created_at timestamptz not null default now(),
  unique (player_id, game, tur_id)
);
create index if not exists idx_game_round_claims_player
  on public.game_round_claims (player_id, created_at desc);
alter table public.game_round_claims enable row level security;
-- POLİTİKA BİLEREK YOK: erişim yalnız /api/player/game (service role).

alter table public.game_scores
  drop constraint if exists game_scores_skor_araligi;
alter table public.game_scores
  add constraint game_scores_skor_araligi check (skor >= 0 and skor <= 10000) not valid;

-- ---------- B3) BELGE SÜRE SONU (20261217104500) ----------
alter table public.player_documents
  add column if not exists expires_at date;
comment on column public.player_documents.expires_at is
  'Belgenin geçerlilik süre sonu (opsiyonel, YYYY-MM-DD). NULL = süre tanımlanmamış.';

-- ---------- B4) DOĞRULAMA (aynı editörde çalıştır) ----------
select column_name, table_name from information_schema.columns
 where table_schema='public' and (
       (table_name='player_push_tokens' and column_name='push_kitle')
    or (table_name='player_documents'   and column_name='expires_at'));
-- Beklenen: 2 satır (push_kitle, expires_at).
select count(*) as game_round_claims_var_mi from public.game_round_claims;
-- Hata vermeden 0 dönmeli (tablo VAR ve boş).

-- ---------- B5) PIN KOLONLARI: ANON OKUMA KİLİDİ (KRİTİK, 17.12.2026) ----------
-- CANLI TESPİT: players.player_pin / pin_hash / pin_changed ve coaches.pin /
-- pin_hash dolu ve anon anahtarla okunabiliyor (4-8 haneli PIN'in bcrypt
-- hash'i pratik olarak kırılabilir). Kolonlar SİLİNEMEZ: giriş RPC'leri ve
-- istek akışı bu aynaya yazmaya devam ediyor (requests/decide/route.ts).
-- CERRAHİ ÇÖZÜM: tablo-bazlı select'i geri al, İŞ KOLONLARINI kolon bazlı
-- geri ver. PostgREST select=* içinizlenen kolonları görünür kalanlarla
-- açar; istemci kodu (web panel + mobil) PIN'i zaten hep CÖZÜP atıyordu,
-- sunucu uçları service_role kullanır — davranış değişmez, sızıntı kapanır.
begin;

revoke select on public.players from anon, authenticated;
grant select (
  age_group, avatar_url, birth_date, bound_device_id, card_badge, card_motto,
  card_theme, card_title, created_at, defending, dribbling, full_name,
  goals_scored, id, is_representative, jersey_number, license_no, pace,
  parent_phone, passing, photo_url, physical, player_code, position,
  representative_group, secondary_age_group, shooting, skill_points,
  stat_def, stat_dri, stat_pac, stat_pas, stat_phy, stat_sho, streak_count,
  tff_kisi_id, welcome_bonus_claimed
) on public.players to anon, authenticated;

revoke select on public.coaches from anon, authenticated;
grant select (
  assigned_groups, coach_code, created_at, full_name, id, is_active, phone
) on public.coaches to anon, authenticated;

-- YÖNETİM PIN RESET RPC'LERİ: canlıda execute PUBLIC'te kalmış (FAZ1.1
-- grant drift). İçlerindeki auth.uid() koruması anon'u REDDEDİYOR (canlıda
-- doğrulandı → ok:false forbidden) ama yüzeyyi de kapatal: reset yalnız
-- yönetim rolleriyle. update_player_pin_rpc DOKUNMUYOR — sporcu kendi
-- profilinden eski PIN doğrulayarak kullanıyor, koruma içeride.
revoke execute on function public.admin_reset_player_pin_rpc(uuid, text) from public, anon;
revoke execute on function public.admin_reset_coach_pin_rpc(uuid, text) from public, anon;
grant execute on function public.admin_reset_player_pin_rpc(uuid, text) to authenticated, service_role;
grant execute on function public.admin_reset_coach_pin_rpc(uuid, text) to authenticated, service_role;

commit;

-- B5 DOĞRULAMA (anon anahtarla, SQL editörü DIŞINDAN — servis "SQL" sekmesi
-- service_role çalıştırır, bu yüzden bu iki sorguyu REST üzerinden dene):
--   GET /rest/v1/players?select=player_pin&limit=1      → 400 "column ... does not exist" beklenir
--   GET /rest/v1/players?select=full_name&limit=1       → 200 beklenir
--   GET /rest/v1/coaches?select=pin_hash&limit=1        → 400 beklenir
-- GERİ ALMA (bir şey bozulursa):
--   grant select on public.players to anon, authenticated;
--   grant select on public.coaches  to anon, authenticated;

-- ---------- B6) AİDAT DÖNEM KİRLİLİĞİ — ÜÇ AŞAMA (17.12 envanter + 23505 raporu) ----------
-- Canlı tespit: due_month'ta İKİ format birikmiş: '2026-12' (doğru) ve
-- '12-2026' (eski hatalı yazım). Ayrıca month_label "Aralık 2026" olup
-- due_month farklı olan satırlar var. dues_tek_aidat_odeyen benzersiz
-- index'i (player_id, btrim(due_month)) çarpışmayı engeller → HER aşama
-- "hedefi başka satır tarafından alınmamış" satırlara dokunur; çarpışanlar
-- SELÇUKLU KALIR ve en sondaki önizlemede görünür (onları panelden iptal et).
-- Çalıştırma sırası: B6a → B6b → B6c kontrol.

-- B6a) FORMAT: 'MM-YYYY' → 'YYYY-MM' (aynı sporcunun doğru formatlı kaydı
--      varsa O satıra dokunulmaz; en sondaki B6c'de kalır).
update public.dues d
   set due_month = right(btrim(d.due_month), 4) || '-' || left(btrim(d.due_month), 2)
 where btrim(d.due_month) ~ '^(0[1-9]|1[0-2])-(19|20)[0-9]{2}$'
   and not exists (
     select 1 from public.dues o
      where o.player_id = d.player_id and o.id <> d.id
        and btrim(o.due_month) = right(btrim(d.due_month), 4) || '-' || left(btrim(d.due_month), 2)
   );

-- B6b) ETİKET UYUMU: ekranda görünen month_label hangi ayı söylüyorsa
--      due_month O OLUR (YYYY-MM). Aynı sporcuda o dönem zaten varsa atlanır.
update public.dues d
   set due_month = split_part(btrim(d.month_label), ' ', 2) || '-' ||
       case split_part(btrim(d.month_label), ' ', 1)
         when 'Ocak'     then '01' when 'Şubat'  then '02'
         when 'Mart'     then '03' when 'Nisan'  then '04'
         when 'Mayıs'    then '05' when 'Haziran' then '06'
         when 'Temmuz'   then '07' when 'Ağustos' then '08'
         when 'Eylül'    then '09' when 'Ekim'   then '10'
         when 'Kasım'    then '11' when 'Aralık' then '12'
       end
 where d.month_label is not null and btrim(d.month_label) <> ''
   and split_part(btrim(d.month_label), ' ', 1) in
       ('Ocak','Şubat','Mart','Nisan','Mayıs','Haziran','Temmuz','Ağustos','Eylül','Ekim','Kasım','Aralık')
   and split_part(btrim(d.month_label), ' ', 2) ~ '^(19|20)[0-9]{2}$'
   and coalesce(d.due_month, '—') <>
       split_part(btrim(d.month_label), ' ', 2) || '-' ||
       case split_part(btrim(d.month_label), ' ', 1)
         when 'Ocak'     then '01' when 'Şubat'  then '02'
         when 'Mart'     then '03' when 'Nisan'  then '04'
         when 'Mayıs'    then '05' when 'Haziran' then '06'
         when 'Temmuz'   then '07' when 'Ağustos' then '08'
         when 'Eylül'    then '09' when 'Ekim'   then '10'
         when 'Kasım'    then '11' when 'Aralık' then '12'
       end
   and not exists (
     select 1 from public.dues o
      where o.player_id = d.player_id and o.id <> d.id
        and btrim(o.due_month) =
            split_part(btrim(d.month_label), ' ', 2) || '-' ||
            case split_part(btrim(d.month_label), ' ', 1)
              when 'Ocak'     then '01' when 'Şubat'  then '02'
              when 'Mart'     then '03' when 'Nisan'  then '04'
              when 'Mayıs'    then '05' when 'Haziran' then '06'
              when 'Temmuz'   then '07' when 'Ağustos' then '08'
              when 'Eylül'    then '09' when 'Ekim'   then '10'
              when 'Kasım'    then '11' when 'Aralık' then '12'
            end
   );

-- B6c) KALINTI KONTROL — burada KALAN satırlar gerçek çift kayıt demektir
--      (aynı sporcunun aynı ayı iki satırda). Bunları SQL'den silmeyin;
--      panelden birini "İptal" edin. Boş liste = her şey temiz.
select id, player_id, month_label, due_month, status, paid_at
  from public.dues
 where due_month !~ '^(19|20)[0-9]{2}-(0[1-9]|1[0-2])$'
    or (month_label is not null and btrim(month_label) <> ''
        and split_part(btrim(month_label), ' ', 1) in
            ('Ocak','Şubat','Mart','Nisan','Mayıs','Haziran','Temmuz','Ağustos','Eylül','Ekim','Kasım','Aralık')
        and coalesce(due_month,'—') <>
            split_part(btrim(month_label), ' ', 2) || '-' ||
            case split_part(btrim(month_label), ' ', 1)
              when 'Ocak'     then '01' when 'Şubat'  then '02'
              when 'Mart'     then '03' when 'Nisan'  then '04'
              when 'Mayıs'    then '05' when 'Haziran' then '06'
              when 'Temmuz'   then '07' when 'Ağustos' then '08'
              when 'Eylül'    then '09' when 'Ekim'   then '10'
              when 'Kasım'    then '11' when 'Aralık' then '12'
            end)
 order by player_id, due_month;

-- ---------- Ayrı dosya (onaylıysa ayrıca çalıştır) ----------
-- Blob kirliliği temizliği: supabase/cleanup/20261217_temizle_blob_photo_url.sql
-- (17.12 envanterinde CANLI KANIT: jersey_sets "Defne" photo_url =
--  blob:https://ikbalspor.com/... → bu betik şart; görsel sunucuya hiç
--  ulaşmadığı için forma görselini panelden YENİDEN yüklemek gerekecek.)
-- (blob:/data:/boş photo_url → /icon.png; gerçek URL'lere dokunmaz.)
--
-- ANON-YAZMA KİLİDİ (202612171500_panel_anon_write_lock_taslak.sql) bilinçli
-- olarak BURADA DEĞİL: panel yazmaları API uçlarına taşınmadan ÇALIŞTIRILMAYACAK.
