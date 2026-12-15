-- =====================================================================
--  ÇORUM İKBAL SPOR — GÜVENLİK SERTLEŞTİRMESİ / FAZ 1
--  Supabase SQL editoründe TAMAMI tek seferde çalıştırılmalı.
--
--  Bu dosya kod tarafında şu davranışa karşılık gelir:
--    web  : src/app/api/auth/pin-login/route.ts
--    mobil: src/lib/auth.ts  (ikbalspor-mobil-2)
--  Kod, bu SQL çalıştırılmadan dağıtılırsa giriş akışı bilerek HATA verir
--  (düz metin PIN okumasına geri dönmez).
--
--  Ölçülen mevcut durum (2026-12-01, publishable/anon anahtarla doğrulandı):
--    • players  → player_pin, pin_hash, pin_changed, parent_phone, birth_date OKUNABİLİYOR
--    • coaches  → pin, pin_hash, phone OKUNABİLİYOR
--    • verify_pin_login_rpc var ama (p_code,p_pin,p_role) imzalı; kod (p_code,p_pin,p_device_id)
--      ile çağırıyor → her istek PGRST202 alıp düz-metin yedeğe düşüyor
--    • pgcrypto kurulu değil → RPC çağrılsa bile "function crypt(text,text) does not exist" (42883)
--    • pin_matches / update_player_pin_rpc YOK
--    • 10/10 sporcunun ve 6/6 antrenörün pin_hash değeri DOLU (backfill gerekmez)
-- =====================================================================

-- ---------------------------------------------------------------------
-- 0) YEDEK — çalıştırmadan önce mevcut fonksiyon gövdesini arşivleyin
-- ---------------------------------------------------------------------
--   select pg_get_functiondef('verify_pin_login_rpc(text,text,text)'::regprocedure);
-- (Fonksiyon farklı imzalıysa adı geçmez; pg_proc'ten listesini alın:
--   select oid::regprocedure, prosrc from pg_proc p join pg_namespace n on n.oid=p.pronamespace
--    where n.nspname='public' and proname like '%pin%';)

begin;

-- ---------------------------------------------------------------------
-- 1) pgcrypto — bcrypt'un (crypt/gen_salt) çalıştığı şema
-- ---------------------------------------------------------------------
create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------
-- 1.5) GEREKLİ KOLONLAR + AKILLI BACKFILL
--      Bu DB'de players.player_pin / pin_hash hiç yok; PIN'ler
--      player_credentials içinde. Bu bölüm:
--        a) eksik kolonları açar,
--        b) credentials tablolarındaki PIN/hash sütunlarını INFORMATION_SCHEMA
--           üzerinden KEŞFEDER (farklı adlandırma varyantlarına uyar),
--        c) mevcut bcrypt hash'leri taşır, hash'siz PIN'leri hash'ler.
--      Hiçbir PIN değiştirilmez; tümü idempotenttir.
-- ---------------------------------------------------------------------
alter table public.players add column if not exists player_pin  text;
alter table public.players add column if not exists pin_hash    text;
alter table public.players add column if not exists pin_changed boolean not null default false;
alter table public.coaches add column if not exists pin         text;
alter table public.coaches add column if not exists pin_hash    text;

do $$
declare
  v_fk text; v_pin text; v_hash text;
begin
  -- ---------- SPORCULAR ----------
  if to_regclass('public.player_credentials') is not null then
    select column_name into v_fk
      from information_schema.columns
     where table_schema = 'public' and table_name = 'player_credentials'
       and column_name in ('player_id', 'player', 'id_player')
     limit 1;
    select column_name into v_pin
      from information_schema.columns
     where table_schema = 'public' and table_name = 'player_credentials'
       and column_name in ('pin', 'player_pin', 'pinn')
     limit 1;
    select column_name into v_hash
      from information_schema.columns
     where table_schema = 'public' and table_name = 'player_credentials'
       and column_name in ('pin_hash', 'hash', 'pinhash')
     limit 1;

    if v_fk is null then
      raise notice 'FAZ1: player_credentials FK sütunu bulunamadı — taşıma atlandı.';
    else
      if v_hash is not null then
        execute format($f$
          update public.players p
             set pin_hash = c.%I
            from public.player_credentials c
           where c.%I = p.id
             and coalesce(p.pin_hash, '') = ''
             and coalesce(c.%I, '') like '$2%%'$f$, v_hash, v_fk, v_hash);
      end if;
      if v_pin is not null then
        -- hash'i olmayan sporculara: düz PIN'i players'a kopyala + hash'le
        execute format($f$
          update public.players p
             set player_pin = coalesce(nullif(p.player_pin, ''), c.%I::text),
                 pin_hash   = extensions.crypt(c.%I::text, extensions.gen_salt('bf'))
            from public.player_credentials c
           where c.%I = p.id
             and coalesce(p.pin_hash, '') = ''
             and coalesce(c.%I::text, '') ~ '^[0-9]{4,8}$'$f$, v_pin, v_pin, v_fk, v_pin);
      end if;
    end if;
  end if;

  update public.players
     set pin_hash = extensions.crypt(player_pin, extensions.gen_salt('bf'))
   where coalesce(pin_hash, '') = ''
     and coalesce(player_pin, '') ~ '^[0-9]{4,8}$';

  -- ---------- ANTRENÖRLER ----------
  if to_regclass('public.coach_credentials') is not null then
    select column_name into v_fk
      from information_schema.columns
     where table_schema = 'public' and table_name = 'coach_credentials'
       and column_name in ('coach_id', 'coach', 'id_coach')
     limit 1;
    select column_name into v_pin
      from information_schema.columns
     where table_schema = 'public' and table_name = 'coach_credentials'
       and column_name in ('pin', 'coach_pin', 'pinn')
     limit 1;
    select column_name into v_hash
      from information_schema.columns
     where table_schema = 'public' and table_name = 'coach_credentials'
       and column_name in ('pin_hash', 'hash', 'pinhash')
     limit 1;

    if v_fk is not null then
      if v_hash is not null then
        execute format($f$
          update public.coaches k
             set pin_hash = c.%I
            from public.coach_credentials c
           where c.%I = k.id
             and coalesce(k.pin_hash, '') = ''
             and coalesce(c.%I, '') like '$2%%'$f$, v_hash, v_fk, v_hash);
      end if;
      if v_pin is not null then
        execute format($f$
          update public.coaches k
             set pin      = coalesce(nullif(k.pin, ''), c.%I::text),
                 pin_hash = extensions.crypt(c.%I::text, extensions.gen_salt('bf'))
            from public.coach_credentials c
           where c.%I = k.id
             and coalesce(k.pin_hash, '') = ''
             and coalesce(c.%I::text, '') ~ '^[0-9]{4,8}$'$f$, v_pin, v_pin, v_fk, v_pin);
      end if;
    end if;
  end if;

  update public.coaches
     set pin_hash = extensions.crypt(pin, extensions.gen_salt('bf'))
   where coalesce(pin_hash, '') = ''
     and coalesce(pin, '') ~ '^[0-9]{4,8}$';

  raise notice 'FAZ1 backfill bitti — sporcu hash: %/%, antrenör hash: %/%',
    (select count(*) from public.players  where coalesce(pin_hash, '') <> ''),
    (select count(*) from public.players),
    (select count(*) from public.coaches  where coalesce(pin_hash, '') <> ''),
    (select count(*) from public.coaches);
end $$;

-- ---------------------------------------------------------------------
-- 2) ÖN KONTROL — uyumsuz hash'i buradan görün; 0 çıkması beklenir
--    (sıfır değil de sorun değil: RPC düz PIN'i doğrulayıp hash'i kendiliğinden yeniler)
-- ---------------------------------------------------------------------
do $$
declare
  n integer;
begin
  select count(*) into n from public.players
   where coalesce(pin_hash, '') = ''
      or (pin_hash like '$2%'
          and extensions.crypt(coalesce(player_pin, ''), pin_hash) <> pin_hash);
  raise notice 'FAZ1 ön kontrol — hash''i boş/uyuşmayan sporcu sayısı: %', n;

  select count(*) into n from public.coaches
   where coalesce(pin_hash, '') = ''
      or (pin_hash like '$2%'
          and extensions.crypt(coalesce(pin, ''), pin_hash) <> pin_hash);
  raise notice 'FAZ1 ön kontrol — hash''i boş/uyuşmayan antrenör sayısı: %', n;
end $$;

-- ---------------------------------------------------------------------
-- 3) pini_matches / pin_matches — sunucu tarafı bcrypt karşılaştırması
--    Yalnızca service_role çağırır; istemci (anon/authenticated) bilmez.
-- ---------------------------------------------------------------------
create or replace function public.pin_matches(p_pin text, p_hash text)
returns boolean
language sql
stable
security definer
set search_path = public, extensions, pg_catalog
as $$
  select coalesce(p_hash, '') <> ''
     and coalesce(p_pin, '') <> ''
     and crypt(p_pin, p_hash) = p_hash
$$;

revoke all on function public.pin_matches(text, text) from public, anon, authenticated;
grant execute on function public.pin_matches(text, text) to service_role;

-- ---------------------------------------------------------------------
-- 4) verify_pin_login_rpc — giriş doğrulamasının TEK doğru kapısı
--    • p_role: 'player' (varsayılan) | 'coach'
--    • p_device_id: sporcu cihaz kilidi için (opsiyonel)
--    • yanıt: { ok, kod?, error?, player|coach }  — PIN/hash ASLA dönmez
--    • hash varsa hash doğrulanır; hash yoksa/uyuşmazsa düz PIN doğrulanır ve
--      hash anında üretilir (kendiliğinden kendini onarır)
-- ---------------------------------------------------------------------
do $$
declare r record;
begin
  for r in
    select p.oid::regprocedure::text as sig
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = 'verify_pin_login_rpc'
  loop
    execute 'drop function ' || r.sig;
  end loop;
end $$;

create or replace function public.verify_pin_login_rpc(
  p_code       text,
  p_pin        text,
  p_role       text default 'player',
  p_device_id  text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions, pg_catalog
as $$
declare
  r    record;
  h    text;
  pl   text;
  dev  text;
  kimlik text := nullif(trim(coalesce(p_code, '')), '');
begin
  if kimlik is null or nullif(trim(coalesce(p_pin, '')), '') is null then
    return jsonb_build_object('ok', false, 'kod', 'bad_request',
                              'error', 'Kod ve PIN zorunludur.');
  end if;

  if coalesce(p_role, 'player') = 'coach' then
    select c.* into r from public.coaches c
     where lower(trim(coalesce(c.coach_code, ''))) = lower(kimlik)
     limit 1;

    if not found then
      return jsonb_build_object('ok', false, 'kod', 'not_found',
                                'error', 'Antrenör kodu bulunamadı.');
    end if;
    if r.is_active = false then
      return jsonb_build_object('ok', false, 'kod', 'inactive',
                                'error', 'Antrenör kaydınız pasif durumda.');
    end if;

    h := nullif(trim(coalesce(r.pin_hash, '')), '');
    pl := nullif(trim(coalesce(r.pin, '')), '');

    if h is not null and crypt(p_pin, h) = h then
      null; -- hash doğrulandı
    elsif pl is not null and pl = p_pin then
      update public.coaches set pin_hash = crypt(p_pin, gen_salt('bf')) where id = r.id;
    else
      return jsonb_build_object('ok', false, 'kod', 'wrong_pin',
                                'error', 'Antrenör şifresi hatalı.');
    end if;

    return jsonb_build_object('ok', true,
                              'coach', (to_jsonb(r) - 'pin' - 'pin_hash'));
  end if;

  select p.* into r from public.players p
   where lower(trim(coalesce(p.player_code, ''))) = lower(kimlik)
   limit 1;

  if not found then
    return jsonb_build_object('ok', false, 'kod', 'not_found',
                              'error', format('"%s" koduyla kayıtlı sporcu bulunamadı.', kimlik));
  end if;

  h := nullif(trim(coalesce(r.pin_hash, '')), '');
  pl := nullif(trim(coalesce(r.player_pin, '')), '');

  if h is not null and crypt(p_pin, h) = h then
    null; -- hash doğrulandı
  elsif pl is not null and pl = p_pin then
    update public.players set pin_hash = crypt(p_pin, gen_salt('bf')) where id = r.id;
  else
    return jsonb_build_object('ok', false, 'kod', 'wrong_pin',
                              'error', 'Sporcu kodu veya PIN hatalı.');
  end if;

  -- Cihaz kilidi: bağlı bir cihaz VARSA istemci cihaz kimliğini GÖNDERMESE
  -- bile giriş engellenir. (Eski kod "bound && deviceId && farklı" şeklinde
  -- kontrol ettiği için deviceId alanını tamamen çıkarmak kilidi geçersiz
  -- kılıyordu.) Kilitli hesapta cihaz bağlama/temizleme yalnızca yönetimce yapılır.
  dev := nullif(trim(coalesce(r.bound_device_id, '')), '');
  if dev is not null and dev <> trim(coalesce(p_device_id, '')) then
    return jsonb_build_object('ok', false, 'kod', 'device_locked',
                              'error', 'Bu sporcu hesabı farklı bir cihaza bağlı.');
  end if;
  if dev is null and nullif(trim(coalesce(p_device_id, '')), '') is not null then
    update public.players set bound_device_id = trim(p_device_id) where id = r.id;
    r.bound_device_id := trim(p_device_id);
  end if;

  return jsonb_build_object('ok', true,
                            'player', (to_jsonb(r) - 'player_pin' - 'pin_hash' - 'pin_changed'));
end $$;

-- ---------------------------------------------------------------------
-- 5) update_player_pin_rpc — sporcunun KENDİ PIN'ini değiştirmesi
--    Eski PIN doğrulanmadan yazma yapılamaz. (Uygulama bu RPC'yi zaten
--    çağırıyordu ama fonksiyon yoktu; bu yüzden tarayıcı doğrudan
--    players.player_pin yazıyordu.)
-- ---------------------------------------------------------------------
do $$
declare r record;
begin
  for r in
    select p.oid::regprocedure::text as sig
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = 'update_player_pin_rpc'
  loop
    execute 'drop function ' || r.sig;
  end loop;
end $$;

create or replace function public.update_player_pin_rpc(
  p_player_id uuid,
  p_old_pin   text,
  p_new_pin   text
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions, pg_catalog
as $$
declare
  r public.players%rowtype;
  h text;
  pl text;
  yeni text := nullif(trim(coalesce(p_new_pin, '')), '');
begin
  if yeni is null or char_length(yeni) < 4 or char_length(yeni) > 8 or yeni !~ '^[0-9]+$' then
    return jsonb_build_object('ok', false, 'kod', 'bad_pin',
      'error', 'Yeni PIN 4-8 haneli rakamlardan oluşmalıdır.');
  end if;

  select * into r from public.players where id = p_player_id;
  if not found then
    return jsonb_build_object('ok', false, 'kod', 'not_found', 'error', 'Sporcu bulunamadı.');
  end if;

  h := nullif(trim(coalesce(r.pin_hash, '')), '');
  pl := nullif(trim(coalesce(r.player_pin, '')), '');

  if h is not null and crypt(coalesce(p_old_pin, ''), h) <> h then
    if pl is null or pl <> coalesce(p_old_pin, '') then
      return jsonb_build_object('ok', false, 'kod', 'wrong_pin',
                                'error', 'Mevcut PIN doğrulanamadı.');
    end if;
  end if;
  if h is null and (pl is null or pl <> coalesce(p_old_pin, '')) then
    return jsonb_build_object('ok', false, 'kod', 'wrong_pin',
                              'error', 'Mevcut PIN doğrulanamadı.');
  end if;

  update public.players
     set player_pin = yeni,
         pin_hash   = crypt(yeni, gen_salt('bf')),
         pin_changed = true
   where id = r.id;

  return jsonb_build_object('ok', true, 'kod', 'updated');
end $$;

-- ---------------------------------------------------------------------
-- 6) Yönetici PIN sıfırlama — Supabase Auth oturumu OLMAYAN yazamaz
--    (Not: şemada ayrı bir "staff/admin rol tablosu" yok; bu yüzden kapı
--     şu an "oturum açmış kullanıcı" düzeyinde. FAZ 2'de rol tablosuna
--     bağlanmalı — dosyanın sonundaki bloğa bakın.)
-- ---------------------------------------------------------------------
create or replace function public.admin_reset_player_pin_rpc(
  p_player_id uuid,
  p_new_pin   text
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions, pg_catalog
as $$
declare yeni text := nullif(trim(coalesce(p_new_pin, '')), '');
begin
  if auth.uid() is null then
    return jsonb_build_object('ok', false, 'kod', 'forbidden',
      'error', 'Bu işlem için yönetim oturumu gerekir.');
  end if;
  if yeni is null or char_length(yeni) < 4 or char_length(yeni) > 8 or yeni !~ '^[0-9]+$' then
    return jsonb_build_object('ok', false, 'kod', 'bad_pin',
      'error', 'Yeni PIN 4-8 haneli rakamlardan oluşmalıdır.');
  end if;
  if not exists (select 1 from public.players where id = p_player_id) then
    return jsonb_build_object('ok', false, 'kod', 'not_found', 'error', 'Sporcu bulunamadı.');
  end if;

  update public.players
     set player_pin  = yeni,
         pin_hash    = crypt(yeni, gen_salt('bf')),
         pin_changed = true
   where id = p_player_id;

  -- PIN'i yalnızca burada, sıfırlamayı yapan yönetime geri döndürüyoruz.
  return jsonb_build_object('ok', true, 'kod', 'reset', 'player_pin', yeni);
end $$;

-- Antrenör şifresi sıfırlama (yönetim oturumu gerekir).
create or replace function public.admin_reset_coach_pin_rpc(
  p_coach_id uuid,
  p_new_pin  text
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions, pg_catalog
as $$
declare yeni text := nullif(trim(coalesce(p_new_pin, '')), '');
begin
  if auth.uid() is null then
    return jsonb_build_object('ok', false, 'kod', 'forbidden',
      'error', 'Bu işlem için yönetim oturumu gerekir.');
  end if;
  if yeni is null or char_length(yeni) < 4 or char_length(yeni) > 32 then
    return jsonb_build_object('ok', false, 'kod', 'bad_pin',
      'error', 'Antrenör şifresi en az 4 karakter olmalıdır.');
  end if;
  if not exists (select 1 from public.coaches where id = p_coach_id) then
    return jsonb_build_object('ok', false, 'kod', 'not_found', 'error', 'Antrenör bulunamadı.');
  end if;

  update public.coaches
     set pin = yeni, pin_hash = crypt(yeni, gen_salt('bf'))
   where id = p_coach_id;

  return jsonb_build_object('ok', true, 'kod', 'reset', 'pin', yeni);
end $$;

grant execute on function public.verify_pin_login_rpc(text, text, text, text) to anon, authenticated;
grant execute on function public.admin_reset_coach_pin_rpc(uuid, text)         to authenticated;
grant execute on function public.update_player_pin_rpc(uuid, text, text)      to anon, authenticated;
grant execute on function public.admin_reset_player_pin_rpc(uuid, text)       to authenticated;

-- ---------------------------------------------------------------------
-- 7) KOLON YETKİLERİ — kimlik bilgilerini ve PII'yi istemciden gizle
--    Postgres'te tablo düzeyinde SELECT tüm kolonları açar; bu yüzden tablo
--    grant'ini geri alıp YALNIZCA gereken kolonları veriyoruz.
--    Uygulama okumalarının tamamı select="*" ile yapılıyor; PostgREST "*"ı
--    erişilebilir kolonlara göre daralttığı için mevcut ekranlar kırılmaz.
-- ---------------------------------------------------------------------

-- 7a) players ---------------------------------------------------------
revoke select on public.players from anon, authenticated;

-- Herkese açık (kulüp tanıtım / kadro ekranları) — kimlik bilgisi ve PII yok
grant select (
  id, player_code, full_name, age_group, secondary_age_group, position, jersey_number,
  is_representative, representative_group, created_at,
  photo_url, avatar_url, card_theme, card_badge, card_motto, card_title,
  skill_points, streak_count,
  stat_pac, stat_sho, stat_pas, stat_dri, stat_def, stat_phy,
  pace, shooting, passing, dribbling, defending, physical, goals_scored
) on public.players to anon;

-- Yönetim oturumu: iletişim + lisans + cihaz bilgisi eklenir.
-- player_pin / pin_hash / pin_changed HİÇBİR istemci rolüne verilmez.
grant select (
  id, player_code, full_name, age_group, secondary_age_group, position, jersey_number,
  is_representative, representative_group, created_at,
  photo_url, avatar_url, card_theme, card_badge, card_motto, card_title,
  skill_points, streak_count,
  stat_pac, stat_sho, stat_pas, stat_dri, stat_def, stat_phy,
  pace, shooting, passing, dribbling, defending, physical, goals_scored,
  parent_phone, birth_date, tff_kisi_id, license_no, bound_device_id
) on public.players to authenticated;

-- 7b) coaches ---------------------------------------------------------
revoke select on public.coaches from anon, authenticated;

grant select (id, full_name, assigned_groups, is_active, created_at) on public.coaches to anon;
grant select (id, full_name, coach_code, assigned_groups, is_active, created_at, phone)
  on public.coaches to authenticated;
-- coaches.pin / coaches.pin_hash hiçbir istemci rolüne verilmez.

-- 7c) YAZMA yetkisi — PIN kolonları istemciden YAZILAMAZ da olur
--     (Bugüne kadar tarayıcı doğrudan players.player_pin yazabildiği için
--      herhangi bir ziyaretçi herhangi bir sporcunun PIN'ini değiştirebiliyordu.
--      PIN değişimi artık update_player_pin_rpc / admin_reset_player_pin_rpc
--      üzerinden yapılır; kod tarafı buna göre güncellendi.)
revoke update on public.players from anon, authenticated;
grant update (
  full_name, age_group, secondary_age_group, position, jersey_number,
  is_representative, representative_group,
  parent_phone, birth_date, tff_kisi_id, license_no, bound_device_id,
  photo_url, avatar_url, card_theme, card_badge, card_motto, card_title,
  skill_points, streak_count,
  stat_pac, stat_sho, stat_pas, stat_dri, stat_def, stat_phy,
  pace, shooting, passing, dribbling, defending, physical, goals_scored
) on public.players to anon, authenticated;

-- coaches.pin istemciden yazılamaz; antrenör şifresi değişimi için antrenörü
-- yöneten kişi Supabase Dashboard veya FAZ 2'deki rol tablosunu kullanır.
revoke update on public.coaches from anon, authenticated;
grant update (full_name, coach_code, phone, assigned_groups, is_active)
  on public.coaches to authenticated;

-- 7d) Üyelik talepleri — okuma/yazma artık sunucuda
--     Onay/ret/silme işlemleri /api/requests/decide rotasına taşındı
--     (web: RequestsTab, mobil: StaffRequestsScreen). Anon artık talep
--     durumunu değiştiremez ve talep silemez; kamu başvuru formu yalnızca
--     INSERT yaptığı için kayıt akışı çalışmaya devam eder.
--     GEREKSİNİM: /api/requests/decide service-role anahtarıyla çalışır;
--     Vercel'de SUPABASE_SERVICE_ROLE_KEY tanımlı olmalıdır.
revoke update, delete on public.membership_requests from anon, authenticated;

-- NOT: INSERT yetkisine dokunulmadı — yeni sporcu/equipment kaydı ekranları
-- çalışmaya devam eder. Yeni sporcu kaydında player_pin yazılırsa kayıt düz
-- PIN'le açılır; ilk girişte RPC hash'i kendiliğinden üretir (bkz. madde 4).

commit;

-- ---------------------------------------------------------------------
-- 8) DOĞRULAMA — çalıştırdıktan sonra tek tek deneyin
-- ---------------------------------------------------------------------
-- (a) pgcrypto yerinde mi:      select extensions.crypt('123', extensions.gen_salt('bf'));
-- (b) PIN kolonları gizlendi mi (HATA beklenir: 42501 / column not found):
--     select player_pin from players limit 1;         -- publishable anahtarla
-- (c) Açık kolonlar hâlâ görünüyor mu (200 beklenir):
--     select player_code, full_name from players limit 1;
-- (d) Giriş RPC'si (gerçek kod/PIN ile):
--     select public.verify_pin_login_rpc('IKB-101', '<gerçek-pin>', 'player');
-- (e) Antrenör girişi:
--     select public.verify_pin_login_rpc('ANT-1001', '<gerçek-pin>', 'coach');

-- =====================================================================
-- FAZ 2 — BU KISIM BİLİNÇLİ OLARAK YORUMDA. Kod tarafı hazırlanmadan
-- çalıştırılırsa ilgili ekranlar çalışmaz. Sıra:
--
--  (1) Kulüp içi push: token okuma/temizleme istemciden çıkarılıp
--      web /api/send-push'a taşınınca:
--        revoke select, delete on public.player_push_tokens from anon;
--
--  (2) Üyelik talebi onayı ARTIK /api/requests/decide üzerinden (madde 7d uygulandı).
--      Kalan iş: club_messages'e istemciden yazan ekranlar (iletişim formu,
--      medya, envanter, bildirim sekmesi) da sunucuya taşınınca:
--        revoke insert, delete on public.club_messages from anon;
--
--  (3) "Veli telefonunun son 4 hanesi = varsayılan PIN" kuralı kaldırılıp
--      tüm sporculardan PIN değişimi istenince (parent_phone + bu kural,
--      PIN okunmasa bile hesabın ele geçirilmesini mümkün kılıyor):
--        revoke select (parent_phone, birth_date) on public.players from authenticated;
--
--  (4) Herkes hash ile giriş yapınca düz metin kolonları düşürün:
--        alter table public.players drop column player_pin;
--        alter table public.coaches   drop column pin;
--      (öncesinde yönetici PIN gösterme/sıfırlama akışı admin_reset_player_pin_rpc'ye taşınmalı)
--
--  (5) Şemada yönetici rolünün kaynağı yok — "authenticated = yönetici"
--      varsayımı, Supabase Auth'a kayıt olabilen HERKESi yönetici yapar.
--      Kayıt akışı kapalı değilse önce onu kapatın, sonra rol tablosu ekleyip
--      admin_reset_player_pin_rpc ve RLS politikalarını ona bağlayın.
-- =====================================================================
