-- =====================================================================
--  PUANLAMA KURALININ SUNUCUYA TAŞINMASI (FAZ 2B — SIRA 1/2)
--  Supabase SQL Editor'de çalıştırılır.
--
--  NEDEN
--  Tahmin puanını bugün TARAYICI hesaplıyordu:
--    web src/components/ikbal/MatchPredictionCard.tsx:134 getOutcomeCode
--    web src/components/ikbal/MatchPredictionCard.tsx:140 scorePredictionAgainstResult
--    web src/components/ikbal/MatchPredictionCard.tsx:565 handleClaimReward
--  handleClaimReward şu iki yazmayı doğrudan anon anahtarla yapıyordu:
--    match_predictions.reward_claimed/awarded_points  (:597)
--    players.skill_points = okunan_deger + rewardPts  (:637-649)
--  Yani (a) puanı saldırgan seçiyordu, (b) "oku + ekle" yarışı (lost update)
--  vardı: aynı sporcuya iki eşzamanlı işlem puan kaybederdi, (c) başkasının
--  tahmini talep edilebiliyordu.
--
--  KURAL (mevcut istemci davranışının BİREBİR portu — sayılar uydurma değil):
--    sonuç tuttuysa (MS 1 / X / 2)            +3
--    ev sahibi golü tam tuttuysa               +1
--    deplasman golü tam tuttuysa               +1
--    ilk golcüyü bildiyse                      +çarpan
--      çarpan yalnızca 1, 2 veya 3 olabilir; başka değer ise 1 sayılır
--    => üst sınır 8 puan
--  Sonuç kabulü için match_results.is_finalized = true şarttır (istemcide
--  resMap yalnızca is_finalized satırlarla doluyor, :263) ve eşleşme
--  match_results.match_id -> tasks_assignments.title üzerinden kurulur.
--  Sonuç yoksa admin prediction satırına işlediyse actual_home_score /
--  actual_away_score / actual_scorer_name kullanılır (istemci yedeği, :434-447).
--
--  Türkçe küçük harf: istemci toLocaleLowerCase("tr-TR") kullanıyor; Postgres
--  lower() 'I'/'İ' ayrımını aynı yapmaz. tr_lower() yardımcıyla eşitlenir.
--
--  DÜZELTME NOTU (canlı): bu dosyadaki fonksiyonlar
--  20261201200000_puanlama_rpc_saglamlastirma.sql ile DEĞİŞTİRİLDİ —
--  (a) claim içindeki (res->'actual_scorers')::text[] cast'ı ve (b)
--  goal_events şekli 502 üretti; calc'ın 6. parametresi artık text[] değil
--  jsonb. Bu dosya tarihçe olarak duruyor; YENİDEN ÇALIŞTIRMAYIN.
--  Aşağıdaki 3. doğrulama yorumu da hatalıydı (beklenen 6 değil 5).
-- =====================================================================

begin;

-- ---------------------------------------------------------------------
-- 1) Türkçe duyarlı küçük harf (ad eşleştirmesi için)
-- ---------------------------------------------------------------------
create or replace function public.tr_lower(p_value text)
returns text
language sql immutable
set search_path = public, pg_catalog
as $$
  select lower(
    replace(replace(replace(coalesce(p_value, ''),
      'İ', 'i'),   -- İ -> i
      'I', 'ı'),   -- I -> ı (Türkçe)
      'Ş', 'ş')
  )
$$;
revoke all on function public.tr_lower(text) from public, anon, authenticated;
grant execute on function public.tr_lower(text) to service_role;

-- ---------------------------------------------------------------------
-- 2) Puan hesabı (saf fonksiyon — test etmesi kolay)
-- ---------------------------------------------------------------------
create or replace function public.calc_prediction_points_rpc(
  p_pred_home int,
  p_pred_away int,
  p_actual_home int,
  p_actual_away int,
  p_pred_scorer text,
  p_actual_scorers text[],
  p_multiplier int
)
returns jsonb
language plpgsql immutable
set search_path = public, pg_catalog
as $$
declare
  v_outcome_hit boolean;
  v_home_hit    boolean;
  v_away_hit    boolean;
  v_scorer_hit  boolean;
  v_mult        int := 1;
  v_points      int := 0;
  v_pred_sc     text := public.tr_lower(btrim(coalesce(p_pred_scorer, '')));
begin
  v_outcome_hit := (sign(p_pred_home - p_pred_away) = sign(p_actual_home - p_actual_away));
  v_home_hit    := p_pred_home  = p_actual_home;
  v_away_hit    := p_pred_away  = p_actual_away;

  v_scorer_hit := v_pred_sc <> '' and exists (
    select 1 from unnest(coalesce(p_actual_scorers, '{}'::text[])) as s(name)
     where public.tr_lower(btrim(coalesce(s.name, ''))) = v_pred_sc
  );

  v_mult := case when coalesce(p_multiplier, 1) in (1,2,3) then p_multiplier else 1 end;

  if v_outcome_hit then v_points := v_points + 3; end if;
  if v_home_hit    then v_points := v_points + 1; end if;
  if v_away_hit    then v_points := v_points + 1; end if;
  if v_scorer_hit  then v_points := v_points + v_mult; end if;

  return jsonb_build_object(
    'points', v_points,
    'outcome_hit', v_outcome_hit,
    'home_goal_hit', v_home_hit,
    'away_goal_hit', v_away_hit,
    'scorer_hit', v_scorer_hit,
    'used_multiplier', v_mult
  );
end $$;
revoke all on function public.calc_prediction_points_rpc(int,int,int,int,text,text[],int)
  from public, anon, authenticated;
grant execute on function public.calc_prediction_points_rpc(int,int,int,int,text,text[],int)
  to service_role;

-- ---------------------------------------------------------------------
-- 3) Sonucu çöz: tahmin -> kesinleşmiş maç sonucu (veya satıra işlenmiş skor)
--    READ ONLY. actual_* null dönerse sonuç açıklanmamış demektir.
-- ---------------------------------------------------------------------
create or replace function public.resolve_prediction_result_rpc(p_prediction_id uuid)
returns jsonb
language plpgsql stable
set search_path = public, pg_catalog
as $$
declare
  p        record;
  mr       record;
  v_home   int;
  v_away   int;
  v_scorer text;
  v_scorers text[] := '{}'::text[];
begin
  select * into p from public.match_predictions where id = p_prediction_id;
  if not found then
    return jsonb_build_object('declared', false, 'kod', 'not_found');
  end if;

  -- 1) tercih: kesinleşmiş resmi sonuç. Önce match_id ile (satırda tutuluyorsa),
  --    olmazsa başlık -> tasks_assignments -> match_results (istemcideki gibi).
  select * into mr
    from public.match_results res
    join public.tasks_assignments t on t.id = res.match_id
   where res.is_finalized = true
     and (
           (p.match_id is not null and res.match_id = p.match_id)
        or lower(btrim(t.title)) = lower(btrim(coalesce(p.match_title, '')))
     )
   order by (p.match_id is not null and res.match_id = p.match_id) desc nulls last,
            res.updated_at desc nulls last
   limit 1;

  if found then
    v_home := mr.home_goals;
    v_away := mr.away_goals;
    if mr.goal_events is not null then
      select coalesce(array_agg(g ->> 'player_name'), '{}'::text[])
        into v_scorers
        from jsonb_array_elements(mr.goal_events::jsonb) as g
       where coalesce(g ->> 'player_name', '') <> '';
    end if;
    return jsonb_build_object(
      'declared', true, 'kaynak', 'match_results',
      'actual_home', v_home, 'actual_away', v_away,
      'actual_scorers', v_scorers,
      'prediction', jsonb_build_object(
        'player_id', p.player_id, 'match_title', p.match_title,
        'home_score', p.home_score, 'away_score', p.away_score,
        'first_scorer_name', p.first_scorer_name,
        'scorer_multiplier', p.scorer_multiplier,
        'reward_claimed', p.reward_claimed, 'awarded_points', p.awarded_points
      )
    );
  end if;

  -- 2) yedek: yönetim tahmin satırına işlediyse
  if p.actual_home_score is not null and p.actual_away_score is not null then
    return jsonb_build_object(
      'declared', true, 'kaynak', 'prediction_row',
      'actual_home', p.actual_home_score, 'actual_away', p.actual_away_score,
      'actual_scorers', string_to_array(coalesce(p.actual_scorer_name, ''), ','),
      'prediction', jsonb_build_object(
        'player_id', p.player_id, 'match_title', p.match_title,
        'home_score', p.home_score, 'away_score', p.away_score,
        'first_scorer_name', p.first_scorer_name,
        'scorer_multiplier', p.scorer_multiplier,
        'reward_claimed', p.reward_claimed, 'awarded_points', p.awarded_points
      )
    );
  end if;

  return jsonb_build_object('declared', false, 'kod', 'not_declared');
end $$;
revoke all on function public.resolve_prediction_result_rpc(uuid) from public, anon, authenticated;
grant execute on function public.resolve_prediction_result_rpc(uuid) to service_role;

-- ---------------------------------------------------------------------
-- 4) ÖDÜL TALEBİ — atomik ve sahip doğrulamalı
--    p_player_id yetkili UÇ tarafından (imzalı sporcu oturumundan) verilir;
--    fonksiyon ayrıca satır sahibini kendisi de doğrular (savunma derinliği).
-- ---------------------------------------------------------------------
create or replace function public.claim_prediction_reward_rpc(
  p_prediction_id uuid,
  p_player_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  p        public.match_predictions%rowtype;
  res      jsonb;
  calc     jsonb;
  pts      int;
begin
  -- satırı kilitler: eşzamanlı iki talep aynı puanı iki kez yazamaz
  select * into p from public.match_predictions
   where id = p_prediction_id
     for update;

  if not found then
    return jsonb_build_object('ok', false, 'kod', 'not_found',
                              'error', 'Tahmin bulunamadı.');
  end if;

  if p.player_id is distinct from p_player_id then
    return jsonb_build_object('ok', false, 'kod', 'not_owner',
      'error', 'Bu tahmin sizin adınıza kayıtlı değil.');
  end if;

  if coalesce(p.reward_claimed, false) then
    return jsonb_build_object('ok', false, 'kod', 'already_claimed',
      'error', 'Bu ödül zaten aktarılmış.', 'awarded_points', p.awarded_points);
  end if;

  res := public.resolve_prediction_result_rpc(p_prediction_id);
  if coalesce((res->>'declared')::boolean, false) is not true then
    return jsonb_build_object('ok', false, 'kod', 'not_declared',
      'error', 'Maç sonucu açıklanmadan puan aktarılamaz.');
  end if;

  calc := public.calc_prediction_points_rpc(
    coalesce(p.home_score, 0), coalesce(p.away_score, 0),
    (res->>'actual_home')::int, (res->>'actual_away')::int,
    p.first_scorer_name,
    coalesce((res->'actual_scorers')::text[], '{}'::text[]),
    coalesce(p.scorer_multiplier, 1)
  );
  pts := coalesce((calc->>'points')::int, 0);

  if pts <= 0 then
    -- puansız talepler de işaretlenir: aksi halde buton sonsuza kadar dener
    update public.match_predictions
       set reward_claimed = true, awarded_points = 0
     where id = p_prediction_id;
    return jsonb_build_object('ok', true, 'kod', 'zero_points',
      'awarded_points', 0, 'detail', calc);
  end if;

  update public.match_predictions
     set reward_claimed = true, awarded_points = pts
   where id = p_prediction_id;

  -- kaybedilen-güncelleme (lost update) yarışını öldüren tek atomik ifade:
  update public.players
     set skill_points = coalesce(skill_points, 0) + pts
   where id = p_player_id;

  return jsonb_build_object('ok', true, 'kod', 'awarded',
    'awarded_points', pts, 'detail', calc, 'sonuc', res);
end $$;

revoke all on function public.claim_prediction_reward_rpc(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.claim_prediction_reward_rpc(uuid, uuid) to service_role;

commit;

-- ---------------------------------------------------------------------
-- 6) DOĞRULAMA (SQL editöründe, salt okunur)
--    -- kural kontrolü: 3+1+1+3 = 8
--    select public.calc_prediction_points_rpc(2,1, 2,1, 'Ahmet', array['Ahmet','Mehmet'], 3);
--    -- 0 puan: 0+0+0+0
--    select public.calc_prediction_points_rpc(0,3, 5,0, 'Ali', array['Veli'], 3);
--    -- çarpan 5 gelirse 1 sayılır; golcü listesi boş => 3+1+1+0 = 5 (6 değil)
--    select public.calc_prediction_points_rpc(1,0, 1,0, null, array[]::text[], 5);
--    -- gerçek bir tahmin için (id'yi kendiniz koyun):
--    select public.resolve_prediction_result_rpc('<prediction-uuid>');
--  Not: claim_prediction_reward_rpc YAZAR; test ederken kendi tahmin id'nizi
--  kullanın ya da testi uygulamanın içinden yapın.
-- ---------------------------------------------------------------------

-- FAZ 2B notu: bu RPC'ler yalnızca service_role'e açıktır. Yetki tespiti
-- HTTP katmanındadır: POST /api/player/record -> sporcuyuDogrula (imzalı
-- sporcu oturumu) -> claim RPC'sine p_player_id olarak token'daki kimlik verilir.
