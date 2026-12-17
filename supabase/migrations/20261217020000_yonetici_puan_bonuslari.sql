-- ============================================================
-- 20261217020000_yonetici_puan_bonuslari.sql  (2026-12-17)
-- YÖNETİCİ PUAN BONUSU (KULÜP BONUSU).
--
-- Kural (kullanıcı kararı 2026-12-17): yönetim panelindeki + puan artık
-- players.skill_points'e DOĞRUDAN yazılmaz; buraya "bekleyen ödül" satırı
-- olarak düşer (refleks haftalık ödülüyle aynı model). Sporcu mobil/web
-- "ÖDÜLLERİM" kısmında "Topla" dediğinde puanlar skill_points'e eklenir.
--
-- SİLME (geri alma) kuralı:
--   • Bonus HENÜZ TOPLANMAMIŞSA  → satır silinir, sporcuya dokunulmaz.
--   • Bonus TOPLANMIŞSA          → önce sporcunun harcamadığı puandan
--     (skill_points bankası) düşülür; yetmezse EN YÜKSEK YETENEKTEN
--     (eşitlikte pace→shooting→passing→dribbling→defending→physical
--     sırasıyla) 20 TABANINA kadar telafi edilir; yetmezse mümkün olan
--     düşülür ve "stat_yetersiz" döner. Taban 20'nin altına ASLA inilmez.
--   Geri alınan satır her iki durumda da silinir → çift geri alma olmaz
--   (ikinci deneme "bulunamadi" yer).
--
-- ERİŞİM MODELİ (refleks_weekly_rewards ile aynı tercih):
-- Sporcu uygulamaları Supabase Auth oturumu TAŞIMAZ; kimlik x-player-session
-- token'ıdır. Bu yüzden tabloya yalnız service role erişir (üç politika);
-- okuma/toplama/geri alma web API'si üzerinden yapılır:
--   /api/yonetici-bonus            → sporcu: listele | topla   (x-player-session)
--   /api/admin/yonetici-bonus      → personel: ekle | listele-son | sil (staff-session)
--
-- TAMAMEN İDEMPOTENT: dashboard'dan tekrar çalıştırılabilir (drop-if-exists /
-- create-or-replace).
-- ============================================================

create table if not exists public.yonetici_point_grants (
  id             uuid primary key default gen_random_uuid(),
  player_id      uuid not null references public.players(id) on delete cascade,
  puan           integer not null check (puan > 0),
  aciklama       text,
  alindi         boolean not null default false,
  alindigi_tarih timestamptz,
  created_by     text,                     -- panelde "ekleyen" (kim: örn "admin:AY" / e-posta)
  created_at     timestamptz not null default now()
);

-- Sporcunun bekleyen/toplanmış bonusları ("Topla" ve ÖDÜLLERİM sorgusu).
create index if not exists idx_yonetici_bonus_player_alindi
  on public.yonetici_point_grants (player_id, alindi);

-- Paneldeki "son 100 bonus" listesi.
create index if not exists idx_yonetici_bonus_created
  on public.yonetici_point_grants (created_at desc);

alter table public.yonetici_point_grants enable row level security;

-- ÜRETİM YASAĞI (istemci): satırı yalnız sunucu üretir/okur/değiştirir;
-- service_role RLS'i zaten baypas eder — bu politikalar niyeti belgeler.
-- (yeniden çalıştırılabilirlik: kısmen uygulanmış bir turda 42710 vermesin)
drop policy if exists yonetici_bonus_insert_service on public.yonetici_point_grants;
create policy yonetici_bonus_insert_service
  on public.yonetici_point_grants for insert
  to service_role
  with check (true);

drop policy if exists yonetici_bonus_select_service on public.yonetici_point_grants;
create policy yonetici_bonus_select_service
  on public.yonetici_point_grants for select
  to service_role
  using (true);

drop policy if exists yonetici_bonus_update_service on public.yonetici_point_grants;
create policy yonetici_bonus_update_service
  on public.yonetici_point_grants for update
  to service_role
  with check (true);

-- ---------------------------------------------------------------------------
-- TOPLAMA RPC — sporcunun TÜM bekleyen kulüp bonuslarını tek işlemden alır:
--   1) alindi=false satırları kilitlenip alindi=true + alindigi_tarih=now,
--   2) toplam players.skill_points'e EKLENİR (refleks_odul_topla_rpc ile aynı
--      bank — tüm puan göstergeleri bu kolonu okur),
--   3) {ok, adet, puan, yeni_toplam} döner.
-- Çift tıklama zararsız: ikinci çağrıda alınacak satır kalmaz (adet=0).
-- Yetki: service role yalnız web API'si üzerinden çağırır; sporcu kimliği
-- x-player-session ile sunucuda doğrulanmış olur. İstemci rollerine OPEN DEĞİL.
-- ---------------------------------------------------------------------------
create or replace function public.yonetici_bonus_topla_rpc(p_player_id uuid)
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
    select id, coalesce(puan, 0) as puan
      from public.yonetici_point_grants
     where player_id = p_player_id
       and alindi = false
     for update
  loop
    update public.yonetici_point_grants
       set alindi = true,
           alindigi_tarih = now()
     where id = satir.id;

    toplam := toplam + greatest(0, satir.puan);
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

-- ---------------------------------------------------------------------------
-- GERİ ALMA RPC — paneldeki "Geri Al" (yalnız admin) bu fonksiyonu çağırır.
--   * satır FOR UPDATE kilitlenir (çift tıklama / eşzamanlı toplama yarışını
--     kırar: topla RPC'si de aynı satırı kilitler).
--   * alindi=false  → satır silinir, {ok, durum:"hic_eklenmemisti", dusulen:0}.
--   * alindi=true   → N=puan puan geri istenir:
--       baki = skill_points bankası → önce oradan düşülür,
--       kalan olursa 6 yetenek kolonu EN YÜKSEKTEN başlanarak 20 TABANINA
--       kadar düşülür (eşitlikte pace→shooting→passing→dribbling→
--       defending→physical). Tüm yetenekler tabana inse de yetmezse mümkün
--       olan düşülür ve durum="stat_yetersiz" + eksik döner.
--   Başarılı geri alma satırı SİLER (tek seferlik telafi — iki kez düşüm
--   olmaz). card_title yenileme yetki doğrulamasıyla birlikte API katmanında
--   yapılır (lib/card-tiers ile birebir aynı türetme).
-- Yetki: yalnız service role (web API'si, admin kapısından geçmiş istek).
-- ---------------------------------------------------------------------------
create or replace function public.yonetici_bonus_geri_al_rpc(p_grant_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions, pg_catalog
as $$
declare
  v_grant    record;
  v_player   uuid;
  v_n        integer;
  v_baki     integer;
  v_banka    integer;
  v_kalan    integer;
  v_yeni     integer;
  v_s1       integer; -- pace
  v_s2       integer; -- shooting
  v_s3       integer; -- passing
  v_s4       integer; -- dribbling
  v_s5       integer; -- defending
  v_s6       integer; -- physical
  v_keys     text[]   := array['pace','shooting','passing','dribbling','defending','physical'];
  v_vals     integer[] := array[20,20,20,20,20,20];
  v_deg      boolean[] := array[false,false,false,false,false,false];
  v_i        integer;
  v_j        integer;
  v_en       integer;
  v_eni      integer;
  v_dus      integer;
  v_statlar  jsonb := '{}'::jsonb;
begin
  if p_grant_id is null then
    return jsonb_build_object('ok', false, 'kod', 'bad_request',
      'error', 'Bonus kimliği gerekli.');
  end if;

  select id, player_id, coalesce(puan, 0) as puan, alindi
    into v_grant
    from public.yonetici_point_grants
   where id = p_grant_id
   for update;

  if not found then
    return jsonb_build_object('ok', false, 'kod', 'bulunamadi',
      'error', 'Geri alınacak bonus kaydı bulunamadı (zaten silinmiş olabilir).');
  end if;

  -- 1) Hiç toplanmamış bonus: sporcunun puanına hiç yansımamıştı → satır yeter.
  if not v_grant.alindi then
    delete from public.yonetici_point_grants where id = p_grant_id;
    return jsonb_build_object(
      'ok', true,
      'durum', 'hic_eklenmemisti',
      'dusulen', 0,
      'puan', greatest(0, v_grant.puan),
      'player_id', v_grant.player_id
    );
  end if;

  v_n      := greatest(1, v_grant.puan);
  v_player := v_grant.player_id;

  -- INTO hedefleri düz değişken olmalı (alt indisli hedef her sürümde
  -- desteklenmez) → önce skalarlar, sonra diziye kopyalanır.
  select coalesce(skill_points, 0),
         coalesce(pace, 20), coalesce(shooting, 20), coalesce(passing, 20),
         coalesce(dribbling, 20), coalesce(defending, 20), coalesce(physical, 20)
    into v_baki, v_s1, v_s2, v_s3, v_s4, v_s5, v_s6
    from public.players
   where id = v_player;

  if not found then
    return jsonb_build_object('ok', false, 'kod', 'bulunamadi',
      'error', 'Sporcu kaydı bulunamadı.');
  end if;

  v_vals := array[v_s1, v_s2, v_s3, v_s4, v_s5, v_s6];

  -- 2) Önce banka (harcanmamış puan), sonra yetenekler.
  v_banka := least(greatest(v_baki, 0), v_n);
  v_kalan := v_n - v_banka;
  v_yeni  := greatest(v_baki, 0) - v_banka;

  -- 3) Kalan varsa en yüksek yetenekten 20 tabanına kadar telafi et.
  if v_kalan > 0 then
    for v_i in 1..6 loop
      exit when v_kalan <= 0;
      v_en := 0;
      v_eni := 0;
      -- Tabana indirilmiş kolonlar (v_deg) tekrar seçilmez; strict ">"
      -- eşitlikte kolon sırasını (pace→...→physical) korur.
      for v_j in 1..6 loop
        if not v_deg[v_j] and v_vals[v_j] > v_en then
          v_en  := v_vals[v_j];
          v_eni := v_j;
        end if;
      end loop;
      exit when v_eni = 0 or v_en <= 20; -- tüm kolonlar tabanda: telafi bitti
      v_dus := least(v_kalan, v_en - 20);
      v_vals[v_eni] := v_vals[v_eni] - v_dus;
      v_deg[v_eni]  := true;
      v_kalan := v_kalan - v_dus;
    end loop;

    for v_j in 1..6 loop
      if v_deg[v_j] then
        v_statlar := v_statlar || jsonb_build_object(v_keys[v_j], v_vals[v_j]);
      end if;
    end loop;
  end if;

  -- 4) Tek güncelleme: banka her zaman, değişen kolonlar ayrıca yazılır
  --    (değişmeyen kolonlar oldugu gibi kalır — NULL istatistik bozulmaz).
  update public.players
     set skill_points = v_yeni,
         pace       = case when v_deg[1] then v_vals[1] else pace end,
         shooting   = case when v_deg[2] then v_vals[2] else shooting end,
         passing    = case when v_deg[3] then v_vals[3] else passing end,
         dribbling  = case when v_deg[4] then v_vals[4] else dribbling end,
         defending  = case when v_deg[5] then v_vals[5] else defending end,
         physical   = case when v_deg[6] then v_vals[6] else physical end
   where id = v_player;

  -- 5) Bonus satırı silinir: geri alma TEK SEFERLİKTİR (çift düşüm imkânsız).
  delete from public.yonetici_point_grants where id = p_grant_id;

  return jsonb_build_object(
    'ok', true,
    'durum', case when v_kalan > 0 then 'stat_yetersiz' else 'geri_alindi' end,
    'player_id', v_player,
    'puan', v_n,
    'bankadan_dusulen', v_banka,
    'statlardan_dusulen', v_n - v_banka - v_kalan,
    'eksik', v_kalan,
    'statlar', v_statlar,
    'yeni_skill_points', v_yeni
  );
end $$;

revoke all on function public.yonetici_bonus_topla_rpc(uuid) from public, anon, authenticated;
grant execute on function public.yonetici_bonus_topla_rpc(uuid) to service_role;

revoke all on function public.yonetici_bonus_geri_al_rpc(uuid) from public, anon, authenticated;
grant execute on function public.yonetici_bonus_geri_al_rpc(uuid) to service_role;
