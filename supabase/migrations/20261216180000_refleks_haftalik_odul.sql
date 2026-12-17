-- ============================================================
-- 20261216180000_refleks_haftalik_odul.sql  (2026-12-16)
-- REFLEKS KALECİ — HAFTALIK ÖDÜL SİSTEMİ.
--
-- Kural: her ISO haftası kapanışında (Pazartesi 21:00 TR, web cron'u
-- /api/refleks-odul) o haftanın game_scores en iyi skoru oyuncu başına
-- sıralanır; ilk 5'e ödül satırı yazılır:
--   1. → 7 puan, 2. → 5 puan, 3. → 3 puan, 4. ve 5. → teselli 1 puan.
-- Sporcu "Ödülü Topla" dediğinde puanları OYUNCU KARTINA, yani
-- players.skill_points'e eklenir (hoş geldin hediyesi ve tahmin ödülüyle
-- aynı bank — tüm puan göstergeleri zaten bu kolonu okur, formül değişmez).
--
-- ERİŞİM MODELİ (game_scores ile aynı tercih — 20261215040000_refleks_ligi.sql):
-- Sporcu uygulamaları Supabase Auth oturumu TAŞIMAZ; kimlik, girişte sunucunun
-- verdiği imzalı x-player-session token'ıdır. Bu yüzden okuma ve toplama
-- web API'si (src/app/api/refleks-odul, service role) üzerinden yapılır:
--   - INSERT → yalnız service role (üretimi yalnız cron/panel ucu yapar),
--   - claim  → service role'un çağırdığı refleks_odul_topla_rpc (aşağıda):
--     satır SAHİBİNİN kimliği sunucu tarafından x-player-session'dan doğrulanır.
-- Yine de istemci rolleri için kendi satırını okuma / alınmamış satırı
-- "alındı" işaretleme politikaları tanımlanır: bugün ölü yoldur (oturum
-- yok), ama ileride sporcular Supabase Auth'a geçtiğinde anında çalışır.
-- ============================================================

create table if not exists public.refleks_weekly_rewards (
  id             uuid primary key default gen_random_uuid(),
  player_id      uuid not null references public.players(id) on delete cascade,
  hafta          text not null,            -- ISO-8601: "2026-W50" (Pzt–Paz)
  sira           integer not null,         -- 1..5 (o haftanın lig derecesi)
  odul_puani     integer not null,         -- 7 / 5 / 3 / 1 / 1
  alindi         boolean not null default false,
  alindigi_tarih timestamptz,
  created_at     timestamptz not null default now(),
  -- Hafta + sporcu tek satır: cron yeniden çalışsa da çift ödül oluşmaz
  -- (API upsert ... on conflict ignore ile yazar).
  unique (player_id, hafta)
);

-- Sporcunun ödül geçmişi + panelden "alınmamış var mı" sorgusu.
create index if not exists idx_refleks_odul_player
  on public.refleks_weekly_rewards (player_id, hafta desc);

-- Cron'un haftayı işaretlemesi / idempotent upsert için.
create index if not exists idx_refleks_odul_hafta
  on public.refleks_weekly_rewards (hafta);

alter table public.refleks_weekly_rewards enable row level security;

-- ÜRETİM YASAĞI (istemci): ödül satırını yalnız sunucu üretebilir.
-- (service_role RLS'i zaten baypas eder; bu politika niyeti belgeler ve
--  baypas kapalı bir ortama düşülse de insert'u kilitte tutar.)
-- (yeniden çalıştırılabilirlik: kısmen uygulanmış bir turda 42710 vermesin)
drop policy if exists refleks_odul_insert_service on public.refleks_weekly_rewards;
create policy refleks_odul_insert_service
  on public.refleks_weekly_rewards for insert
  to service_role
  with check (true);

-- Kendi ödüllerini oku (bkz. dosya başı: bugün ölü yol, Auth geçişine hazır).
drop policy if exists refleks_odul_select_own on public.refleks_weekly_rewards;
create policy refleks_odul_select_own
  on public.refleks_weekly_rewards for select
  to authenticated
  using (player_id = auth.uid());

-- Yalnız KENDİ alınmamış satırını "alındı" yapabilir; başka hiçbir kolon
-- değişimiyle birlikte geçemez (WITH CHECK alindi=true ister, USING
-- alindi=false ister). Değer kolonlarının değişmezliği ayrıca tetikleyicide.
drop policy if exists refleks_odul_update_claim on public.refleks_weekly_rewards;
create policy refleks_odul_update_claim
  on public.refleks_weekly_rewards for update
  to authenticated
  using (player_id = auth.uid() and alindi = false)
  with check (player_id = auth.uid() and alindi = true);

-- ---------------------------------------------------------------------------
-- DEĞİŞMEZ KOLONLAR — ödül satırının değerleri yazıldıktan sonra KİMSE tarafından
-- değiştirilemez (alindi/alindigi_tarih serbest). RLS kolon düzeyinde
-- kısıtlayamadığı için tek gerçek koruma burasıdır: alindi'yi true yaparken
-- odul_puani'ni 99999 yapma girişimi burada kırılır.
-- ---------------------------------------------------------------------------
create or replace function public.refleks_odul_kilit_sutunlar()
returns trigger
language plpgsql
as $$
begin
  new.player_id      := old.player_id;
  new.hafta          := old.hafta;
  new.sira           := old.sira;
  new.odul_puani     := old.odul_puani;
  new.created_at     := old.created_at;
  return new;
end $$;

drop trigger if exists trg_refleks_odul_kilit_sutunlar
  on public.refleks_weekly_rewards;
create trigger trg_refleks_odul_kilit_sutunlar
  before update on public.refleks_weekly_rewards
  for each row execute function public.refleks_odul_kilit_sutunlar();

-- ---------------------------------------------------------------------------
-- TOPLAMA RPC — sporcunun TÜM bekleyen ödüllerini tek işlemden alır:
--   1) alindi=false satırları kilitlenip alindi=true + alindigi_tarih=now,
--   2) toplam players.skill_points'e EKLENİR (yetenek puanı bankası —
--      mobil kart, ortak sıralama, web sporcu paneli hepsi bu kolonu gösterir),
--   3) {ok, adet, puan, yeni_toplam} döner.
-- Çift tıklama zararsız: ikinci çağrıda alınacak satır kalmaz (adet=0).
-- Yetki: service role yalnızca web API'si üzerinden çağırır; sporcu kimliği
-- x-player-session ile sunucuda doğrulanmış olur. İstemci rollerine OPEN DEĞİL.
-- ---------------------------------------------------------------------------
create or replace function public.refleks_odul_topla_rpc(p_player_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions, pg_catalog
as $$
declare
  satir      record;
  toplam     integer := 0;
  adet       integer := 0;
  yeni_toplam integer := 0;
begin
  if p_player_id is null then
    return jsonb_build_object('ok', false, 'kod', 'bad_request',
      'error', 'Sporcu kimliği gerekli.');
  end if;

  for satir in
    select id, coalesce(odul_puani, 0) as odul_puani
      from public.refleks_weekly_rewards
     where player_id = p_player_id
       and alindi = false
     for update
  loop
    update public.refleks_weekly_rewards
       set alindi = true,
           alindigi_tarih = now()
     where id = satir.id;

    toplam := toplam + greatest(0, satir.odul_puani);
    adet   := adet + 1;
  end loop;

  if adet = 0 then
    return jsonb_build_object('ok', true, 'adet', 0, 'puan', 0);
  end if;

  update public.players
     set skill_points = coalesce(skill_points, 0) + toplam
   where id = p_player_id
  returning coalesce(skill_points, 0) into yeni_toplam;

  return jsonb_build_object(
    'ok', true,
    'adet', adet,
    'puan', toplam,
    'yeni_toplam', yeni_toplam
  );
end $$;

revoke all on function public.refleks_odul_topla_rpc(uuid) from public, anon, authenticated;
grant execute on function public.refleks_odul_topla_rpc(uuid) to service_role;
