-- =====================================================================
--  FAZ 2B · SIRA 3 — TEK SALT-OKUNUR ŞEMA DÖKÜMÜ
--  Supabase SQL Editor'de TEK SEFER çalıştırılır. Tek sorgu, tek sonuç.
--  INSERT/UPDATE/DELETE/DDL YOKTUR; pg_class.reltuples tahminidir (taramaz).
--
--  Bu dökümle ne yapılacak:
--   · /api/admin/record içindeki TABLO_KOLONLARI izin listesi GERÇEK kolon
--     adlarıyla doldurulacak (uYdurma kolon yazıp 42703 almak yerine),
--   · KANIT_KOLONLAR (yazılamaz kolonlar: id, pin/hash, created_by, user_id,
--     rol, cihaz, onay/izin alanları) doğrulanacak,
--   · upsert kullanılan yerler için onConflict'un dayandığı UNIQUE/PK
--     kısıtları görülecek (2-KISIT),
--   · yazma öncesi TRIGGER envanteri çıkacak (20261201140000'de 2BP01'i
--     tam da bunu atladığım için yedik),
--   · anon/authenticated'un HALA sahip olduğu INSERT/UPDATE/DELETE
--     yetkileri görülecek (SIRA 3 sonu revoke listesi).
--
--  Çıktıyı olduğu gibi yapıştırın; 6 bölüm birden gelir:
--   0-TABLO      : RLS açık mı / kaç satır var (öncelik sırası için)
--   1-KOLON      : kolon, tip, NOT NULL, default
--   2-KISIT      : PRIMARY KEY / UNIQUE (upsert onConflict için)
--   3-TRIGGER    : tetikleyici tanımı (silme/güncelleme etkileşimi)
--   4-POLICY     : RLS politikaları (using/with check)
--   5-YETKI      : anon / authenticated / service_role yetkileri
-- =====================================================================

select bolum, tablo, ad, detay
  from (
    -- 0) Tablo düzeyi durum ------------------------------------------------
    select '0-TABLO'::text as bolum,
           cls.relname     as tablo,
           'durum'         as ad,
           format('rls=%s force=%s tahmini_satir=%s',
                  case when cls.relrowsecurity     then 'acik' else 'kapali' end,
                  case when cls.relforcerowsecurity then 'acik' else 'kapali' end,
                  case when cls.reltuples < 0 then '?' else round(cls.reltuples)::text end) as detay,
           0::int as sira
      from pg_class cls
      join pg_namespace ns on ns.oid = cls.relnamespace
     where ns.nspname = 'public'
       and cls.relkind in ('r', 'p')

    union all

    -- 1) Kolonlar ----------------------------------------------------------
    select '1-KOLON',
           c.table_name,
           c.column_name,
           format('%s%s%s%s',
             case when c.data_type = 'USER-DEFINED' then c.udt_name else c.data_type end,
             coalesce(
               case when c.character_maximum_length is not null
                      then '(' || c.character_maximum_length::text || ')'
                    when c.data_type = 'numeric' and c.numeric_precision is not null
                      then '(' || c.numeric_precision::text || ',' || coalesce(c.numeric_scale, 0)::text || ')'
                    else '' end, ''),
             case when c.is_nullable = 'NO' then ' NOT NULL' else '' end,
             coalesce(' default ' || c.column_default, '')),
           c.ordinal_position::int
      from information_schema.columns c
     where c.table_schema = 'public'

    union all

    -- 2) PK / UNIQUE (upsert onConflict buraya dayanır) --------------------
    select '2-KISIT',
           tc.table_name,
           tc.constraint_name,
           string_agg(kcu.column_name, ', ' order by kcu.ordinal_position),
           0
      from information_schema.table_constraints tc
      join information_schema.key_column_usage kcu
        on  kcu.constraint_name = tc.constraint_name
        and kcu.table_schema    = tc.table_schema
        and kcu.table_name      = tc.table_name
     where tc.table_schema = 'public'
       and tc.constraint_type in ('PRIMARY KEY', 'UNIQUE')
     group by tc.table_name, tc.constraint_name

    union all

    -- 3) Tetikleyiciler (SQL öncesi zorunlu envanter) ----------------------
    select '3-TRIGGER',
           cls.relname,
           trg.tgname,
           left(replace(pg_get_triggerdef(trg.oid), chr(10), ' '), 400),
           0
      from pg_trigger trg
      join pg_class cls on cls.oid = trg.tgrelid
      join pg_namespace ns on ns.oid = cls.relnamespace
     where ns.nspname = 'public'
       and not trg.tgisinternal

    union all

    -- 4) RLS politikaları --------------------------------------------------
    select '4-POLICY',
           cls.relname,
           pol.polname,
           left(format('cmd=%s using=%s with_check=%s',
                       pol.polcmd,
                       coalesce(pg_get_expr(pol.polqual, pol.polrelid), '-'),
                       coalesce(pg_get_expr(pol.polwithcheck, pol.polrelid), '-')), 500),
           0
      from pg_policy pol
      join pg_class cls on cls.oid = pol.polrelid
      join pg_namespace ns on ns.oid = cls.relnamespace
     where ns.nspname = 'public'

    union all

    -- 5) Yetkiler: hangi rol hangi yazmayı hâlâ yapabiliyor ----------------
    select '5-YETKI',
           g.table_name,
           g.grantee,
           g.privilege_type,
           0
      from information_schema.role_table_grants g
     where g.table_schema = 'public'
       and g.grantee in ('anon', 'authenticated', 'service_role')
       and g.privilege_type in ('SELECT', 'INSERT', 'UPDATE', 'DELETE', 'REFERENCES', 'TRIGGER')
  ) d
 order by tablo, bolum, ad, sira;

-- =====================================================================
--  EK (koşmak ZORUNLU değil): panelden yazılan tabloların örneğini görmek
--  için — kolon adlarını elle kontrol etmek isteyen olursa:
--   -- select * from public.equipment_logs   order by 1 desc limit 3;
--   -- select * from public.club_messages    order by 1 desc limit 3;
--   -- select * from public.dues             order by 1 desc limit 3;
--  Bunlar da salt okunurdur; yine de tablo adlarını 0-TABLO bölümünden
--  teyit edip yazın (adları tahmin etmeyin — 1-KOLON bölümü tek kaynak).
-- =====================================================================
