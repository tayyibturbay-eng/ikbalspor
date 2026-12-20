-- ============================================================================
-- 20261220150000 — HESAP KİLİDİ + GİRİŞ DENEMESİ KAYDI (FAZ 2 §2.5.2 / §2.6.1)
-- 20.12 güvenlik sertleştirmesi. PIN brute-force artık iki katmanlı:
--   (a) kalıcı kayan pencere sayacı  → src/lib/rate-limit-upstash.ts (Upstash),
--   (b) hesap bazında kilit           → BU DOSYA (player/coach_credentials).
-- Aynı hesap üst üste 5 hatalı denemeden sonra 15 dk girişe kapanır; başarılı
-- girişte sayaç 0'a döner. Uygulama mantığı /api/auth/pin-login route'undadır.
--
-- Bu dosya HER ZAMAN güvenle çalıştırılabilir (sıra gözetimsiz, idempotent):
--   * kolonlar "add column if not exists" → ikinci koşu no-op;
--   * login_attempts RLS AÇIK + POLİTİKA BİLEREK YOK → tabloları yalnız
--     service role (sunucu /api/auth/pin-login) okur/yazar (bkz. 20261215010000);
--   * kod tarafı kilit kolonunu bulamazsa giriş yine çalışır (fail-open) —
--     deploy ile bu SQL arasındaki sıraya gerek yok.
-- ============================================================================
begin;

-- ——— 1) KİLİT SAYAÇLARI (her iki kimlik tablosuna) —————————————————————————
-- failed_attempts: ardışık hatalı deneme sayısı (başarılı girişte 0'a döner);
-- locked_until    : kilidin bittiği an (null = kilitli değil).
alter table public.player_credentials
  add column if not exists failed_attempts int not null default 0,
  add column if not exists locked_until     timestamptz;

alter table public.coach_credentials
  add column if not exists failed_attempts int not null default 0,
  add column if not exists locked_until     timestamptz;

comment on column public.player_credentials.failed_attempts is
  'Ardışık hatalı PIN denemesi (20.12 FAZ2 §2.5.2). 5.e ulaşınca locked_until '
  'now()+15 dk olur; başarılı girişte 0''a döner.';
comment on column public.player_credentials.locked_until is
  'Kilit bitişi (20.12). now() < locked_until ise hesap girişe kapalı; süre '
  'dolunca sayaçlar sıfırlanır.';
comment on column public.coach_credentials.failed_attempts is
  'Ardışık hatalı şifre denemesi (20.12 FAZ2 §2.5.2). 5.e ulaşınca locked_until '
  'now()+15 dk olur; başarılı girişte 0''a döner.';
comment on column public.coach_credentials.locked_until is
  'Kilit bitişi (20.12). now() < locked_until ise hesap girişe kapalı; süre '
  'dolunca sayaçlar sıfırlanır.';

-- Erişim yine yalnız service role (20261201140000'deki tablo grant'leri yeni
-- kolonları da kapsar; burada SELECT+UPDATE ayrıca vurgulanıyor, zarar yok).
grant select, update on public.player_credentials to service_role;
grant select, update on public.coach_credentials  to service_role;

-- ——— 2) GİRİŞ DENEMESİ KAYDI (§2.6.1) ——————————————————————————————————————
-- Her PIN/şifre denemesi (başarılı + hatalı) buraya düşer → brute-force görünür
-- olur. Yalnız sunucu (service role) yazar; RLS açık + politika yok = istemci
-- ne okuyabilir ne yazabilir.
create table if not exists public.login_attempts (
  ts    timestamptz not null default now(),
  rol   text not null,             -- player | coach
  hedef text not null,             -- girilmeye çalışılan sporcu/antrenör kodu
  ip    text,                      -- istemci IP (yoksa null)
  ok    boolean not null           -- true = başarılı, false = reddedildi
);

create index if not exists idx_login_attempts_hedef on public.login_attempts (hedef, ts);
create index if not exists idx_login_attempts_ok    on public.login_attempts (ok, ts);

alter table public.login_attempts enable row level security;
-- POLİTİKA BİLEREK YOK: erişim yalnız /api/auth/pin-login (service role).
revoke all on public.login_attempts from public, anon, authenticated;
grant select, insert, update, delete on public.login_attempts to service_role;

commit;

-- DOĞRULAMA (koşturduktan sonra):
--   select table_name, column_name, data_type from information_schema.columns
--     where table_schema='public'
--       and table_name in ('player_credentials','coach_credentials')
--       and column_name in ('failed_attempts','locked_until')
--     order by table_name, column_name;         -- 4 satır beklenir
--   select relname, relrowsecurity from pg_class
--     where relname in ('player_credentials','coach_credentials','login_attempts');
--     -- üçü için de relrowsecurity = true
--   select count(*) as politika_sayisi from pg_policy
--     where polrelid = 'public.login_attempts'::regclass;   -- 0 (POLİTİKA YOK)
--   -- şu an kilitli hesaplar:
--   select (select count(*) from public.player_credentials
--             where locked_until is not null and locked_until > now()) as sporcu_kilit,
--          (select count(*) from public.coach_credentials
--             where locked_until is not null and locked_until > now()) as antrenor_kilit;
--   -- son 1 saatlik başarısız denemeler:
--   select rol, hedef, ip, count(*) from public.login_attempts
--     where ok = false and ts > now() - interval '1 hour'
--     group by rol, hedef, ip order by count(*) desc;
