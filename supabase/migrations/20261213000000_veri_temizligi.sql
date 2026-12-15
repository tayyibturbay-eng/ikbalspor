-- ============================================================
-- 20261213000000_veri_temizligi.sql — CSV denetiminden çıkan veri düzeltmeleri
-- (güvenlik_faz1'den SONRA çalıştırın; tümü idempotenttir, iki kez zarar vermez)
-- ============================================================

-- 0) Hoş geldin hediyesi kolonu (yoksa açılır — claim akışının ön koşulu)
alter table public.players add column if not exists welcome_bonus_claimed boolean not null default false;
comment on column public.players.welcome_bonus_claimed is '🎁 20 puanlık hoş geldin hediyesi kartına aktarıldı mı';

-- 1) hash_pin_rpc — sunucu kodunun (decide) bcrypt üretmesi için tek satırlık RPC.
--    Yalnız service_role kullanır; anon/authenticated'e verilmez.
create or replace function public.hash_pin_rpc(p_text text)
returns text
language sql
security definer
set search_path = public, extensions, pg_catalog
as $$
  select case
    when p_text is null or char_length(trim(p_text)) = 0 then null
    else extensions.crypt(p_text, extensions.gen_salt('bf'))
  end;
$$;

revoke all on function public.hash_pin_rpc(text) from public, anon, authenticated;
grant execute on function public.hash_pin_rpc(text) to service_role;

-- 2) PIN hash backfill'i güvenlik_faz1 §1.5'te (şemayı keşfederek) yapılıyor;
--    bu dosya yalnızca hash sütununa yanlışlıkla yazılmış DÜZ metinleri temizler.
--    Sütun adları ortamdan ortama değişebildiği için INFORMATION_SCHEMA ile keşfedilir.
do $$
declare v_hash text;
begin
  select column_name into v_hash
    from information_schema.columns
   where table_schema='public' and table_name='player_credentials'
     and column_name in ('pin_hash','hash','pinhash') limit 1;
  if v_hash is not null then
    execute format($q$
      update public.player_credentials
         set %I = null
       where coalesce(%I::text, '') <> ''
         and %I::text not like '$2%%'
    $q$, v_hash, v_hash, v_hash);
  end if;

  select column_name into v_hash
    from information_schema.columns
   where table_schema='public' and table_name='coach_credentials'
     and column_name in ('pin_hash','hash','pinhash') limit 1;
  if v_hash is not null then
    execute format($q$
      update public.coach_credentials
         set %I = null
       where coalesce(%I::text, '') <> ''
         and %I::text not like '$2%%'
    $q$, v_hash, v_hash, v_hash);
  end if;
exception when others then
  raise notice 'FAZ-temizlik: credential hash düzeltmesi atlandı: %', sqlerrm;
end $$;

-- 3) Cihazda kalan file:// fotoğraf yolları → temizle (kırık avatar olurdu)
update public.players set photo_url = null where photo_url ilike 'file:%';

-- Panelde önden 20 puan yüklenmiş sporcular: hoş geldin hediyesi de verilmiş sayılır
update public.players
   set welcome_bonus_claimed = true
 where welcome_bonus_claimed = false
   and coalesce(skill_points, 0) >= 20
   and created_at is not null
   and skill_points = 20; -- YALNIZ tam 20'si olanlar (kazanarak üstüne çıkmışlar hariç)

-- 4) aidat ay etiketini tek biçime çek: "2026-12" → "Aralık 2026"
update public.dues
   set month_label =
       case extract(month from ((month_label || '-01')::date))
         when 1  then 'Ocak'    when 2  then 'Şubat' when 3  then 'Mart'
         when 4  then 'Nisan'   when 5  then 'Mayıs' when 6  then 'Haziran'
         when 7  then 'Temmuz'  when 8  then 'Ağustos' when 9 then 'Eylül'
         when 10 then 'Ekim'    when 11 then 'Kasım' when 12 then 'Aralık'
       end || ' ' || floor(extract(year from ((month_label || '-01')::date)))::text
 where month_label ~ '^[0-9]{4}-[0-9]{2}$';

-- 5) Corumfit görev satırlarındaki "U14 LİGİ" etiketini oyuncu grubuyla eşitlenmiş U15'e çek.
--    (Farklı bir yaş planlaması yapıldıysa bu satırı çalıştırmayın.)
update public.tasks_assignments
   set age_group = 'U15'
 where trim(upper(age_group)) in ('U14 LİGİ', 'U14 LIGI', 'U14');

-- 6) görev tamamlanma takibi için isteğe bağlı kolon (kod zaten null-güvenli)
alter table public.tasks_assignments add column if not exists status text default 'beklemede';
comment on column public.tasks_assignments.status is 'beklemede | tamamlandi (opsiyonel; eski satırlar null)';

-- 7) DÜZ METİN PIN SÜTUNLARININ DÜŞÜRÜLMESİ — BİLİNÇLİ OLARAK YORUMDA.
--    Login RPC'si eski PIN'leri doğrulayıp hash'i kendisi yeniliyor; herkes
--    (tüm sporcu/antrenör) en az bir kez giriş yaptıktan sonra aşağıdaki iki
--    satırın yorumunu kaldırıp çalıştırın:
-- alter table public.player_credentials drop column if exists pin;
-- alter table public.coach_credentials  drop column if exists pin;
