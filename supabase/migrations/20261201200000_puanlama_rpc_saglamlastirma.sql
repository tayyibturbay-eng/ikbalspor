-- =====================================================================
--  PUANLAMA RPC'LERİNİN SAĞLAMLAŞTIRILMASI (FAZ 2B — SIRA 2 düzeltmesi)
--  Supabase SQL Editor'de çalıştırılır. 20261201190000'nin ÜZERİNE yazılır;
--  o dosyayı tekrar çalıştırmanıza gerek yok.
--
--  NEDEN: canlıda "Ödül aktarılamadı" (POST /api/player/record -> 502
--  rpc_failed) geldi. 20261201190000 içinde patlamaya açık ÜÇ yer vardı ve
--  ucu bu hataları generic 502'ye çevirip cause'u yutuyordu:
--
--  (1) claim:  coalesce((res->'actual_scorers')::text[], '{}'::text[])
--      jsonb -> text[] cast'ı her Postgres sürümünde tanımlı DEĞİLDİR
--      (42846). Artık puanlama uçtan uca JSONB ile konuşuyor: calc'ın 6.
--      parametresi text[] değil jsonb. (Eski imza dosyanın başında DROP
--      ediliyor ki iki overload birlikte kalmasın.)
--
--  (2) resolve: jsonb_array_elements(mr.goal_events::jsonb)
--      goal_events jsonb dizi değilse (text/text[]/nesne) veya elemanları
--      nesne değilse 42846/22420 ile TÜM claim patlıyordu. Artık:
--        - tip kontrolü jsonb_typeof ile yapılıyor,
--        - eleman hem nesne (player_name / name / player) hem düz metin
--          olabiliyor,
--        - hiçbir şekil exception fırlatamıyor: kendi iç BLOCK'ında
--          yakalanıp 'uyari' alanına yazılıyor ve boş golcü listesine
--          düşüyor. Bu, puanı EKSİK hesaplayabilir ama ASLA şişirmez ve
--          talep artık hiç kilitlenmez.
--
--  (3) uuid = text karşılaştırmaları: match_id taraflarından biri uuid
--      değilse 42883 (operator does not exist) alınıyordu. Artık her iki
--      taraf da ::text ile karşılaştırılıyor (büyüklük ihmal edilebilir).
--
--  EK GÜVENLİK (yarış/eksik yazma tarafı):
--   * players satırı YOKSA ödül hiç işaretlenmiyor (eskiden tahmin
--     'claimed' olup puansız kalabilirdi): önce sporcu varlığı kontrol,
--     sonra PUAN YAZIMI, satır etkilenmezse RAISE (transaction geri alınır),
--     EN SON tahmin işaretlenir.
--   * actual_home/actual_away NULL gelirse patlamak yerine 'incomplete_result'.
--
--  KURAL DEĞİŞMEDİ (istemcideki mevcut davranışın portu):
--    sonuç tuttu +3 | ev golü tam +1 | deplasman golü tam +1 | golcüyü bildi
--    +çarpan (çarpan yalnız 1/2/3; başka değer => 1)  => üst sınır 8
--  Not: puan yazılırken match_predictions.points_earned'e DOKUNULMUYOR —
--  panel o kolonu ayrı yönetiyor; eskisiyle aynı alanlar yazılıyor
--  (reward_claimed, awarded_points).
-- =====================================================================

begin;

-- Yetki daraltması: eski imzalar kaldırılır, yoksa iki overload birlikte
-- kalır ve ileride hangi çağrının hangi gövdeye gittiği belirsizleşir.
drop function if exists public.calc_prediction_points_rpc(int, int, int, int, text, text[], int);
drop function if exists public.resolve_prediction_result_rpc(uuid);
drop function if exists public.claim_prediction_reward_rpc(uuid, uuid);

-- ---------------------------------------------------------------------
-- 1) SONUCU ÇÖZ (salt okunur). goal_events şekline karşı dayanıklı.
-- ---------------------------------------------------------------------
create or replace function public.resolve_prediction_result_rpc(p_prediction_id uuid)
returns jsonb
language plpgsql stable
set search_path = public, pg_catalog
as $$
declare
  p          record;
  mr         record;
  v_scorers  jsonb := '[]'::jsonb;
  v_uyari    text;
  v_pred     jsonb;
begin
  select * into p from public.match_predictions where id = p_prediction_id;
  if not found then
    return jsonb_build_object('declared', false, 'kod', 'not_found');
  end if;

  v_pred := jsonb_build_object(
    'player_id', p.player_id, 'match_title', p.match_title,
    'home_score', p.home_score, 'away_score', p.away_score,
    'first_scorer_name', p.first_scorer_name,
    'scorer_multiplier', p.scorer_multiplier,
    'reward_claimed', p.reward_claimed, 'awarded_points', p.awarded_points,
    'match_id', p.match_id
  );

  -- Kesinleşmiş resmi sonuç: önce match_id ile, olmazsa başlık eşleşmesiyle.
  -- ::text karşılaştırması bilerek tercih edildi (uuid/text karışımı ihtimali).
  select res.* into mr
    from public.match_results res
    join public.tasks_assignments t on t.id::text = res.match_id::text
   where res.is_finalized = true
     and (
           (p.match_id is not null and res.match_id::text = p.match_id::text)
        or lower(btrim(coalesce(t.title, ''))) = lower(btrim(coalesce(p.match_title, '')))
     )
   order by (p.match_id is not null and res.match_id::text = p.match_id::text) desc,
            res.updated_at desc nulls last
   limit 1;

  if found then
    -- goal_events: beklenen şekil [{"player_name":"...","goals":1}, ...].
    -- Farklı bir şekil (text[], json nesnesi, skaler dizi) TÜM talebi
    -- düşürmesin diye ayrı BLOCK içinde yakalanır.
    begin
      if mr.goal_events is null then
        v_scorers := '[]'::jsonb;
      elsif jsonb_typeof(mr.goal_events::jsonb) <> 'array' then
        v_scorers := '[]'::jsonb;
        v_uyari := format('goal_events jsonb dizi degil (tip: %s); golcu puani hesaplanamadi.',
                          coalesce(jsonb_typeof(mr.goal_events::jsonb), 'null'));
      else
        select coalesce(jsonb_agg(s.name), '[]'::jsonb) into v_scorers
          from (
                select distinct btrim(
                         case jsonb_typeof(e.elem)
                           when 'string' then e.elem #>> '{}'
                           when 'object' then coalesce(
                                 e.elem ->> 'player_name',
                                 e.elem ->> 'name',
                                 e.elem ->> 'player',
                                 '')
                           else ''
                         end) as name
                  from jsonb_array_elements(mr.goal_events::jsonb) as e(elem)
               ) s
         where s.name is not null and s.name <> '';
      end if;
    exception when others then
      v_scorers := '[]'::jsonb;
      v_uyari := format('goal_events okunamadi (sqlstate %s): %s', sqlstate, left(sqlerrm, 200));
    end;

    return jsonb_build_object(
      'declared', true, 'kaynak', 'match_results',
      'actual_home', mr.home_goals, 'actual_away', mr.away_goals,
      'actual_scorers', v_scorers,
      'uyari', v_uyari,
      'prediction', v_pred
    );
  end if;

  -- Yedek: yönetim sonucu doğrudan tahmin satırına işlemiş.
  if p.actual_home_score is not null and p.actual_away_score is not null then
    return jsonb_build_object(
      'declared', true, 'kaynak', 'prediction_row',
      'actual_home', p.actual_home_score, 'actual_away', p.actual_away_score,
      'actual_scorers', coalesce((
        select jsonb_agg(btrim(x.name))
          from unnest(string_to_array(coalesce(p.actual_scorer_name, ''), ',')) as x(name)
         where btrim(coalesce(x.name, '')) <> ''
      ), '[]'::jsonb),
      'uyari', v_uyari,
      'prediction', v_pred
    );
  end if;

  return jsonb_build_object('declared', false, 'kod', 'not_declared', 'prediction', v_pred);
end $$;
revoke all on function public.resolve_prediction_result_rpc(uuid) from public, anon, authenticated;
grant execute on function public.resolve_prediction_result_rpc(uuid) to service_role;

-- ---------------------------------------------------------------------
-- 2) PUAN HESABI (saf). Golcü listesi ARTIK jsonb (jsonb->text[] cast'ı yok).
-- ---------------------------------------------------------------------
create or replace function public.calc_prediction_points_rpc(
  p_pred_home int,
  p_pred_away int,
  p_actual_home int,
  p_actual_away int,
  p_pred_scorer text,
  p_actual_scorers jsonb,
  p_multiplier int
)
returns jsonb
language plpgsql immutable
set search_path = public, pg_catalog
as $$
declare
  v_liste       jsonb := case when jsonb_typeof(coalesce(p_actual_scorers, '[]'::jsonb)) = 'array'
                              then p_actual_scorers else '[]'::jsonb end;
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
    select 1
      from jsonb_array_elements(v_liste) as e(elem)
     where public.tr_lower(btrim(coalesce(
              case jsonb_typeof(e.elem)
                when 'string' then e.elem #>> '{}'
                when 'object' then coalesce(
                      e.elem ->> 'player_name',
                      e.elem ->> 'name',
                      e.elem ->> 'player',
                      '')
                else ''
              end, ''))) = v_pred_sc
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
revoke all on function public.calc_prediction_points_rpc(int,int,int,int,text,jsonb,int)
  from public, anon, authenticated;
grant execute on function public.calc_prediction_points_rpc(int,int,int,int,text,jsonb,int)
  to service_role;

-- ---------------------------------------------------------------------
-- 3) ÖDÜL TALEBİ — sıralama bilerek: önce sporcu var mı, sonra PUAN, en son
--    "talep edildi" işareti. Puan yazılamazsa RAISE ile transaction geri
--    alınır; böylece "claimed ama puansız" durumu oluşmaz.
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
  p            public.match_predictions%rowtype;
  res          jsonb;
  calc         jsonb;
  pts          int;
  v_satir      int;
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

  if not exists (select 1 from public.players where id = p_player_id) then
    return jsonb_build_object('ok', false, 'kod', 'player_missing',
      'error', 'Sporcu kaydı bulunamadı; ödül aktarılamadı.');
  end if;

  res := public.resolve_prediction_result_rpc(p_prediction_id);

  if coalesce((res ->> 'declared')::boolean, false) is not true then
    return jsonb_build_object('ok', false, 'kod', 'not_declared',
      'error', 'Maç sonucu açıklanmadan puan aktarılamaz.', 'sonuc', res);
  end if;

  if (res ->> 'actual_home') is null or (res ->> 'actual_away') is null then
    return jsonb_build_object('ok', false, 'kod', 'incomplete_result',
      'error', 'Maç sonucu eksik kaydedilmiş; skor bölümleri boş.', 'sonuc', res);
  end if;

  calc := public.calc_prediction_points_rpc(
    coalesce(p.home_score, 0), coalesce(p.away_score, 0),
    (res ->> 'actual_home')::int, (res ->> 'actual_away')::int,
    p.first_scorer_name,
    coalesce(res -> 'actual_scorers', '[]'::jsonb),
    coalesce(p.scorer_multiplier, 1)
  );
  pts := coalesce((calc ->> 'points')::int, 0);

  if pts <= 0 then
    -- puansız talepler de işaretlenir: aksi halde buton sonsuza kadar dener
    update public.match_predictions
       set reward_claimed = true, awarded_points = 0
     where id = p_prediction_id;
    return jsonb_build_object('ok', true, 'kod', 'zero_points',
      'awarded_points', 0, 'detail', calc, 'sonuc', res);
  end if;

  update public.players
     set skill_points = coalesce(skill_points, 0) + pts
   where id = p_player_id;
  get diagnostics v_satir = row_count;

  if v_satir = 0 then
    -- geri alınacak (uygulama 502 + P0001 mesajını gösterir)
    raise exception 'Sporcu puanı güncellenemedi; ödül aktarımı geri alındı.'
      using errcode = 'P0001';
  end if;

  update public.match_predictions
     set reward_claimed = true, awarded_points = pts
   where id = p_prediction_id;

  return jsonb_build_object('ok', true, 'kod', 'awarded',
    'awarded_points', pts, 'detail', calc, 'sonuc', res);
end $$;
revoke all on function public.claim_prediction_reward_rpc(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.claim_prediction_reward_rpc(uuid, uuid) to service_role;

commit;

-- ---------------------------------------------------------------------
-- 4) DOĞRULAMA (salt okunur) — çalıştırıp beklenen değerleri karşılaştırın
-- ---------------------------------------------------------------------
-- 3+1+1+3 = 8
-- select public.calc_prediction_points_rpc(2,1, 2,1, 'Ahmet', '["Ahmet","Mehmet"]'::jsonb, 3);
-- 0 puan
-- select public.calc_prediction_points_rpc(0,3, 5,0, 'Ali', '["Veli"]'::jsonb, 3);
-- çarpan 5 => 1 sayılır: 3+1+1+0 = 5 (golcü listesi boş)
-- select public.calc_prediction_points_rpc(1,0, 1,0, null, '[]'::jsonb, 5);
-- Türkçe harf testi: tr_lower('ISMAIL') == 'ısmail' => scorer_hit => 3+1+1+2 = 7
-- select public.calc_prediction_points_rpc(1,0, 1,0, 'ISMAIL', '["ısmail"]'::jsonb, 2);
-- (İ farkı: tr_lower('İSTANBUL') = 'istanbul' ama tr_lower('ISTANBUL') = 'ıstanbul')
-- select public.tr_lower('İSTANBUL'), public.tr_lower('ISTANBUL');
-- gerçek bir tahminle sonuç çözümü (id'yi kendiniz koyun):
-- select public.resolve_prediction_result_rpc('<prediction-uuid>');
