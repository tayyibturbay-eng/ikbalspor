-- ============================================================================
-- 20261219180000 — YÖNETİCİ ROLÜ (O1) + PIN KALELERİ (Y1)
-- 19.12 güvenlik denetimi kapanışı. ÜRÜN KARARI (19.12 akşam, yönetici
-- onayıyla): "her personel = yönetici" devri biter; koçlar yönetim
-- işlevlerinden koparılabilir hale gelir.
--
-- UYGULAMA: bu dosya HER ZAMAN güvenle çalıştırılabilir (sıra gözetimsiz):
--   * is_admin default TRUE → SQL koşar ama HİÇBİR mevcut kullanıcıyı
--     kilitlemez (bugünkü davranışın birebir aynısı);
--   * kod tarafı (yoneticiMi) kolonu bulamazsa eski davranışla açar —
--     deploy ile bu SQL arasındaki sıraya gerek yok;
--   * YETKİ DAĞITIMINI SEN YAP: panel → Antrenörler → "Yönetici" anahtarı.
--     Kapatılan koç; maç sıfırla/yenile/geri yükle, toplu silme (corumfit
--     sıfırla), bonus GERİ ALMA, sporcu PINİ DEĞİŞTİRME (mevcut sporcu) ve
--     antrenör şifre değiştirme işlemlerinde 403 görür. Cihaz kilidi,
--     yoklama/skor girişleri, bonus VERME ve sporcu ekleme + ilk PIN HAKLARI
--     DOKUNULMADI (17.12 ürün kararı).
-- ============================================================================
begin;

-- ——— 1) Dikey rol kolonu (O1) —————————————————————————————————————————————
alter table public.coaches
  add column if not exists is_admin boolean not null default true;

comment on column public.coaches.is_admin is
  'Yönetici rol kapısı (19.12 O1): false olan koç yönetim uçlarını kullanamaz '
  '(sifirla/mac-yenile/mac-geri-yukle/bonus-geri-al/PIN-değiştirme). '
  'Panel → Antrenörler → Yönetici anahtarından yönetilir. Default true = '
  'geçiş öncesi davranışın korunması.';

-- ——— 2) Y1: istemci RPC'leri → service-only RPC + revoke'ları ——————————————
-- ESKİ DELİK: admin_reset_player_pin_rpc / admin_reset_coach_pin_rpc'nin tek
-- kapısı "auth.uid() is null → yasak"tı; Supabase Auth'a KAYIT OLAN HERKES
-- (Allow new users açıksa herhangi biri) HER sporcunun/antrenörün PIN'ini
-- sıfırlayabilirdi. Panel artık /api/admin/player-pin ve /api/admin/coach-pin
-- uçlarını kullanıyor (personel çerezi/bearer + dikey rol + hız sınırı +
-- denetim kaydı); bu RPC'lere ihtiyacı kalmadı.
create or replace function public.set_coach_pin_rpc(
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
  -- service-role'e ayrılmış uç: istemciden çağrılamaz (aşağıdaki revoke'lar).
  -- Kapı mantığı /api/admin/coach-pin route'undadır (yoneticiMi + hız sınırı).
  if yeni is null or char_length(yeni) < 4 or char_length(yeni) > 32 then
    return jsonb_build_object('ok', false, 'kod', 'bad_pin',
      'error', 'Antrenör şifresi 4-32 karakter olmalıdır.');
  end if;
  if not exists (select 1 from public.coaches where id = p_coach_id) then
    return jsonb_build_object('ok', false, 'kod', 'not_found',
      'error', 'Antrenör bulunamadı.');
  end if;

  insert into public.coach_credentials (coach_id, pin_hash, pin)
  values (p_coach_id, crypt(yeni, gen_salt('bf')), yeni)
  on conflict (coach_id) do update
    set pin_hash = crypt(yeni, gen_salt('bf')), pin = yeni, updated_at = now();

  return jsonb_build_object('ok', true, 'kod', 'reset');
end $$;

-- Yalnız kasa (service-role): istemci rolleri EXECUTE edemez.
revoke execute on function public.set_coach_pin_rpc(uuid, text)
  from public, anon, authenticated;
grant  execute on function public.set_coach_pin_rpc(uuid, text)
  to service_role;

-- Delinen RPC'lerin fişi: anon/authenticated/public EXECUTE geri alınır.
-- (service_role çağırabilir kalsın — ileride sunucu tarafı akış gerekirse;
-- istemci anahtarlarıyla artık hiçbir şey ifade etmez.)
revoke execute on function public.admin_reset_player_pin_rpc(uuid, text)
  from public, anon, authenticated;
revoke execute on function public.admin_reset_coach_pin_rpc(uuid, text)
  from public, anon, authenticated;

-- ——— 3) Denetim izi: rol değişikleri ActivityLogs'ta görünür (kolon yok;
-- route/UI denetim kaydı yazıyor) — bu dosya yalnız mekanizmayı kurar. ——————

commit;

-- DOĞRULAMA (koşturduktan sonra):
--   select coach_code, is_admin from public.coaches order by coach_code;
--     → hepsi true (sen kapatınca false görünecek)
--   select proname, proacl from pg_proc
--     where proname in ('set_coach_pin_rpc','admin_reset_player_pin_rpc',
--                       'admin_reset_coach_pin_rpc');
--     → set_coach_pin_rpc: yalnız service_role; admin_reset_*: anon/authenticated YOK
