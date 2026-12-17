# TASLAK — Panel anon yazma denetimi ve service-role API göç planı

**Tarih:** 2026-12-17 · **Kapsam:** `C:\project\ikbalspor-web-2` (web) + referans `C:\project\ikbalspor-mobil-2` (mobil)
**Yöntem:** `grep '\.(insert|upsert|update|delete)\('` taraması (client bileşenleri + app sayfaları), `@/lib/supabase/client` (anon) import doğrulaması, migration'ların (20261201120000 → 20261217020000) RLS/grant incelemesi, `docs/FAZ2.md` §2.7 durum tablosu ile mutabakat.
**Durum:** DENETİM + TASLAK. Hiçbir kaynak dosya düzenlenmedi, hiçbir SQL çalıştırılmadı, DB'ye yazılmadı.

---

## 1. Denetim sonucu (tek cümle)

**Web panelinde 72, mobilde 4 doğrudan anon-anhtar yazma noktası var (toplam 76); 16 tablo etkileniyor.**
FAZ 2'nin hedef API'leri (`/api/admin/record`, `/api/player/record`, `/api/push/register`, `/api/admin/media`) kodda HAZIR; sporcu tarafı (SIRA 1) API'ye taşınmış, mobil personel ekranlarının çoğu taşınmış — ancak **web panelinin hiçbiri taşınmamış** ve hiçbir tablonun yazma yetkisi `anon`dan geri alınmamış.

### Bugüne kadar kapanmış olanlar (migration'lardan doğrulandı)

| Kapanan | Kaynak |
|---|---|
| `player_credentials` / `coach_credentials` → yalnız service_role | `20261201140000` + `20261201180000` §2 |
| `membership_requests` INSERT anon'da kapalı (kayıt `/api/membership-request`) | `20261201180000` §3 |
| `player_push_tokens` / `admin_push_tokens` SELECT kapalı | `20261201180000` §4 |
| Puanlama RPC'leri (`claim_prediction_reward_rpc`, `resolve_prediction_result_rpc`, `refleks_odul_topla_rpc`, `yonetici_bonus_*`) yalnız service_role; sporcu yazmaları `/api/player/record`da | `20261201190000`, `20261201200000`, `20261216180000`, `20261217020000` + `docs/FAZ2.md` §2.7 SIRA 1 ✅ |
| `game_scores`, `document_requests`, `player_documents`, `refleks_weekly_rewards`, `yonetici_point_grants` → RLS açık, istemci yazma politikası yok | `20261215010000`, `20261215040000`, `20261216180000`, `20261217020000` |

Yazma yetkisi hâlâ `anon`da olan 16 tablonun tamamı, FAZ 2B'de YORUM olarak bekleyen listeyle birebir aynı (bkz. `20261201180000_guvenlik_faz2.sql:209-225`).

---

## 2. Yazma noktası envanteri — 2026-12-17 güncel

### 2.1 Web paneli (72 nokta, hepsi `@/lib/supabase/client` = anon)

Yol kısaltması: `…/` = `C:\project\ikbalspor-web-2\src\`

| Dosya:satır | Tablo | İşlem | Hedef uç |
|---|---|---|---|
| `components/admin/PlayersTab.tsx:151` | players | update (age_group, toplu) | `/api/admin/record` |
| `components/admin/PlayersTab.tsx:310` | players | update (skill_points) | `/api/admin/record` |
| `components/admin/PlayersTab.tsx:338` | players | update (position) | `/api/admin/record` |
| `components/admin/PlayersTab.tsx:376` | players | update (secondary_age_group) | `/api/admin/record` |
| `components/admin/PlayersTab.tsx:409` | players | update (representative_group) | `/api/admin/record` |
| `components/admin/PlayersTab.tsx:515` | players | insert (yeni sporcu + hoş geldin) | `/api/admin/record` ⁽¹⁾ |
| `components/admin/PlayersTab.tsx:523` | players | insert (fallback, welcome_bonus'suz) | `/api/admin/record` ⁽¹⁾ |
| `components/admin/PlayersTab.tsx:642` | players | update (geniş form payload) | `/api/admin/record` |
| `components/admin/PlayersTab.tsx:725` | players | delete | `/api/admin/record` |
| `components/admin/MatchResultsTab.tsx:299` | match_results | **upsert (onConflict match_id)** | `/api/admin/record` ⁽²⁾ |
| `components/admin/MatchResultsTab.tsx:352` | players | update (goals_scored) | `/api/admin/record` |
| `components/admin/MatchResultsTab.tsx:427` | match_predictions | update (puan toplu) | `/api/admin/record` ⁽³⁾ |
| `components/admin/MatchResultsTab.tsx:468` | players | update (points/puan) | `/api/admin/record` |
| `components/sporcu/PlayerCardSection.tsx:461` | players | update (kart: pace…physical, card_title, card_motto) | `/api/player/record` **"kart"** (uç hazır) |
| `components/sporcu/PlayerProfileTab.tsx:61` | players | update (photo_url) | `/api/player/record` **"profil"** (uç hazır) |
| `components/sporcu/PlayerProfileTab.tsx:92` | Storage `jersey-photos` | upload | ⁽⁸⁾ |
| `components/admin/CoachesTab.tsx:72` | coaches | update (form) | `/api/admin/record` |
| `components/admin/CoachesTab.tsx:128` | coaches | update (is_active) | `/api/admin/record` |
| `components/admin/CoachesTab.tsx:174` | coaches | update (assigned_groups) | `/api/admin/record` |
| `components/admin/CoachesTab.tsx:207` | coaches | insert (PIN'li — PIN KANIT'ta, RPC gerekir) | `/api/admin/record` + `admin_reset_coach_pin_rpc` ⁽⁴⁾ |
| `components/admin/CoachesTab.tsx:250` | coaches | delete | `/api/admin/record` |
| `components/admin/DuesTab.tsx:292` | dues | insert | `/api/admin/record` |
| `components/admin/DuesTab.tsx:367` | dues | delete (**.in(ids) toplu**) | `/api/admin/record` ⁽⁵⁾ |
| `components/admin/TrainingsTab.tsx:175` | trainings | update | `/api/admin/record` |
| `components/admin/TrainingsTab.tsx:226` | trainings | insert (dizi) | `/api/admin/record` |
| `components/admin/TrainingsTab.tsx:285` | club_messages | insert (duyuru) | `/api/admin/record` |
| `components/admin/TrainingsTab.tsx:383` | trainings | delete | `/api/admin/record` |
| `components/admin/TasksTab.tsx:338` | tasks_assignments | insert | `/api/admin/record` |
| `components/admin/TasksTab.tsx:441` | tasks_assignments | update | `/api/admin/record` |
| `components/admin/TasksTab.tsx:481` | tasks_assignments | delete | `/api/admin/record` |
| `components/admin/TasksTab.tsx:532` | tasks_assignments | delete | `/api/admin/record` |
| `components/admin/TasksTab.tsx:569` | tasks_assignments | delete (toplu) | `/api/admin/record` ⁽⁵⁾ |
| `components/admin/TasksTab.tsx:654` | club_messages | insert (maç hatırlatması) | `/api/admin/record` |
| `components/admin/TasksTab.tsx:674` | tasks_assignments | update (reminder işareti) | `/api/admin/record` |
| `components/admin/MediaTab.tsx:221` | club_messages | insert (medya) | `/api/admin/record` |
| `components/admin/MediaTab.tsx:231` | club_messages | insert (fallback) | `/api/admin/record` |
| `components/admin/MediaTab.tsx:266` | club_messages | delete | `/api/admin/record` |
| `components/admin/MediaTab.tsx:166` | Storage | upload | `/api/admin/media` ⁽⁸⁾ |
| `components/admin/NotificationsTab.tsx:299` | club_messages | delete | `/api/admin/record` |
| `components/admin/NotificationsTab.tsx:325` | club_messages | delete (**.in(ids) toplu**) | `/api/admin/record` ⁽⁵⁾ |
| `components/admin/NotificationsTab.tsx:155` | Storage | upload | `/api/admin/media` ⁽⁸⁾ |
| `components/admin/SponsorsTab.tsx:130` | sponsors | update | `/api/admin/record` |
| `components/admin/SponsorsTab.tsx:138` | sponsors | insert | `/api/admin/record` |
| `components/admin/SponsorsTab.tsx:182` | sponsors | update (is_active) | `/api/admin/record` |
| `components/admin/SponsorsTab.tsx:204` | sponsors | delete | `/api/admin/record` |
| `components/admin/SponsorsTab.tsx:87` | Storage | upload | `/api/admin/media` ⁽⁸⁾ |
| `components/admin/QrAttendanceTab.tsx:160` | prayer_sessions | update (**toplu: .eq(is_active,true)**) | `/api/admin/record` ⁽⁶⁾ |
| `components/admin/QrAttendanceTab.tsx:168` | prayer_sessions | insert | `/api/admin/record` |
| `components/admin/QrAttendanceTab.tsx:206` | prayer_sessions | update | `/api/admin/record` |
| `components/admin/QrAttendanceTab.tsx:243` | prayer_attendance | delete (**.eq(session_id) toplu**) | `/api/admin/record` ⁽⁵⁾ |
| `components/admin/QrAttendanceTab.tsx:266` | prayer_attendance | insert (arkadaş işaretleme) | `/api/player/record` **"takim-yoklama"** (uç hazır) |
| `components/admin/AttendanceReport.tsx:107` | prayer_attendance | delete (**.eq(session_id) toplu**) | `/api/admin/record` ⁽⁵⁾ |
| `components/admin/AttendanceReport.tsx:111` | prayer_sessions | delete | `/api/admin/record` |
| `components/admin/ActivityLogsTab.tsx:170` | activity_logs | delete | `/api/admin/record` |
| `components/admin/ActivityLogsTab.tsx:202` | activity_logs | delete (**.in(ids) toplu**) | `/api/admin/record` ⁽⁵⁾ |
| `components/admin/inventory/InventoryManager.tsx:483` | club_settings | upsert (jersey birimleri) | `/api/admin/record` (filtre.key yolu hazır) |
| `components/admin/inventory/InventoryManager.tsx:500` | club_settings | upsert (stok birimleri) | `/api/admin/record` |
| `components/admin/inventory/InventoryManager.tsx:542` | club_settings | upsert (ateşli) | `/api/admin/record` |
| `components/admin/inventory/InventoryManager.tsx:558` | club_settings | upsert (ateşli) | `/api/admin/record` |
| `components/admin/inventory/InventoryManager.tsx:625` | equipment_logs | insert | `/api/admin/record` |
| `components/admin/inventory/InventoryManager.tsx:637` | equipment_logs | insert (status retry) | `/api/admin/record` |
| `components/admin/inventory/InventoryManager.tsx:657` | equipment_logs | insert (fallback) | `/api/admin/record` |
| `components/admin/inventory/InventoryManager.tsx:682` | jersey_sets | update (available_count) | `/api/admin/record` |
| `components/admin/inventory/InventoryManager.tsx:932` | jersey_sets | delete | `/api/admin/record` |
| `components/admin/inventory/InventoryManager.tsx:1006` | jersey_sets | insert | `/api/admin/record` |
| `components/admin/inventory/InventoryManager.tsx:1024` | jersey_sets | insert (kit_type retry) | `/api/admin/record` |
| `components/admin/inventory/InventoryManager.tsx:1272` | jersey_sets | update (iade) | `/api/admin/record` |
| `components/admin/inventory/InventoryManager.tsx:727` | equipment_stock | update (available_count) | `/api/admin/record` |
| `components/admin/inventory/InventoryManager.tsx:970` | equipment_stock | delete | `/api/admin/record` |
| `components/admin/inventory/InventoryManager.tsx:1147` | equipment_stock | insert | `/api/admin/record` |
| `components/admin/inventory/InventoryManager.tsx:1381` | equipment_stock | update (iade) | `/api/admin/record` |
| `components/admin/inventory/InventoryManager.tsx:1430` | equipment_logs | delete (tek) | `/api/admin/record` |
| `components/admin/inventory/InventoryManager.tsx:1448` | equipment_logs | delete (tarih aralığı toplu) | `/api/admin/record` ⁽⁵⁾ |
| `components/admin/inventory/InventoryManager.tsx:1067` | Storage | upload | `/api/admin/media` ⁽⁸⁾ |
| `app/(panel)/admin/page.tsx:525` | activity_logs | insert (logAllActivity — TÜM sekmelerin ortak yardımcısı) | `/api/admin/record` |
| `app/(genel)/iletisim/page.tsx:32` | club_messages | insert — **KAMUYA AÇIK sayfa** | **`/api/feedback` (yeni)** ⁽⁷⁾ |
| `app/(genel)/hesap-silme/page.tsx:33` | club_messages | insert — **KAMUYA AÇIK sayfa** | **`/api/feedback` (yeni)** ⁽⁷⁾ |

Doğrulama notları: `HomeView.tsx:288/306/318`, `BildirimlerView.tsx:77`, `FiksturView.tsx:180/192`, `medya/MediaView.tsx:122` eşleşmeleri `Set/Map.delete` (realtime) — false positive, envanter dışı. `PlayerQrTab`, `MatchPredictionCard`, `PlayerRewardsSection`, `RequestsTab`, `DocumentsTab` artık API uçlarını kullanıyor (SIRA 1'in tamamlandığını doğrular).

### 2.2 Mobil (4 nokta — Play'deki AAB'nin çalıştırdığı yol)

| Dosya:satır | Tablo | İşlem | Durum / hedef |
|---|---|---|---|
| `…ikbalspor-mobil-2/src/services/clubDataService.ts:301` (`createPrayerSession`) | prayer_sessions | update **.eq(is_active,true) toplu** | `StaffQrScreen.tsx:306` çağırıyor → `/api/admin/record` ⁽⁶⁾ |
| `clubDataService.ts:306` (`createPrayerSession`) | prayer_sessions | insert | `/api/admin/record` |
| `clubDataService.ts:321` (`closePrayerSession`) | prayer_sessions | update | `StaffQrScreen.tsx:345` → `/api/admin/record` |
| `clubDataService.ts:515` (`skorKaydet` yedeği) | match_results | upsert | Yalnız RPC PGRST202 düşerse çalışır; RPC canlıda doğrulandı → **yedek dalı sil** ⁽²⁾ |

Mobilin geri kalanı (`StaffDuesScreen`, `StaffInventoryScreen`, `StaffDocumentsScreen`, `push.ts`, `refleks-game.ts`, `documents.ts`, yoklama) zaten `/api/admin/record`, `/api/admin/media`, `/api/push/register`, `/api/player/record`, `/api/documents` kullanıyor.

### 2.3 Tablo × nokta özeti

| Tablo | Web | Mobil | Kritiklik |
|---|---|---|---|
| players | 14 | 0 | **Kritik** — puan/stat/silme |
| club_messages | 9 | 0 | **Kritik** — sahte duyuru + push; 2 nokta kamuya açık |
| equipment_logs / equipment_stock / jersey_sets / club_settings | 18 | 0 | Yüksek — en kalabalık yüzey |
| tasks_assignments | 6 | 0 | **Kritik** — sahte maç/görev duyurusu push'a gider |
| coaches | 5 | 0 | Yüksek |
| prayer_sessions | 3 (+Storage hariç 4) | 3 | Yüksek — **mobilde canlı yol** |
| prayer_attendance | 3 | 0 | Yüksek — yoklama sahteciliği |
| sponsors | 4 | 0 | Orta |
| trainings | 3 | 0 | Orta |
| dues | 2 | 0 | Yüksek — mali veri |
| activity_logs | 3 | 0 | Orta — iz silme |
| match_results | 1 | 1 | Yüksek — skor + puan zinciri |
| match_predictions | 1 | 0 | Orta |
| **Toplam** | **72** | **4** | |

### 2.4 En kritik 5 risk (öncelik sırası)

1. **players (14 nokta):** anon anahtarını bilen herhangi biri herhangi bir sporcunun `skill_points`/`points`/stat'larını yazabilir, kadro silebilir. Panel-dışı en hassas yol.
2. **club_messages (9):** anon, `sender_name:"Yönetim"` ile duyuru üretebilir; auto-notify/push zinciri bunu Doğrudan sporcu telefonlarına taşır. Kamuya açık 2 insert (`iletisim`, `hesap-silme`) spam + sahte KVKK talebi yüzeyi.
3. **prayer_sessions + prayer_attendance (7, mobilde canlı):** yoklama aç/kapat/kaydet anon'da; disiplin takibi tamamen güvenilmez.
4. **tasks_assignments (6):** sahte "yarın maç var" kaydı → hatırlatma + push; `day_before_reminder_sent_at` gibi sunucu-sayaç kolonları bile istemcide.
5. **Envanter üçlüsü + club_settings (18):** malzeme teslim kaydı uydurma/silme, kulüp ayarı (birim eşleşmeleri) overwrite.

---

## 3. Göç planı — tablo bazlı, öncelik sıralı

Hedef uçlar Mevcut: `POST /api/admin/record` (`personeliDogrula`, tablo+kolon beyaz listesi, `src/app/api/admin/record/route.ts`), `POST /api/player/record` (`sporcuyuDogrula`), `POST /api/push/register`, `POST /api/admin/media`.

⁽¹⁾…⁽⁸⁾ = önce kapatılması gereken uç boşlukları — bkz. §4.

| Öncelik | Tablo(lar) | Nokta | Hedef uç | Not |
|---|---|---|---|---|
| **P0** | club_messages (kamuya açık 2 insert) | 2 | **yeni `POST /api/feedback`** ⁽⁷⁾ | Kimlik yok; hız sınırlı; `mesaj_tipi`+`sender_name` sunucuda sabitlenir |
| **P0** | players (sporcu kartı+profili) | 2 | `/api/player/record` "kart" / "profil" | Uç ve mobil karşısı hazır; yalnız `PlayerCardSection`/`PlayerProfileTab`'ı çevir |
| **P0** | prayer_attendance (antrenör işaretleme) | 1 | `/api/player/record` "takim-yoklama" | Uç hazır (personel oturumu kabul ediyor) |
| **P1** | players (panel) | 11 | `/api/admin/record` | ⁽¹⁾ kolon boşluğu; `bound_device_id`/PIN zaten RPC'de |
| **P1** | club_messages (panel) | 7 | `/api/admin/record` | `mesaj_tipi` sunucuda türetilmeli (kolon istemciye açılmadan) |
| **P1** | tasks_assignments | 6 | `/api/admin/record` | Toplu silme ⁽⁵⁾ |
| **P1** | dues | 2 | `/api/admin/record` | Toplu silme ⁽⁵⁾; `cift_aidat` 409 yolu hazır |
| **P1** | prayer_sessions | 4 web + 3 mobil | `/api/admin/record` | Toplu kapat ⁽⁶⁾; **mobil StaffQrScreen aynı PR'da** |
| **P2** | match_results | 1 web + 1 mobil | `/api/admin/record` upsert dalı ⁽²⁾ | Mobildeki PGRST202 yedeği silinir |
| **P2** | match_predictions | 1 | `/api/admin/record` (update ✓) | |
| **P2** | coaches | 5 | `/api/admin/record` + `admin_reset_coach_pin_rpc` ⁽⁴⁾ | |
| **P2** | equipment_logs / equipment_stock / jersey_sets / club_settings | 18 | `/api/admin/record` | Toplu temizleme ⁽⁵⁾; retry/fallback dalları silinir |
| **P2** | trainings | 3 | `/api/admin/record` | `created_by`'yu sunucu yazar |
| **P2** | sponsors | 4 | `/api/admin/record` | |
| **P2** | activity_logs | 3 | `/api/admin/record` | `admin/page.tsx:525` ortak yardımcısıyla tek noktadan |
| **P3** | Storage foto upload | 5 web (+sporcu) | `/api/admin/media` ⁽⁸⁾ | Mobil geçti; web MediaTab/NotificationsTab/SponsorsTab/InventoryManager |
| **P3** | push token (mobil) | 0 kod işi | `/api/push/register` ✅ | Yalnız FAZ2.md §2.7 ön koşulları (yeni AAB yayılımı) → sonra ayrı revoke |

---

## 4. Uç boşlukları (önce rota işi, sonra revoke)

Mevcut `/api/admin/record` bugünkü 72 yazma noktasının çoğunu karşılamıyor; revoke'tan ÖNCE kapatılmalı:

1. **(⁵) Toplu silme yok:** uç daima tek `filtre.id` UUID istiyor. Toplu akışlar: `DuesTab:367`, `NotificationsTab:325`, `ActivityLogsTab:202`, `TasksTab:569`, `QrAttendanceTab:243`, `AttendanceReport:107`, `InventoryManager:1448` (tarih aralığı). → Uca `ids: uuid[]` (sınırlı, örn. ≤200) ve/veya tablo başına tanımlı güvenli filtre beyaz listesi (ör. `prayer_attendance: session_id`) ekle.
2. **(⁶) prayer_sessions toplu kapatma:** `update().eq("is_active", true)` `filtre.id` zorunluluğuna uymuyor (web `QrAttendanceTab:160`, mobil `createPrayerSession`). → özel işlem `kapat-aktif` dalı ekle.
3. **(²) match_results upsert dalı:** IZIN'de insert/update var ama handler'da `onConflict:"match_id"` upsert yolu yok. → upsert dalı ekle (kolonlar zaten beyaz listede).
4. **(¹) players kolon listesi:** panel insert'i `welcome_bonus_claimed` yazıyor (`PlayersTab:505`) — beyaz listede yok, sessiz düşer. → ya listeye ekle ya da insert dalında sunucu `true` sansın (hoş geldin bonusu artık RPC/uç işi).
5. **club_messages.mesaj_tipi:** 2026-12-16'da eklenen kolon beyaz listede yok. → istemciye açmak yerine uçta `mesaj_tipi`'ni işleme göre sunucunun yazmasını sağla (`iletisim`/`sistem`/`medya`/`duyuru`).
6. **(⁷) `/api/feedback` yok:** anonim `club_messages` insert'i kapanacaksa `iletisim` + `hesap-silme` sayfalarının gideceği hız sınırlı, service-role uç gerekiyor (FAZ2.md SIRA 3 notu da aynı ucu öngörüyor).
7. **(⁴) coaches PIN:** insert'te PIN üretiliyor (`CoachesTab:204`) ama `pin` KANIT_KOLONLAR'da. → create sonrası `admin_reset_coach_pin_rpc` çağrısı (uç personeli kabul ediyor).
8. **(⁸) Depolama:** web hâlâ anon ile `jersey-photos`/sponsor/medya bucket'larına yazıyor. Personel → `/api/admin/media` hazır; sporcu fotoğrafı için mobil hangi ucu kullanıyorsa aynısı web'e (uç seçimi taşıma PR'ında netleşsin).
9. `server.ts` uyarısı (FAZ2.md §2.0/5): `SUPABASE_SERVICE_ROLE_KEY` yoksa sunucu istemcisi SESSİZCE anon'a düşüyor — revoke sonrası tüm API yazmaları sessiz 401'e çöker. Vercel Production'da tanımlı olduğunu doğrula; mümkünse sessiz fallback'i kaldır.

---

## 5. Taslak migration ve önerilen uygulama sırası

Taslak SQL: dosyası 17.12 temizliğinde kaldırıldı (UYGULANMAMIŞTI; tam metin git geçmişinde: `git show 778d534:supabase/migrations/202612171500_panel_anon_write_lock_taslak.sql`). Uygulanmayacak; uygulama sırası aşağıdaki bitiş kontrol listesine bağlı.

1. **Rota işleri (§4 madde 1-7)** + `PlayerCardSection`/`PlayerProfileTab`/`QrAttendanceTab:266` → mevcut `/api/player/record` dallarına çevir.
2. **P1 ekranlarını taşı** (players, club_messages, tasks, dues, prayer_sessions — web + mobil StaffQrScreen tek yayında).
3. **P2 + P3 ekranlarını taşı** (envanter, antrenman, koç, sponsor, maç sonucu, activity_logs, Storage).
4. **Kamuya açık insert'leri `/api/feedback`e çevir.**
5. **Kapanış kontrol listesi** (taslak SQL başlığında da yazılı): her 16 tablo için panelde `grep` ile sıfır `.insert|.update|.delete|.upsert` kalan nokta + mobilde sıfır + AAB yayılım ön koşulları (push).
6. **Taslak SQL'i çalıştır** (FAZ2B bloğunun resmî hâli) → curl ile anon yazma 42501 doğrulaması (tablo tablo, §SQL içindeki doğrulama bloğu).
7. **Ayrı dosya, ayrı takvim:** push token INSERT/UPDATE/DELETE revokes'u yalnız yeni AAB Play'de yayılıp eski sürüm oranı düştükten sonra (FAZ2.md §2.7 ön koşul 1-3). Taslakta o blok YORUMDA duruyor.
8. Sonraki fazlar (kapsam dışı, sırada duruyor): `select("*")` → açık kolon listesi + PII SELECT daraltması (SIRA 4), `staff_roles` + `/api/me` (SIRA 2.1 — panel rolünün hâlâ localStorage'dan gelmesi, bu planın yetki temelini zayıflatmaya devam ediyor).

**Geri alma:** taslak SQL'in sonunda tablo tablo `GRANT` bloğu hazır; revoke sonrası bir ekran patlarsa tek tabloyu geri aç, sorunu kapat, tekrar kapat.
