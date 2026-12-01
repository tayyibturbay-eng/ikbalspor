-- =====================================================================
--  FAZ 1.1 — KİMLİK BİLGİLERİNİ ANA TABLOLARDAN AYIRMAK
--  (FAZ 1 çalıştırıldıktan sonra Supabase SQL editöründe çalıştırılır.)
--
--  NEDEN GEREKTİ
--  FAZ 1, kimlik bilgisi kolonlarını kolon düzeyinde yetkiyle gizlemeye
--  çalıştı. Ölçülen sonuç (2026-12-01, canlı):
--      GET /players?select=player_code   → 200   (kolon yetkisi çalışıyor)
--      GET /players?select=player_pin    → 42501 (engellendi)
--      GET /players?select=*             → 42501 permission denied  ← SORUN
--  PostgREST "*" işaretini erişilebilir kolonlara göre DARALTMIZ; tüm tabloyu
--  ister ve tablo düzeyinde SELECT yoksa isteği komple reddeder. Uygulamadaki
--  ~39 okuma çağrısının bir kısmı select("*") kullandığı için bu, canlıda
--  ekranları kırdı.
--
--  Postgres'te kolon yetkileri TOPLAMAdIR: tablo düzeyinde SELECT varsa her
--  kolun görülebilir; "hepsini göster ama şunu gizle" diye bir yetki yoktur.
--  Bu yüzden tek doğru çözüm: kimlik bilgisi kolonlarını tablodan TAŞIMAK.
--
--  BU SCRIPT NE YAPAR
--   • players.player_pin / pin_hash / pin_changed  → public.player_credentials
--   • coaches.pin / pin_hash                        → public.coach_credentials
--   • İki yardımcı tablo yalnızca service_role + SECURITY DEFINER fonksiyonların
--     erişimindedir; hiçbir istemci rolüne (anon/authenticated) verilmez.
--   • players/coaches üzerinde tablo düzeyinde SELECT geri verilir → select("*")
--     artık ÇALIŞIR ve dönen hiçbir kolon gizli değildir.
--   • Giriş/PIN RPC'leri yeni tabloları okuyacak şekilde yeniden tanımlanır.
--   • Kod tarafında hiçbir değişiklik gerekmez (kolon adları aynı, yalnızca
--     artık players.coach tablosunda GORUNMUYOR).
--
--  Geri alma: veriler player_credentials/coach_credentials tablolarında
--  durduğu için kolonlar istenirse UPDATE ile geri doldurulabilir.
-- =====================================================================

begin;

-- ---------------------------------------------------------------------
-- 1) KİMLİK BİLGİSİ TABLOLARI
-- ---------------------------------------------------------------------
create table if not exists public.player_credentials (
  player_id   uuid primary key references public.players(id) on delete cascade,
  pin_hash    text,
  player_pin  text,          -- FAZ 2'de düşürülecek (düz metin yedek)
  pin_changed boolean,
  updated_at  timestamptz not null default now()
);

create table if not exists public.coach_credentials (
  coach_id   uuid primary key references public.coaches(id) on delete cascade,
  pin_hash   text,
  pin        text,           -- FAZ 2'de düşürülecek
  updated_at timestamptz not null default now()
);

alter table public.player_credentials enable row level security;
alter table public.coach_credentials  enable row level security;

-- Hiçbir istemci rolüne erişim yok; politika da bilinçli olarak yok
-- (RLS açık + politika yok = servis dışı hiçbir rol göremez).
revoke all on public.player_credentials from public, anon, authenticated;
revoke all on public.coach_credentials  from public, anon, authenticated;
grant select, insert, update, delete on public.player_credentials to service_role;
grant select, insert, update, delete on public.coach_credentials  to service_role;

-- ---------------------------------------------------------------------
-- 2) VERİLERİ TAŞI
-- ---------------------------------------------------------------------
insert into public.player_credentials (player_id, pin_hash, player_pin, pin_changed)
select id, pin_hash, player_pin, pin_changed from public.players
on conflict (player_id) do update
  set pin_hash = excluded.pin_hash,
      player_pin = excluded.player_pin,
      pin_changed = excluded.pin_changed;

insert into public.coach_credentials (coach_id, pin_hash, pin)
select id, pin_hash, pin from public.coaches
on conflict (coach_id) do update
  set pin_hash = excluded.pin_hash,
      pin = excluded.pin;

-- Taşıma doğrulaması (NOTICE olarak basılır)
do $$
declare n integer; m integer;
begin
  select count(*) into n from public.player_credentials;
  select count(*) into m from public.coach_credentials;
  raise notice 'FAZ1.1 — tasinan sporcu kimligi: % , antrenor kimligi: %', n, m;
end $$;

-- ---------------------------------------------------------------------
-- 3) KİMLİK KOLONLARINI ANA TABLOLARDAN KALDIR
--    (Artık select("*") bunları döndüremez; istemci hiçbir yoldan göremez.)
--
--    ⚠ CANLIDA KARŞILAŞILAN ENGEL (2026-12-01, ilk üç deneme):
--    drop column "2BP01: cannot drop column player_pin of table players because
--    other objects depend on it — trigger trg_players_hash_pin ... depends on"
--    hatası verdi. Veritabanında PIN'i otomatik hash'leyen İKİ tetikleyici
--    varmış ve bu dosyanın ilk sürümünde düşürülmüyorlardı:
--        trg_players_hash_pin  → players.player_pin
--        trg_coaches_hash_pin  → coaches.pin
--    Bu yüzden ÖNCE tetikleyiciler kaldırılır. Kolonlar gittiği için bu
--    tetikleyicilerin işlevi artık gereksiz: hash üretimi yalnızca RPC'lerin
--    içinde (crypt + gen_salt('bf')) yapılıyor.
--
--    Başka bir ortamda çalıştırırken benzer bir bağımlılık çıkarsa şunu çalıştırıp
--    çıkan nesneleri düşürün:
--      select dependent_ns.nspname||'.'||dependent_view.relname as bagimli,
--             case when dependent_class.deptype = 'e' then 'trigger' else dependent_class.deptype end
--        from pg_depend
--        join pg_rewrite on pg_rewrite.oid = pg_depend.objid
--        join pg_class dependent_view on dependent_view.oid = pg_rewrite.ev_class
--        join pg_namespace dependent_ns on dependent_ns.oid = dependent_view.relnamespace
--        join pg_class source_table on source_table.oid = pg_depend.refobjid
--        join pg_attribute on pg_attribute.attrelid = pg_depend.refobjid
--                           and pg_attribute.attnum = pg_depend.refobjsubid
--        join pg_depend dependent_class on dependent_class.objid = pg_rewrite.ev_class
--        where source_table.relname = 'players' and pg_attribute.attname = 'player_pin';
-- ---------------------------------------------------------------------
-- Canlıda her iki adlandırma da görüldü (farklı zamanlarda oluşturulmuşlar):
--   trg_players_hash_pin / trg_hash_player_pin   → players.player_pin
--   trg_coaches_hash_pin / trg_hash_coach_pin    → coaches.pin
-- Hepsi düşürülür; "if exists" sayesinde olmayan ad hata vermez.
drop trigger if exists trg_players_hash_pin on public.players;
drop trigger if exists trg_hash_player_pin on public.players;
drop trigger if exists trg_coaches_hash_pin on public.coaches;
drop trigger if exists trg_hash_coach_pin on public.coaches;

alter table public.players drop column if exists player_pin;
alter table public.players drop column if exists pin_hash;
alter table public.players drop column if exists pin_changed;
alter table public.coaches drop column if exists pin;
alter table public.coaches drop column if exists pin_hash;

-- ---------------------------------------------------------------------
-- 4) TABLO YETKİLERİNİ GERİ VER (select "*" tekrar çalışsın)
--    FAZ 1'deki kolon listesi yaklaşımları artık gereksiz.
-- ---------------------------------------------------------------------
grant select on public.players to anon, authenticated;
grant select on public.coaches to anon, authenticated;

-- Yazma: FAZ 1'de kaldırılan kolonlar artık yok; normal grant verilebilir.
-- (bound_device_id yönetim ekranında görünmeli; yönetim oradan açar.)
grant update on public.players to anon, authenticated;
grant update on public.coaches to authenticated;

-- NOT (FAZ 1'deki hatanın düzeltmesi): "select (kolon...) ile geri alma"
-- Postgres'te İŞE YARAMAZ — kolon yetkileri toplamdır, tablo yetkisi zaten
-- varsa kolon revoke'u hiçbir şeyi gizlemez. Bu yüzden coach_code'u anon'dan
-- ayırmaktan VAZGEÇTİK: PIN artık tabloya erişilemez ve giriş yalnızca
-- sunucu tarafında doğrulandığı için antrenör kodunun görünür olması tek
-- başına kimlik bilgisi sızıntısı değil. Gerçek çözüm FAZ 2: PII kolonlarını
-- da ayırmak veya paneli API'ye taşımak.

-- =====================================================================
-- 5) GİRİŞ / PIN RPC'LERİ — artık kimlik tablolarını okur
-- =====================================================================
do $$
declare r record;
begin
  for r in
    select p.oid::regprocedure::text as sig
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname in ('verify_pin_login_rpc','update_player_pin_rpc',
                         'admin_reset_player_pin_rpc','admin_reset_coach_pin_rpc','pin_matches')
  loop
    execute 'drop function ' || r.sig;
  end loop;
end $$;

create or replace function public.pin_matches(p_pin text, p_hash text)
returns boolean
language sql stable security definer
set search_path = public, extensions, pg_catalog
as $$
  select coalesce(p_hash,'') <> '' and coalesce(p_pin,'') <> ''
     and crypt(p_pin, p_hash) = p_hash
$$;
revoke all on function public.pin_matches(text, text) from public, anon, authenticated;
grant execute on function public.pin_matches(text, text) to service_role;

create or replace function public.verify_pin_login_rpc(
  p_code text,
  p_pin text,
  p_role text default 'player',
  p_device_id text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions, pg_catalog
as $$
declare
  r       record;
  c       record;
  h       text;
  pl      text;
  dev     text;
  kimlik  text := nullif(trim(coalesce(p_code, '')), '');
begin
  if kimlik is null or nullif(trim(coalesce(p_pin,'')),'') is null then
    return jsonb_build_object('ok', false, 'kod', 'bad_request',
                              'error', 'Kod ve PIN zorunludur.');
  end if;

  if coalesce(p_role,'player') = 'coach' then
    select co.* into r from public.coaches co
     where lower(trim(coalesce(co.coach_code,''))) = lower(kimlik) limit 1;
    if not found then
      return jsonb_build_object('ok', false, 'kod', 'not_found',
                                'error', 'Antrenör kodu bulunamadı.');
    end if;
    if r.is_active = false then
      return jsonb_build_object('ok', false, 'kod', 'inactive',
                                'error', 'Antrenör kaydınız pasif durumda.');
    end if;

    select * into c from public.coach_credentials where coach_id = r.id;
    h  := nullif(trim(coalesce(c.pin_hash,'')),'');
    pl := nullif(trim(coalesce(c.pin,'')),'');

    if h is not null and crypt(p_pin, h) = h then
      null;
    elsif pl is not null and pl = p_pin then
      insert into public.coach_credentials (coach_id, pin_hash, pin)
      values (r.id, crypt(p_pin, gen_salt('bf')), pl)
      on conflict (coach_id) do update
        set pin_hash = crypt(p_pin, gen_salt('bf')), pin = excluded.pin,
            updated_at = now();
    else
      return jsonb_build_object('ok', false, 'kod', 'wrong_pin',
                                'error', 'Antrenör şifresi hatalı.');
    end if;

    return jsonb_build_object('ok', true, 'coach', to_jsonb(r));
  end if;

  select p.* into r from public.players p
   where lower(trim(coalesce(p.player_code,''))) = lower(kimlik) limit 1;
  if not found then
    return jsonb_build_object('ok', false, 'kod', 'not_found',
                              'error', format('"%s" koduyla kayıtlı sporcu bulunamadı.', kimlik));
  end if;

  select * into c from public.player_credentials where player_id = r.id;
  h  := nullif(trim(coalesce(c.pin_hash,'')),'');
  pl := nullif(trim(coalesce(c.player_pin,'')),'');

  if h is not null and crypt(p_pin, h) = h then
    null;
  elsif pl is not null and pl = p_pin then
    insert into public.player_credentials (player_id, pin_hash, player_pin, pin_changed)
    values (r.id, crypt(p_pin, gen_salt('bf')), pl, coalesce(c.pin_changed, false))
    on conflict (player_id) do update
      set pin_hash = crypt(p_pin, gen_salt('bf')), player_pin = excluded.player_pin,
          updated_at = now();
  else
    return jsonb_build_object('ok', false, 'kod', 'wrong_pin',
                              'error', 'Sporcu kodu veya PIN hatalı.');
  end if;

  -- Cihaz kilidi: bağlı cihaz varsa ve istemci cihaz kimliğini göndermese bile
  -- giriş engellenir.
  dev := nullif(trim(coalesce(r.bound_device_id,'')),'');
  if dev is not null and dev <> trim(coalesce(p_device_id,'')) then
    return jsonb_build_object('ok', false, 'kod', 'device_locked',
                              'error', 'Bu sporcu hesabı farklı bir cihaza bağlı.');
  end if;
  if dev is null and nullif(trim(coalesce(p_device_id,'')),'') is not null then
    update public.players set bound_device_id = trim(p_device_id) where id = r.id;
    r.bound_device_id := trim(p_device_id);
  end if;

  return jsonb_build_object('ok', true, 'player', to_jsonb(r));
end $$;

create or replace function public.update_player_pin_rpc(
  p_player_id uuid,
  p_old_pin text,
  p_new_pin text
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions, pg_catalog
as $$
declare c record; yeni text := nullif(trim(coalesce(p_new_pin,'')),'');
begin
  if yeni is null or char_length(yeni) < 4 or char_length(yeni) > 8 or yeni !~ '^[0-9]+$' then
    return jsonb_build_object('ok', false, 'kod', 'bad_pin',
      'error', 'Yeni PIN 4-8 haneli rakamlardan oluşmalıdır.');
  end if;
  if not exists (select 1 from public.players where id = p_player_id) then
    return jsonb_build_object('ok', false, 'kod', 'not_found', 'error', 'Sporcu bulunamadı.');
  end if;

  select * into c from public.player_credentials where player_id = p_player_id;
  if coalesce(c.pin_hash,'') <> '' then
    if crypt(coalesce(p_old_pin,''), c.pin_hash) <> c.pin_hash
       and coalesce(c.player_pin,'') <> coalesce(p_old_pin,'') then
      return jsonb_build_object('ok', false, 'kod', 'wrong_pin',
                                'error', 'Mevcut PIN doğrulanamadı.');
    end if;
  elsif coalesce(c.player_pin,'') <> coalesce(p_old_pin,'') then
    return jsonb_build_object('ok', false, 'kod', 'wrong_pin',
                              'error', 'Mevcut PIN doğrulanamadı.');
  end if;

  insert into public.player_credentials (player_id, pin_hash, player_pin, pin_changed)
  values (p_player_id, crypt(yeni, gen_salt('bf')), yeni, true)
  on conflict (player_id) do update
    set pin_hash = crypt(yeni, gen_salt('bf')), player_pin = yeni,
        pin_changed = true, updated_at = now();

  return jsonb_build_object('ok', true, 'kod', 'updated');
end $$;

create or replace function public.admin_reset_player_pin_rpc(
  p_player_id uuid, p_new_pin text
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions, pg_catalog
as $$
declare yeni text := nullif(trim(coalesce(p_new_pin,'')),'');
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

  insert into public.player_credentials (player_id, pin_hash, player_pin, pin_changed)
  values (p_player_id, crypt(yeni, gen_salt('bf')), yeni, true)
  on conflict (player_id) do update
    set pin_hash = crypt(yeni, gen_salt('bf')), player_pin = yeni,
        pin_changed = true, updated_at = now();

  return jsonb_build_object('ok', true, 'kod', 'reset', 'player_pin', yeni);
end $$;

create or replace function public.admin_reset_coach_pin_rpc(
  p_coach_id uuid, p_new_pin text
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions, pg_catalog
as $$
declare yeni text := nullif(trim(coalesce(p_new_pin,'')),'');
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

  insert into public.coach_credentials (coach_id, pin_hash, pin)
  values (p_coach_id, crypt(yeni, gen_salt('bf')), yeni)
  on conflict (coach_id) do update
    set pin_hash = crypt(yeni, gen_salt('bf')), pin = yeni, updated_at = now();

  return jsonb_build_object('ok', true, 'kod', 'reset', 'pin', yeni);
end $$;

-- Sunucu tarafı (service-role) PIN yazımı: üyelik onayı gibi akışlarda sporcu
-- kaydıyla aynı istekte PIN tanımlanır. Yönetici tarayıcıdan çağıramaz
-- (execute yetkisi yok); onun için admin_reset_player_pin_rpc var.
create or replace function public.set_player_pin_rpc(
  p_player_id uuid,
  p_new_pin text
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions, pg_catalog
as $$
declare yeni text := nullif(trim(coalesce(p_new_pin,'')),'');
begin
  if yeni is null or char_length(yeni) < 4 or char_length(yeni) > 8 or yeni !~ '^[0-9]+$' then
    return jsonb_build_object('ok', false, 'kod', 'bad_pin',
      'error', 'PIN 4-8 haneli rakamlardan oluşmalıdır.');
  end if;
  if not exists (select 1 from public.players where id = p_player_id) then
    return jsonb_build_object('ok', false, 'kod', 'not_found', 'error', 'Sporcu bulunamadı.');
  end if;

  insert into public.player_credentials (player_id, pin_hash, player_pin, pin_changed)
  values (p_player_id, crypt(yeni, gen_salt('bf')), yeni, false)
  on conflict (player_id) do update
    set pin_hash = crypt(yeni, gen_salt('bf')), player_pin = yeni, updated_at = now();

  return jsonb_build_object('ok', true, 'kod', 'set', 'player_pin', yeni);
end $$;

revoke all on function public.set_player_pin_rpc(uuid, text) from public, anon, authenticated;
grant execute on function public.set_player_pin_rpc(uuid, text) to service_role;

grant execute on function public.verify_pin_login_rpc(text, text, text, text) to anon, authenticated, service_role;
grant execute on function public.update_player_pin_rpc(uuid, text, text)      to anon, authenticated, service_role;
grant execute on function public.admin_reset_player_pin_rpc(uuid, text)       to authenticated, service_role;
grant execute on function public.admin_reset_coach_pin_rpc(uuid, text)        to authenticated, service_role;

commit;

-- ---------------------------------------------------------------------
-- 6) DOĞRULAMA (publishable/anon anahtarla)
--   a) select=*  → 200 ve hiçbir PIN/hash kolonu YOK
--      GET /rest/v1/players?select=*&limit=1
--   b) kimlik tabloya erişim → 401/404
--      GET /rest/v1/player_credentials?select=*
--   c) giriş (gerçek kod/PIN ile):
--      select public.verify_pin_login_rpc('IKB-101','<gerçek-pin>','player');
--   d) mobil/web uygulamada sporcu girişi ve kadro ekranı çalışmalı.
-- ---------------------------------------------------------------------

-- FAZ 2 kalıntıları:
--  • parent_phone / birth_date hâlâ anon tarafından okunabiliyor. Varsayılan
--    PIN artık veli telefonundan üretilmiyor (yeni onaylarda rastgele), ama
--    ESKİ 10 sporcunun PIN'i telefonun son 4 hanesi olabilir → hepsini
--    admin_reset_player_pin_rpc ile yenileyin, sonra bu kolonları da daraltın.
--  • player_credentials.player_pin / coach_credentials.pin düz metin yedeği,
--    tüm personel/sporcu bir kez hash ile giriş yaptıktan sonra düşürülebilir.
--  • club_messages / trainings / dues gibi tablolara istemci yazmaları hâlâ
--    anon anahtarla yapılıyor (panel API'ye taşınmalı).
