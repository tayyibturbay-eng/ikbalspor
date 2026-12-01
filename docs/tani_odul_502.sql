-- =====================================================================
--  TANİ BETİĞİ — "Ödül aktarılamadı" (POST /api/player/record 502)
--  Supabase SQL Editor'de ÇALIŞTIRIN.
--
--  Bu betiğin TAMAMI salt okunurdur: hiçbir INSERT/UPDATE/DELETE yapmaz,
--  claim_prediction_reward_rpc'yi ÇAĞIRMAZ (o fonksiyon yazar).
--  Amaç, 502'nin gerçek SQLSTATE+mesajını yakalamak. Sonuçları birebir
--  yapıştırın; özellikle "CAST TESTİ" ve "resolve HATA" satırları.
--
--  Sıra önemli: önce BU betiği çalıştırın, sonra düzeltme migration'ını
--  (20261201200000). Aksi halde hata kaybolur, sebebi öğrenemeyiz.
-- =====================================================================

-- 0) Bağlantı kimliği ve sürüm -------------------------------------------------
select current_user as rol, current_setting('server_version') as pg_surumu;

-- 1) İlgili kolon tipleri -----------------------------------------------------
--  kuşku #1: match_results.goal_events jsonb değil (text/text[] ise ::jsonb patlar)
--  kuşku #2: match_id taraflarından biri uuid değilse uuid = text hatası (42883)
select table_name, column_name, data_type, udt_name, is_nullable
  from information_schema.columns
 where table_schema = 'public'
   and (
        (table_name = 'match_results'
         and column_name in ('match_id','home_goals','away_goals','goal_events','is_finalized','updated_at'))
     or (table_name = 'match_predictions'
         and column_name in ('player_id','match_id','match_title','home_score','away_score',
                             'first_scorer_name','scorer_multiplier','reward_claimed',
                             'awarded_points','points_earned','actual_home_score',
                             'actual_away_score','actual_scorer_name'))
     or (table_name = 'tasks_assignments' and column_name in ('id','title'))
     or (table_name = 'players' and column_name = 'skill_points')
   )
 order by table_name, column_name;

-- 2) Fonksiyon imzaları, sahipleri, SECURITY DEFINER durumları ----------------
select p.proname,
       pg_get_function_identity_arguments(p.oid) as imza,
       case when p.prosecdef then 'evet' else 'hayir' end as security_definer,
       r.rolname as sahip,
       l.lanname as dil
  from pg_proc p
  join pg_roles r on r.oid = p.proowner
  join pg_namespace n on n.oid = p.pronamespace
  join pg_language l on l.oid = p.prolang
 where n.nspname = 'public'
   and p.proname in ('tr_lower','calc_prediction_points_rpc',
                     'resolve_prediction_result_rpc','claim_prediction_reward_rpc')
 order by p.proname, imza;

-- 3) Kuşku #3: bu Postgres'te jsonb -> text[] cast'ı var mı? ------------------
--  claim_prediction_reward_rpc(20261201190000) tam olarak şunu yapıyor:
--     coalesce((res->'actual_scorers')::text[], '{}'::text[])
--  Desteklenmiyorsa HER talep 42846 ile patlar ve uç 502 döner.
do $$
declare v text[];
begin
  begin
    select '["a","b"]'::jsonb::text[] into v;
    raise notice 'CAST TESTI: jsonb -> text[] CALISIYOR -> %', v::text;
  exception when others then
    raise notice 'CAST TESTI: jsonb -> text[] CALISMIYOR | sqlstate=% | mesaj=%',
      sqlstate, sqlerrm;
  end;
end $$;

-- 4) Son 5 tahmin için SONUÇ ÇÖZÜMÜ (salt okunur, hata yakalamalı) ------------
--  Buradaki "resolve HATA" satırı 502'nin gerçek sebebidir.
do $$
declare r record; v jsonb;
begin
  for r in
      select id, match_title, home_score, away_score, scorer_multiplier,
             reward_claimed, awarded_points, actual_home_score, actual_away_score, match_id
        from public.match_predictions
       order by created_at desc
       limit 5
  loop
    raise notice 'TAHMIN % | % | tahmin %:% | carpan=% claim=% awarded=% actual=%:% match_id=%',
      r.id, r.match_title, r.home_score, r.away_score, r.scorer_multiplier,
      r.reward_claimed, r.awarded_points, r.actual_home_score, r.actual_away_score, r.match_id;
    begin
      v := public.resolve_prediction_result_rpc(r.id);
      raise notice '   resolve OK -> %', left(v::text, 900);
    exception when others then
      raise notice '   resolve HATA | sqlstate=% | mesaj=%', sqlstate, sqlerrm;
    end;
  end loop;
end $$;

-- 5) calc fonksiyonunun iki olası imzası da denenir ---------------------------
--  (Biri "function does not exist" verir; bu BEKLENİR ve normaldir. Önemli
--   olan, mevcut imzanın hesap sırasında hata verip vermediği.)
do $$
declare v jsonb;
begin
  begin
    execute 'select public.calc_prediction_points_rpc(2,1,2,1,$q$Ahmet$q$, array[$q$Ahmet$q$,$q$Mehmet$q$]::text[], 3)' into v;
    raise notice 'calc(text[]) -> %', v::text;
  exception when others then
    raise notice 'calc(text[]) HATA | sqlstate=% | mesaj=%', sqlstate, sqlerrm;
  end;
  begin
    execute 'select public.calc_prediction_points_rpc(2,1,2,1,$q$Ahmet$q$, $q$["Ahmet","Mehmet"]$q$::jsonb, 3)' into v;
    raise notice 'calc(jsonb) -> %', v::text;
  exception when others then
    raise notice 'calc(jsonb) HATA | sqlstate=% | mesaj=%', sqlstate, sqlerrm;
  end;
end $$;

-- 6) goal_events ham görüntüsü (beklenen: [{"player_name": "...", "goals": 1}, ...])
select res.match_id, res.is_finalized, res.home_goals, res.away_goals,
       left(res.goal_events::text, 300) as goal_events_ornek
  from public.match_results res
 where res.is_finalized = true
 order by res.updated_at desc nulls last
 limit 3;

-- 7) Başlık eşleşmesi gerçekten var mı? (match_results -> tasks_assignments)
select t.id as task_id, t.title, res.home_goals, res.away_goals, res.updated_at
  from public.match_results res
  join public.tasks_assignments t on t.id::text = res.match_id::text
 where res.is_finalized = true
 order by res.updated_at desc nulls last
 limit 5;
