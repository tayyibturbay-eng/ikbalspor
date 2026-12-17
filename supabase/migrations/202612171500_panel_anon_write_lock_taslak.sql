-- =====================================================================
--  TASLAK — PANEL ANON YAZMA KİLİDİ (FAZ 2B revokelerinin resmî hâli)
--  Dosya: 202612171500_panel_anon_write_lock_taslak.sql
--  Duruş : ⛔ TASLAK. 2026-12-17 denetiminden üretildi. ÇALIŞTIRILMADI.
--          Bu dosya, karşısındaki ekranlar /api/admin/record,
--          /api/player/record ve /api/feedback uçlarına TAMAMEN
--          taşınmadan canlıda ÇALIŞTIRILMAYACAKTIR.
--          Denetim raporu: supabase/TASLAK-panel-anon-yazma-2026-12-17.md
--          Kaynak blok   : 20261201180000_guvenlik_faz2.sql:209-225 (FAZ 2B)
--
--  ============================================================
--  ÇALIŞTIRMA ÖN KOŞULLARI (hepsi ✅ olmadan çalıştırma yok)
--  ============================================================
--  [ ] 1. Web panelinde 72 yazma noktasının tamamı API'ye taşındı
--         (dosya:dosya listesi TASLAK md §2.1). Kapanış kanıtı her iki
--         depoda da sıfır sonuç:
--         grep -rnE '\.(insert|update|delete|upsert)\(' src/components src/app/\(panel\) src/app/\(genel\) | grep -v 'Map\|Set'
--  [ ] 2. Mobilde kalan 4 nokta kapandı: clubDataService.ts:301,306,321
--         (StaffQrScreen → /api/admin/record) ve :515 match_results
--         yedek dalı kaldırıldı (claim RPC canlıda doğrulanmıştı).
--  [ ] 3. /api/feedback yazıldı; iletisim + hesap-silme sayfaları oraya
--         bağlandı (anon club_messages insert'in son kullanıcı yolu).
--  [ ] 4. /api/admin/record boşlukları kapatıldı: toplu silme (ids[]),
--         prayer_sessions "kapat-aktif", match_results upsert(onConflict
--         match_id), players.welcome_bonus_claimed / club_messages.mesaj_tipi
--         kolon kararları (TASLAK md §4).
--  [ ] 5. SUPABASE_SERVICE_ROLE_KEY Vercel Production'da TANIMLI ve
--         server.ts'nin sessiz anon fallback'i ya doğrulandı ya kaldırıldı.
--         (Anahtar yoksa bu revokeler API'yi de kırar — FAZ2 §2.0/5.)
--  [ ] 6. Push token revokeleri BU DOSYADA DEĞİL — ayrı takvimde, yeni
--         AAB Play'de yayıldıktan sonra (FAZ2.md §2.7 ön koşul 1-3).
--         Aşağıda YORUM bloğu olarak duruyor.
--
--  Etki: 16 tabloda anon/authenticated INSERT/UPDATE/DELETE kapanır.
--  SELECT'e dokunulmaz (panel ve kamuya açık sayfalar anon okumaya devam
--  eder; SIRA 4 ayrı iştir). Storage politikaları bu dosyanın kapsamı
--  dışında — /api/admin/media taşımasıyla ayrı ele alınır.
-- =====================================================================

begin;

-- ---------------------------------------------------------------------
-- 0) ÖN ENVANTER: yazma yetkisi veren mevcut politikaları bas.
--    Revoke yetkiyi kapıdan keser; politika kalsa bile yazma çalışmaz.
--    Bu blok yalnız NOTIFY verir — hiçbir şeyi kendisi düşürmez.
-- ---------------------------------------------------------------------
do $$
declare r record; n integer := 0;
begin
  for r in
    select cls.relname as tablo, pol.polname, pol.polcmd::text,
           pg_get_expr(pol.polqual, pol.polrelid) as using_expr
      from pg_policy pol
      join pg_class cls on cls.oid = pol.polrelid
      join pg_namespace ns on ns.oid = cls.relnamespace
     where ns.nspname = 'public'
       and pol.polcmd in ('a' /*insert*/, 'w' /*update*/, 'd' /*delete*/)
       and exists (
         select 1 from unnest(pol.polroles) pr
          where pr in (to_regrole('anon'), to_regrole('authenticated'),
                       to_regrole('public'), 0 /* PUBLIC */)
       )
     order by cls.relname, pol.polname
  loop
    n := n + 1;
    raise notice 'YAZMA POLİTİKASI (anon/auth): % [%] cmd=% using=%',
      r.tablo, r.polname, r.polcmd, left(coalesce(r.using_expr,'-'),80);
  end loop;
  raise notice 'TOPLAM istemci-yazma politikası: % (revoke bunları devre dışı bırakır; ', n;
  raise notice '  dashboard''da politikayla açılmış özel bir akış varsa şimdi inceleyin)';
end $$;

-- ---------------------------------------------------------------------
-- 1) service_role yazma yetkisi güvencesi (idempotent, FAZ2 §1 ile aynı).
--    Revoke'lar bu blok olmadan API'yi kırabilir.
-- ---------------------------------------------------------------------
do $$
declare r record;
begin
  for r in
    select c.oid::regclass as tbl
      from pg_class c join pg_namespace ns on ns.oid = c.relnamespace
     where ns.nspname = 'public' and c.relkind in ('r','p')
     order by 1
  loop
    execute format('grant select, insert, update, delete on %s to service_role', r.tbl);
  end loop;
  raise notice 'service_role yazma yetkisi tüm public tablolarında garanti edildi';
end $$;

-- ---------------------------------------------------------------------
-- 2) ASIL KİLİT — 16 tablo. Sıra, TASLAK md §3 öncelikleriyle aynı.
--    PUBLIC'tan da geri alıyoruz: Supabase kurulumlarında yetki bazen
--    PUBLIC üzerinden gelir; yalnız anon/authenticated revoke'u o yolu
--    açık bırakabilirdi.
-- ---------------------------------------------------------------------

-- P1 — sporcu kimliği/puanı (panel: PlayersTab, MatchResultsTab)
revoke insert, update, delete on public.players             from public, anon, authenticated;
-- P1 — duyuru/push zinciri (panel: MediaTab, NotificationsTab, TasksTab,
--      TrainingsTab; kamuya açık: iletisim, hesap-silme → /api/feedback)
revoke insert, update, delete on public.club_messages       from public, anon, authenticated;
-- P1 — maç/görev duyurusu (TasksTab)
revoke insert, update, delete on public.tasks_assignments   from public, anon, authenticated;
-- P1 — mali veri (DuesTab)
revoke insert, update, delete on public.dues                from public, anon, authenticated;
-- P1 — yoklama oturumları (web QrAttendanceTab/AttendanceReport + mobil
--      StaffQrScreen; mobil kapanmadan bunu ÇALIŞTIRMA)
revoke insert, update, delete on public.prayer_sessions     from public, anon, authenticated;
revoke insert, update, delete on public.prayer_attendance   from public, anon, authenticated;

-- P2 — skor ve puanlama (MatchResultsTab; tahmin insert'i zaten RPC'de)
revoke insert, update, delete on public.match_results       from public, anon, authenticated;
revoke insert, update, delete on public.match_predictions   from public, anon, authenticated;
-- P2 — antrenör kayıtları (CoachesTab)
revoke insert, update, delete on public.coaches             from public, anon, authenticated;
-- P2 — envanter üçlüsü + kulüp ayarı (InventoryManager)
revoke insert, update, delete on public.equipment_logs      from public, anon, authenticated;
revoke insert, update, delete on public.equipment_stock     from public, anon, authenticated;
revoke insert, update, delete on public.jersey_sets         from public, anon, authenticated;
revoke insert, update, delete on public.club_settings       from public, anon, authenticated;
-- P2 — antrenmanlar (TrainingsTab)
revoke insert, update, delete on public.trainings           from public, anon, authenticated;
-- P2 — sponsorlar (SponsorsTab)
revoke insert, update, delete on public.sponsors            from public, anon, authenticated;
-- P2 — işlem günlükleri (admin/page.tsx logAllActivity + ActivityLogsTab)
revoke insert, update, delete on public.activity_logs       from public, anon, authenticated;

-- ZATEN KAPALI olanlar (bu dosya yalnız teyit eder; hata vermez):
--   membership_requests INSERT  → 20261201180000 §3
--   player/coach_credentials    → 20261201140000 + 20261201180000 §2

commit;

-- =====================================================================
--  YORUMDA BEKLEYEN — AYRI TAKVİM (BU DOSYAYLA BİRLİKTE KOŞTURULMAZ)
--  Push token INSERT/UPDATE/DELETE: FAZ2A yalnız SELECT'i kapattı.
--  Mobil push.ts artık /api/push/register kullanıyor ANCAK Play'deki eski
--  AAB kurulumları hâlâ doğrudan yazıyor. Ön koşullar (FAZ2.md §2.7):
--    a) yeni AAB Play'de yayında ve aktif kullanıcıların çoğu güncel;
--    b) sunucu günlüğünde birkaç gündür temiz push/register kaydı;
--    c) token tablosu satır sayısı güncel (club-push.ts temizliği çalışıyor).
--
--  revoke insert, update, delete on public.player_push_tokens from public, anon, authenticated;
--  revoke insert, update, delete on public.admin_push_tokens  from public, anon, authenticated;
-- =====================================================================

-- =====================================================================
--  DOĞRULAMA (çalıştırdıktan sonra, publishable/anon anahtarla)
--  Beklenen: 401/403 ve PostgreSQL 42501. OKUMALAR 200 kalmalı.
-- =====================================================================
-- for T in players club_messages tasks_assignments dues prayer_sessions \
--     prayer_attendance match_results match_predictions coaches \
--     equipment_logs equipment_stock jersey_sets club_settings trainings \
--     sponsors activity_logs; do
--   curl -s -o /dev/null -w "$T YAZMA: %{http_code}\n" \
--     -X POST "$SUPABASE_URL/rest/v1/$T" \
--     -H "apikey: $ANON" -H "Authorization: Bearer $ANON" \
--     -H "Content-Type: application/json" -d '{}'
--   curl -s -o /dev/null -w "$T OKUMA: %{http_code}\n" \
--     "$SUPABASE_URL/rest/v1/$T?select=id&limit=1" \
--     -H "apikey: $ANON" -H "Authorization: Bearer $ANON"
-- done
-- Panel smoke: aidat yaz, duyuru at, yoklama aç/kapat, malzeme teslim et,
--   kadro düzenle, maç sonucu gir, mesaj sil → hepsi /api üzerinden 200.
--
--  GERİ ALMA (tek tablo, acil durum — sorunu kapatınca tekrar kapatın):
--    grant insert, update, delete on public.<tablo> to anon, authenticated;
-- =====================================================================
