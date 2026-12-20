# K2 Okuma Göçü — iş haritası (TASLAK, 2026-12-20)

**Amaç:** K2 SQL'leri çalıştırılmadan önce her iki depodaki okumaların hangi
hedefe taşınacağını satır satır listeler. SQL ikiye bölündü: **FAZ 1**
`20261220180000_k2_gorunum_hazirlik.sql` (view'lar + servis güvencesi;
HER ZAMAN güvenle koşar — (a)-(d) beklerken de koşulabilir) ve **FAZ 2**
`20261220190000_k2_select_kilidi.sql` (tüm revoke'lar; bu belimedeki (a)-(d)
işleri **bekleyen** durumdayken ÇALIŞTIRILMAZ). Yürütme sırası §f'dedir.

**Yöntem notu:** tablodaki her satır 20.12.2026'da iki depoda grep + dosya
okumasıyla yeniden doğrulandı. 19.12 denetim raporlarındaki bazı satır
numaraları (ör. `squad-rules.ts` embed'leri, "HomeMatchActivity", mobil
`PlayerSquadScreen`/`PlayerQrScreen`'de doğrudan `.from("players")`) **kodda
yoktur** — o dosyalar ya hiç yok ya da veriyi `clubDataService`/props
üzerinden alıyor. Bu belgedeki satırlar esas alınmalı.

---

## 0 — K2 bugün neden açık (kanıt zinciri)

| Adım | Dosya:satır | Eylem | Sonuç |
|---|---|---|---|
| FAZ 1 | `supabase/migrations/20261201120000_guvenlik_faz1.sql:461,486` | `revoke select on players/coaches from anon, authenticated` | PII kolon-ACL ile gizlendi |
| FAZ 1 | `…20261201120000…:464-471` | `grant select (…) on players to anon` (31 kolon, PII YOK) | kamu listeleri çalıştı |
| FAZ 1 | `…20261201120000…:475-483` | `grant select (… parent_phone, birth_date, tff_kisi_id, license_no, bound_device_id …) on players to authenticated` | panel PII'si authenticated'a açık |
| FAZ 1 | `…20261201120000…:488,489` | `grant select (…phone, coach_code…) on coaches` | koç telefonu authenticated'a açık |
| FAZ 1 | `…20261201120000…:522` | `revoke update, delete on membership_requests` | onay/ret istemciden kapandı |
| **FAZ 1.1** | `…20261201140000…:138,139` | `grant select on players/coaches to anon, authenticated` | **TABLO SELECT'i FAZ 1'in kolon planını ezdi** — `select=*` 42501 vermesin diye; Postgres'te kolon yetkileri toplamdır, tablo SELECT'i varsa her kolon görünür (FAZ1.1 başlığı bunu kendisi itiraf ediyor) |
| FAZ 2A | `…20261201180000…:137` | `revoke insert on membership_requests from anon, authenticated` | kayıt formu artık yalnız `/api/membership-request` (route.ts:126, service-role) |
| Yazma kilidi | `…20261219120000…:247,257,258,266` | `revoke insert, update, delete on players/prayer_*/coaches` | SELECT'e dokunmadı: "UYGULANMADI — SELECT daraltması (SIRA 4) ayrı iş" (§2, s.31) |
| — | `docs/FAZ2.md:92-104 (§2.4)`, `docs/FAZ2.md:188 (SIRA 4)` | plan | select("*") 49 yer → açık kolon, sonra PII revoke |
| RPC | kodda yok (canlı DB'de elle) — sözleşme: `src/app/api/admin/match-score/route.ts:119-131` | `finalize_match_score_rpc` EXECUTE bugün anon'da | K1'in ucu (route.ts) yayınlandı → revoke edilebilir |

**Ölçülen fiili durum:** publishable anahtar `players?select=*` ile
parent_phone / birth_date / license_no / tff_kisi_id / bound_device_id,
`coaches?select=*` ile phone / coach_code, ayrıca tüm membership_requests,
prayer_sessions, prayer_attendance satırlarını okuyabiliyor. Panel (web) ve
mobil AAB **anon rolüyle** çalışıyor (Supabase oturumu yok; kimlik çerez/token)
— yani `authenticated`'a verilmiş PII kolonları pratikte `select=*` ile anon
düzeyinde de görünüyor; ayrıca FAZ1 kolon ACL'leri hâlâ attacl'de duruyor
(20261219120000 yalnız UPDATE kolonlarını temizledi — §2 notu "SELECT'e
dokunulmaz").

**Hedef durum:** (1) `players_halka` / `coaches_halka` view'ları (PII'siz),
(2) beş tabloda anon+authenticated SELECT sıfır, (3) panel/mobil PII okuması
yalnız `personeliDogrula`/`sporcuyuDogrula` uçlarından, (4)
`finalize_match_score_rpc` yalnız service_role.

---

## (a) `select("*")` → açık kolon listesi (web, kamu + panel)

Kural: hiçbir istemci okuması `select("*")` bırakmaz; view'a geçen bile
kolonları yazar (yarın tabloya eklenecek bir PII kolonu `*` üzerinden
sızınamaz). `SR` = sunucu içi service_role okuması, **zaten güvenli, iş yok**.

### Web — kamu (anon)

| Dosya:satır | Şimdi | Yeni hedef |
|---|---|---|
| `src/app/(genel)/HomeView.tsx:258-259` | players count `select("id")` | `from("players_halka")` — aynı count. ✅ 20.12: HomeView.tsx:259 |
| `src/lib/home-data.ts:192` | players count `select("id")` (istemci yenileme yolu anon) | `players_halka` count. ✅ 20.12: home-data.ts:194 (RSC service_role yolu için de güvenli) |
| `src/app/(genel)/kadro-kur/page.tsx:291-294` | `"id, player_code, full_name, age_group, birth_date, position, jersey_number, photo_url, own_category_matches_count, nationality_status"` | `players_halka`; `birth_date` yerine view'daki `dogum_yili` (bkz. §b — yas-hesapla uyarlama notu). `own_category_matches_count`/`nationality_status` view'da BİLEREK yok — 299-302'deki 42703 yedek dalı şemada OLMAYABİLECEKLERİNİN kanıtı; 0.5 NOTICE'ta varlıkları doğrulanırsa view'a eklenir. ✅ 20.12: kadro-kur/page.tsx:301-322 tek sorgu (`dogum_yili` açık liste; iki değişken kolon null map'lenir — eski yedek dalın davranışı); yaş kuralları `squad-rules.ts:16-36, 324-466` doğum YILINA uyarlandı (§b-1 notu orada) |
| `src/app/(genel)/kadro-kur/page.tsx:299-302` | 42703 yedek listesi (`id, player_code, full_name, age_group, birth_date, position, jersey_number, photo_url`) | `players_halka` — kolonların tamamı view'da var (`birth_date`→`dogum_yili`). ✅ 20.12: yedek dal KALDIRILDI (view sabit sözleşme; üst satırla birleşti). Misafir boş profillerinde `birth_date:"2012-01-01"`→`dogum_yili:2012` (page.tsx:181-206, 552) |

### Web — panel (anon rolünde çalışır! PII'siz alanlar view'dan kalabilir)

| Dosya:satır | Şimdi | Yeni hedef |
|---|---|---|
| `src/app/(panel)/admin/page.tsx:520-522` | players `select("*")` order birth_date | **GET /api/admin/players** (§c-3 — birth_date + PII gerekli) |
| `src/app/(panel)/admin/page.tsx:555-557` | prayer_sessions (id,title,qr_token,session_date,is_active,created_at) | **GET /api/admin/prayer-sessions** (§c-2) |
| `src/app/(panel)/admin/page.tsx:570-572` | prayer_attendance (id,session_id,player_id,checked_in_at) `.in` | §c-2 (aynı uca parametre) |
| `src/app/(panel)/admin/page.tsx:578-581` | coaches `select("*")` | **GET /api/admin/coaches** (§c-4) |
| `src/app/(panel)/admin/page.tsx:596-598` | players `select("*")` (loadAll) | §c-3 |
| `src/app/(panel)/admin/page.tsx:600-602` | membership_requests `select("*")` | **GET /api/admin/requests** (§c-1) |
| `src/app/(panel)/admin/page.tsx:609-610` | prayer_sessions `select("*")` | §c-2 |
| `src/app/(panel)/admin/page.tsx:612` | prayer_attendance `select("*")` | §c-2 |
| `src/app/(panel)/admin/page.tsx:613` | coaches `select("*")` | §c-4 |
| `src/app/(panel)/sporcu/page.tsx:188-191` | KENDİ satırı `select("*")` | `players_halka` `.eq("id", playerId)`; profil PII (birth_date vb.) gösteriyorsa §c-5. ✅ 20.12: page.tsx:194-200 view'ın 34 kolonu AÇIK; tek PII ihtiyacı doğrulandı → `PlayerProfileTab.tsx:350` license_no gösterimi ("Belirtilmemiş" fallback'iyle görünür) — §c-5 `/api/player/record` ucu yazılınca oradan dönecek; birth_date/parent_phone sporcu ağacında HİÇ okunmuyor (20.12 grep) |
| `src/app/(panel)/sporcu/page.tsx:220-223` | prayer_sessions `select("*")` limit 50 | §c-5 (`/api/player/record` islem=`gecmis`) |
| `src/app/(panel)/sporcu/page.tsx:224-229` | prayer_attendance `select("*")` (temsilciyse TÜM tablo) | §c-5 — temsilcilik sunucuda doğrulanır |
| `src/app/(panel)/sporcu/page.tsx:231-234` | takım arkadaşları (6 kolon) | `players_halka` (aynı 6 kolon + `dogum_yili` gerekirse). ✅ 20.12: page.tsx:243-247 — `dogum_yili` gerekmedi, aynı 6 kolon |
| `src/components/admin/MatchResultsTab.tsx:440-443` | `select("goals_scored")` | `players_halka` (goals_scored view'da var) |
| `src/components/admin/MatchResultsTab.tsx:556-559` | `select("*")` `.eq(id)` — ödül/points kontrolü | `players_halka` açık liste (`points` view'da) |
| `src/components/admin/MatchResultsTab.tsx:296` | `uygunKategoriler(p.birth_date)` — prop'taki roster | roster §c-3'ten gelir; kod değişikliği yok |
| `src/components/admin/PlayersTab.tsx:789-793` | insert sonrası `select("id")` okuma | `/api/admin/record` insert yanıtı `id` döndürsün (§c-6) — okuma silinir |
| `src/components/admin/CoachesTab.tsx:406-410` | `select("id").eq("coach_code")` tekillik okuma | uçta server-side tekillik (kayıt `:402` yorumu: "uç insert satırı DÖNDÜRMEZ" — §c-6 ile çözülür) veya §c-4 roster'ında client-check |
| `src/components/admin/AttendanceReport.tsx:114-122 / 134-142` | sessions `*` + attendance `*` + players (id, full_name, age_group) | sessions+attendance → §c-2; players → `players_halka` |
| `src/components/admin/QrAttendanceTab.tsx:277-280` | silme öncesi attendance `select("id")` toplama | §c-2 — id'ler endpoint verisinden |
| `src/components/admin/DocumentsTab.tsx:154-158` | players (id, full_name, age_group) | `players_halka` |
| `src/components/ikbal/MatchPredictionCard.tsx:239-243` | roster 6 kolon (+welcome_bonus_claimed) | `players_halka` (hepsi view'da). ✅ 20.12: MatchPredictionCard.tsx:240-244 (kolon listesi aynı, tablo değişti) |
| `src/components/kadro/PlayerRankingBadge.tsx:35-36` | roster 5 kolon | `players_halka`. ✅ 20.12: PlayerRankingBadge.tsx:37-39 |
| `src/components/sporcu/PlayerQrTab.tsx:124-129` | prayer_sessions `select("*")` `.eq(qr_token).eq(is_active)` | §c-5 — token→oturum bakımı `/api/player/record` içinde (route zaten `api/player/record/route.ts:97-100`'de yapıyor) |

### Web — server-side service_role okumaları (DEĞİŞİKLİK GEREKMEZ — bkz. §g)

`api/admin/coach-pin:91-94` · `coach-role:92-101,119-121` ·
`player-pin:78-81` · `player-device-lock:71-74` · `prayer-history:59-97` ·
`record:389-392` · `yonetici-bonus:102-105,191-193,268-271` ·
`auth/pin-login:290-293` (parent_phone — varsayılan-PIN tespiti) ·
`requests/decide:101-104,175-178,227-230` · `player/record:97-111,207-210,…` ·
`auto-notify:172` · `push/register:307-310` · `refleks-odul:168` ·
`documents:405-408` · `lib/staff-session.ts:213-216` (yoneticiMi) ·
`lib/mac-sonucu-bildirimi.ts:269`.

---

## (b) Temel tablo → view (public reads of players/coaches)

View tanımları FAZ 1 migration'ında
(`20261220180000_k2_gorunum_hazirlik.sql`: `players_halka`, `coaches_halka`);
burada yalnız kararlar ve tuzaklar:

1. **`dogum_yili` istisnası (insan onayı gerekiyor).** `/kadro-kur`
   (kamu sayfası) TFF yaş kontrolünü `birth_date` üzerinden yapıyor
   (`kadro-kur/page.tsx:291-294` + `yas-hesapla`). View tam tarih yerine
   türetilmiş `dogum_yili` verir (`birth_date::text`'in ilk 4 hanesi — tip
   date/text olsa da çalışır) — kural
   sezon-çıpalı DOĞUM YILI kuralıdır (2026; U14-U19/SAL/1.Amatör), yıl
   yeterli. İtiraz olursa dogum_yili de çıkar ve doğrulama
   `/api/squad/validate` ucuna taşınır. `MatchResultsTab:296` /
   `PlayersTab:222-223,842-843` birth_date'i roster prop'undan okur; onlar
   zaten §c-3 endpoint'inden tam doğum tarihi almaya devam eder.
2. **PostgREST embed'leri.** WEB'de `player:players(...)` embed'i YOK (grep
   sıfır; web zaten client-join yapıyor) → göçü trivial. MOBİL'de tek embed
   var: `clubDataService.ts:190-192` (`dues … players(full_name, age_group)`)
   — dues tablosu revoke KAPSAMI DIŞINDA ama embed'in hedefi `players`
   olduğu için embed anon'da 401 verir → `players_halka` + client-side
   join'a çevril (ekran roster'ı zaten `fetchPlayers` ile çekiyor).
   View'a `@foreignKey` akıllı-yorumu EKLEME — players/players_halka çift
   ilişki belirsizliği (PGRST200) üretir.
3. **Realtime view'dan gelmez** — kanal tablo-bazlıdır; §e.
4. **Şema süzgeci:** FAZ 1 dosyasındaki 0.5 NOTICE bloğu beş tablonun gerçek
   kolon listesini basar; view listesiyle karşılaştır — listede olup
   view'da olmayan NON-PII kolon varsa view'a ekle.
   `own_category_matches_count`/`nationality_status` view'a BİLEREK
   konmadı: `kadro-kur/page.tsx:299-302`'deki 42703 yedek dalı şemada
   olmayabileceklerini gösteriyor; NOTICE'ta doğrulanırsa eklenir ve
   kadro-kur'un TFF elverirlik kolonu olan `nationality_status` için
   "hassas sayılmaz" kararı insana ait. `points` tek kanıtla (yazma
   payload'ı) view'da duruyor — o da NOTICE süzgecinden geçsin.
5. **`coaches_halka`** = FAZ1'in anon listesiyle birebir (20261201120000:488:
   id, full_name, assigned_groups, is_active, created_at). `phone`,
   `coach_code`, `is_admin` YOK. Giriş akışı coach_code'a client'tan
   bakmaz (`verify_pin_login_rpc` service-side) → kamu için yeterli.
   `StaffTrainingsScreen.tsx:263` koç listesini yalnız isim için istiyor →
   view yeterli; `CoachesTab` / `StaffCoachesScreen` telefon istediği için
   §c-4.
6. ✅ **20.12 kamu okuma göçü uygulandı (web):** (a)'daki kamu + benim
   dosyalarım view'a geçti (satır satır ✅'lar (a) tablolarında). Ek
   doğrulamalar: (i) 2. maddedeki "web'de embed YOK" iddiası yeniden
   tarandı — kamu okumalarında 0 embed doğrulandı; tek `players(...)`
   embed'leri service_role API yollarında duruyor (`api/documents:376,381`,
   `api/player/game:323` — §g kapsamı, flattening GEREKMİYOR); (ii) §b-1
   dogum_yili uyarlaması `squad-rules.ts` içinde yapıldı — 1 Ocak
   sınırlı kurallar birebir korundu, Ekim-1 kontenjan pencereleri (U15:
   2011, U13/U14: 2012) yıl kuralının doğası gereği tüm doğum yılına
   gevşedi, Minikler "yaş ≤10" → "2016+ doğum" (sezon çıpası 2026) oldu —
   her iki gevşeme kod içinde notlu, insan onayı §b-1'e tabi; (iii)
   realtime abonelikleri §e/SEÇENEK C gereği OLDUĞU GİBİ bırakıldı ve
   K2 + SIRA 6 notları eklendi (`realtime-club.ts` üst notu +
   `subscribeClubLiveUpdates` üstü; `HomeView.tsx:~390`,
   `kadro-kur/page.tsx:~348`, `MatchPredictionCard.tsx:~308`,
   `sporcu/page.tsx:~440` abonelik yorumları); kadro-kur'un
   odakta/periyodik tazelemesi §e'deki ayrı küçük iş olarak BEKLİYOR.

---

## (c) Personel ucunun arkasına taşınacak PII okumaları (panel + mobil staff)

### Ekran → okuduğu PII → gereken uç

| Ekran | PII kolonları (doğrulanmış satırlar) | Uç |
|---|---|---|
| web PlayersTab (liste+form) | parent_phone `:869,901`; birth_date `:842-843,861,895`; license_no `:873,904`; bound_device_id `:839,874,926`; CSV `DuesTab.tsx:815`; arama `PlayerPicker.tsx:86` | **GET /api/admin/players** (tam satır) — yazmalar ZATEN `/api/admin/record` + `player-pin` + `player-device-lock` |
| mobil StaffPlayersScreen + form | parent_phone `:186,351,987-989`; birth_date `:184,350,970-972`; license_no `:183,349,1008-1010`; bound_device_id gösterim `:1121`, reset `:116-130` (uçta) | aynı GET /api/admin/players (x-staff-session ile mobil de çağırır — desen `lib/admin-api.ts`) |
| web RequestsTab + mobil StaffRequestsScreen | membership_requests doğrudan tüm satır (page.tsx:600-602); render `StaffRequestsScreen.tsx:45,47,49` (birth_date/parent_phone/license_no) | **GET /api/admin/requests** (+ `?adet=bekliyor`) — onay ZATEN `POST /api/requests/decide` |
| web CoachesTab + mobil StaffCoachesScreen | phone `:575-577,511,666` / mobil `:318,374-376`; coach_code `:570,497,650` / mobil `:317,390-392` | **GET /api/admin/coaches** — yazmalar ZATEN `/api/admin/record` |
| QrAttendanceTab + AttendanceReport + mobil StaffQr + StaffHome sayaçları | PII yok; satırların kendisi hassas (kim hangi oturumda) | **GET /api/admin/prayer-sessions?detay=katilimlar** (mevcut `POST /api/admin/prayer-history` TOPLU SİLME ucudur, okuma ucu DEĞİL) |
| sporcu kendi profili / QR geçmişi | kendi satırı (page.tsx:188-191); kendi + temsilci yoklamaları (page.tsx:220-229); mobil `clubDataService.ts:233-236,250-253` | `/api/player/record` yeni islem dalları (`gecmis`, `yoklamalarim`, `oturum-sorgula`) — `sporcuyuDogrula`, kimlik token'dan |
| AdminProfil (sporcu-admin satırı) | page.tsx'te doğrulanmış ayrı okuma yok; PlayersTab verisiyle çözülürse ek uç gerekmez | — (uygulamada teyit) |

### Var olan uçlar (KULLAN — yeniden yazma)

- `POST /api/requests/decide` — membership onay/ret; iç okuma service_role
  (`route.ts:101-104`).
- `POST /api/admin/record` — generic yazma; `prayer_sessions` kapat-aktif
  dalı VAR (`route.ts:389-392`).
- `POST /api/admin/prayer-history` — inaktif oturum+katılım TOPLU SİLME
  (okuma değil!).
- `POST /api/admin/player-pin`, `coach-pin`, `coach-role`,
  `player-device-lock`, `match-score`, `yonetici-bonus`.
- `POST /api/player/record` — check-in + yoklama bakımı service-side
  (`route.ts:97-111`).
- `POST /api/membership-request`, `auth/pin-login`, `push/register` … (§g).

### Eksik uçlar (YAZILACAK — hepsi `personeliDogrula` + `sinirla` +
`createServerSupabaseClient`, yanıt biçimi `match-score` deseni `{ok, …}`)

1. **GET /api/admin/requests** — `?durum=bekliyor|tumu`; membership_requests
   tam satır + `pending` sayacı (mobil StaffHome sayaçları:
   `clubDataService.ts:610-613`).
2. **GET /api/admin/prayer-sessions** — `?gun=…&detay=katilimlar`;
   prayer_sessions + prayer_attendance satırları + `aktif` bayrağı
   (`clubDataService.ts:615-618` sayacı buradan). Mobil StaffQr'nin
   3 sn'lik sessiz yenilemesi (`StaffQrScreen.tsx:278-280`) bu ucu periyodik
   çağırır; realtime yedeği (§e).
3. **GET /api/admin/players** — tam satırlar (PII dahil, sıralı);
   `?id=` ile tek satır (cihaz-kilidi modalı). Panel roster + mobil staff
   roster. `?kolonlar=` opsiyonel budama.
4. **GET /api/admin/coaches** — tam satırlar (phone, coach_code, is_admin).
5. **`/api/player/record` genişletmesi** — `islem:"gecmis"` (oturum listesi +
   katılımım; temsilci kontrolü sunucuda), `islem:"oturum-sorgula"`
   (qr_token→oturum; PlayerQrTab `:124-129` + mobil `:250-253` buraya).
6. **`/api/admin/record` insert/update yanıtı `id` (ve isteğe bağlı satır)
   döndürsün** — bugünkü okuma-geri-okuma kalıpları buna bağlanır:
   `PlayersTab.tsx:789-793`, `CoachesTab.tsx:406-410`,
   `StaffPlayersScreen.tsx:224-227`, `clubDataService.ts:313-316,340-343`.
   Revoke sonrası `.insert().select()` geri-okumaları da kırılacağı için bu
   **göçün parçasıdır**, ertelenemez.

---

## (d) Mobil karşılıkları (C:\project\ikbalspor-mobil-2)

Yazmalar zaten API'de (20.12 grep'i: `src` içinde tek bir
`.insert/.update/.delete` PostgREST çağrısı YOK — StaffPlayersScreen:208,
289, 320, 377 → `adminRecordRequest`). Kalan tüm doğrudan okumalar
`clubDataService.ts` + iki koç ekranı + oturum geri yüklemede toplanıyor —
tek dar boğaz, göçü kolay.

| # | Dosya:satır | Şimdi | Yeni hedef |
|---|---|---|---|
| M1 | `src/services/clubDataService.ts:38-41` `fetchPlayers()` `select("*")` — TÜM ekranların kadro kaynağı (PlayerLeaderboard:66, PlayerPredictions:213/385, PlayerSquad:440, PlayerRefleks:290/402, StaffQr:238, StaffDues, StaffInventory, StaffDocuments, StaffPlayers…) | anon `select("*")` | İkiye böl: `fetchPlayersHalka()` → `players_halka` (sporcu/kamu ekranları); `fetchPlayersStaff()` → GET /api/admin/players (StaffPlayersScreen, PlayerFormModal formu, StaffDues CSV, StaffQr — PII kullananlar) |
| M2 | `clubDataService.ts:47-50` `fetchPlayerById` `select("*")` | kendi kartı | `players_halka .eq("id")` (PII gerekirse §c-5) |
| M3 | `clubDataService.ts:190-192` dues embedi `players(full_name, age_group)` | embed | §b-2 — `players_halka` + client join |
| M4 | `clubDataService.ts:214-217` sessions `*` · `:223-225` attendance `*` · `:313-316` insert-geri-okuma · `:340-343` token-geri-okuma | staff yoklama | §c-2 GET /api/admin/prayer-sessions (StaffQrScreen:235-239 loader'ı) + §c-6 id sözleşmesi |
| M5 | `clubDataService.ts:233-236` kendi katılımım · `:250-253` qr_token→oturum · `:265-268` dublaj `select("id")` | sporcu QR | §c-5 `/api/player/record` dalları (`yoklamalarim`, `oturum-sorgula`) — dublaj kontrolü zaten sunucuda (`route.ts:108-111`), istemci kontrolü silinir |
| M6 | `clubDataService.ts:417-420` `welcome_bonus_claimed` | sporcu | `players_halka` (kolon view'da) |
| M7 | `clubDataService.ts:527-530` requests `*` (StaffRequestsScreen:45-49 render) · `:598` players count · `:610-613` requests count · `:615-618` aktif oturum count (StaffHomeScreen) | staff | §c-1 / `players_halka` count / §c-2 |
| M8 | `src/features/staff/StaffCoachesScreen.tsx:50` coaches `select("*")` (form/liste: coach_code `:72,104,317,390-392`, phone `:42,73,237,318,374-376`) | staff | §c-4 GET /api/admin/coaches |
| M9 | `src/features/staff/StaffTrainingsScreen.tsx:263` coaches `select("*")` (yalnız isim/id için) | staff | `coaches_halka` yeterli (isim+grup view'da) |
| M10 | `src/lib/auth.ts:404-407` `restoreSession` `select("*")` (istemci tarafı PIN-strip ile) | oturum açılışı | Login RPC yanıtı AsyncStorage'dan geri yüklenir + tazelik için `players_halka`; temel hedef PII'siz oturum |
| M11 | realtime abonelikleri (§e'de tam liste) | — | §e |
| M12 | `StaffPlayersScreen.tsx:224-227` insert-geri-okuma `select("id")` | staff | §c-6 |

Not: mobil `StaffScoreScreen.tsx:329` ve diğer `useClubData` çağrıları
`tables` verilmezse `REALTIME_TABLES`'ın tamamına abone olur
(`useClubRealtime.ts:50-53`, `club-sync.ts:211-224` — players, prayer_*,
membership_requests dahil). Kapatma sonrası bu kanallarda o tabloların
olayları sessizce düşer; ekranların geri kalan tabloları çalışmaya devam
eder (§e).

---

## (e) Realtime stratejisi

**Mekanizma:** `postgres_changes` aboneliği, abone rolüyle ANA TABLO üzerinde
yetki sorgusu çalıştırır; rolün tablo SELECT'i yoksa olaylar o aboneliğe
DÜŞER (kanal "SUBSCRIBED" görünür, sessiz ölüm). View'lar olay üretmez.
Bu nedenle FAZ 2 SQL'i sonrası players/coaches/membership_requests/prayer_*
olayları her iki depoda anon'a akmaz — **bilinçli kabul**.

**Envanter (doğrulanmış) ve kesinti sonrası davranış:**

| Abone | Kanal / tablolar | Kesinti etkisi | Telafi |
|---|---|---|---|
| web `realtime-club.ts:97-134` (InventoryManager:678) | ikbalspor-live-sync — players, prayer_attendance | refetch tetiği azalır | kalan club_messages/tasks/match_predictions olayları + onReload |
| web `HomeView.tsx:388-396` | web-home-live — players + 3 tablo | minimal | 3 tablo canlı |
| web `kadro-kur/page.tsx:346-356` | web-squad-builder-live — **yalnız players** | kanal tek tablosunu kaybeder → canlı kadro tazelenmez | sayfaya odakta-tazeleme + 30-60 sn periyodik `fetchPlayersHalka` (küçük kod işi) |
| web `admin/page.tsx:860-870+` | web-admin-<role> — players/membership/prayer_*/coaches + dues/tasks | panel ana + sekmeler geçici bayat | dues/tasks olayları + sekme odaklanınca refetch; RequestsTab rozeti §c-1 poll |
| web `sporcu/page.tsx:434-444+` | web-sporcu-<pid> — players/prayer_* + dues(filter)/tasks/trainings | QR/kart sekmesi geç bayat | kalanlar + §c-5 yanı sonrası yerel refetch |
| web `MatchPredictionCard.tsx:301-311` | web-match-predictions-live — players + 3 tablo | minimal | 3 tablo canlı |
| web MatchResultsTab:157, MacMerkezi:446, MediaView:135, BildirimlerView:110 | match_results / tasks / club_messages | ETKİLENMEZ | — |
| mobil `useClubRealtime.ts:47-100` — PlayerCardScreen:175, PlayerLeaderboard:76, PlayerPredictions:260, StaffHomeScreen:55+, StaffDuesScreen:104, StaffInventoryScreen:240, StaffPlayersScreen:100, StaffDocumentsScreen:115, StaffQrScreen:249 (+varsayılan tüm liste: StaffScoreScreen:329 vb.) | ikbalspor-mobile-sync-N | players/prayer_*/membership olayları düşer; payload alanı kullanan ekran yok (hepsi refetch/reload) | AppState→onResync zaten var (`useClubRealtime.ts:90-92`) |
| mobil `PlayerQrScreen.tsx:100` (applyQrEvent) | prayer_sessions+prayer_attendance — **payload tüketen tek yer**: kendi yoklama rozeti canlı | rozet geç güncellenir | check-in aksiyonu sonrası refetch + ekran açıkken 5 sn'lik hafif poll (§c-5 ucu) |
| mobil `StaffQrScreen.tsx:257-287` | staff-qr-attendance-<id>, filter session_id — handler yalnız `silentReload()`; **278-280'de 3 sn poll zaten var** | ≤3 sn gecikme | ek iş yok |

**Değerlendirilen seçenekler ve karar** (FAZ 2 SQL başlığında da yazılı):

- **A) Realtime'lı tablolarda süreli tablo SELECT'i bırak** → REDDEDİLDİ.
  players'ta tablo SELECT'i = PII'nin tamamı = K2 kapanmaz; "süre" AAB
  yayılımına bağlı takvim-olmayan bir olay (emsal: push token süresi
  19.12'den beri açık, 20261219120000 BEKLİYOR 2).
- **B) Anon'a PII'siz açık-kolon SELECT + kolonlu abonelik** → REDDEDİLDİ.
  PostgREST kolon ACL'e uyar ama Realtime'ın yetki sorgusunun kolon beyaz
  listesiyle çalıştığı bu projede hiç doğrulanmadı; FAZ 1'in çöpe gitmiş
  kolon-ACL katmanını geri getirir; yanlışsa SEMPTOMSUZ olay kaybı üretir.
- **C) (SEÇİLEN) Tam revoke + refetch mimarisiyle yutma** → yukarıdaki
  tablo; hiçbir ekranın davranışı kesilen bir payload alanına bağlı değil,
  en kritik akış (staff-qr) zaten 3 sn poll'le çalışıyor. Kalıcı çözüm ayrı
  iş: sunucu-tarafı tetikleyiciden `pg_notify('realtime:<kanal>')` →
  istemcide `channel.on('broadcast')` (tablo SELECT'i gerektirmez, view
  uyumlu). FAZ2.md §2.7'ye **SIRA 6** olarak işlenecek.

---

## (f) Yürütme sırası — iki SQL, iki kapı (eski adımların yeni karşılığı)

SQL ikiye bölündü — tek dosya deploy kilidi üretiyordu: kod view'lar varken
deploy edilebilir, revoke'lar ise AAB yayılımını beklemek zorundaydı ve tek
dosya ikisini aynı anda zorunlu kılıp SQL'i hiç koşulamaz hale getiriyordu.
**FAZ 1** `20261220180000_k2_gorunum_hazirlik.sql` yalnız view'ları +
service_role güvencesini + şema enanterini kurar; HER ZAMAN güvenle koşar
(20261219180000 tarzı, kapısız) ve koşu anında kullanıma hazır olur (dosya
`notify pgrst` basar). **FAZ 2** `20261220190000_k2_select_kilidi.sql` tüm
yıkıcı yarımı taşır (kolon-ACL temizliği + beş tabloda revoke +
finalize_match_score_rpc kilidi + GERİ ALMA) ve ⛔ kapılıdır. Eski tek
taslak (`20261220180000_k2_select_daraltma.sql`) silindi — diskte üçüncü
varyant yok.

| Yeni sıra | Eski sıra | Adım |
|---|---|---|
| 0 | eski 1 | **İnsan onayı:** bu belge + iki SQL taslağı. View şekline (§b-1 `dogum_yili`) onay FAZ 1'i; kapatma şekline (§c uçları, §e realtime bedeli) onay FAZ 2'yi bağlar. |
| 1 | eski 5'in VIEW yarımı | **SQL-FAZ 1'i koş** (`20261220180000_k2_gorunum_hazirlik.sql`) — sıra gözetmez, kod deploy'undan önce de sonra da koşabilir; view'lar koşu anında API'de sorgulanabilir olur. Dosyanın kendi DOĞRULAMA bloğunu (a)-(e) koş. |
| 2 | eski 2 | **Web göçü deploy:** (a)+(b)+(c) uçları — uçlar service_role okur ama kamu okumaları view'lara bağlandığı için 1. adım önkoşuldur; tablo yolları hâlâ açık olduğundan (FAZ 2'ye kadar) deploy riski düşük. (c-6 `record` `id` sözleşmesi bu pakette olmalı.) |
| 3 | eski 3 | **Mobil göçü + yeni AAB yayınla:** (d) tablosu; `admin-api.ts` desenine yeni GET'ler eklenir (x-staff-session). |
| 4 | eski 4 | **AAB yayılım bekle** — kriter `docs/FAZ2.md §2.7` ile aynı: aktif kullanıcıların çoğu güncel; Supabase log'unda eski AAB'nin `players?select=*` / `prayer_*` okumaları birkaç gündür seyrekleşmiş. Eski AAB'ler FAZ 2 ile kadro/yoklama/talep ekranlarını ANINDA kaybeder (push-token senaryosunun aynısı). |
| 5 | eski 5'in REVOKE yarımı | **SQL-FAZ 2'yi koş** (`20261220190000_k2_select_kilidi.sql`) — önce ⛔ başlığındaki üç kapı: (1) web deploy + FAZ 1 koşmuş, (2) AAB yayılımı yeterli, (3) `SUPABASE_SERVICE_ROLE_KEY` Vercel Production'da. Ardından dosyanın kendi DOĞRULAMA bloğu (a)-(f). |
| 6 | eski 6 | **48-72 saat log avı:** Supabase REST log'larında 42501 / `permission denied for table` (players, coaches, prayer_*, membership_requests) — kalan istemci okuması çıkarsa tek tek göçür. |
| 7 | yeni (eskisi "bağımsız, sırasız" diyordu) | **K1 yazma kilidi** (`20261219120000_panel_anon_yazma_kilidi.sql`): kendi kontrol listesiyle koşulur (canlıda henüz UYGULANMADI — 19.12 denetimi). Teknik olarak FAZ 1/2'den bağımsız ve sırasız koşabilir; planlanan sıra SONRA, çünkü §c-6 `.insert().select()` geri-okumaları SELECT yetkisine bağlı — önce okuma göcünün oturması isteniyor. |

**FAZ 2'yi kilitleyen kapılar:** 1+2 (FAZ 1 koşmuş + web deploy) ve 3-4 (AAB
göçü + yayılım eşiği) + `SUPABASE_SERVICE_ROLE_KEY` Production'da (özellik 5
ile aynı). FAZ 1'in kapısı yok — ekleyicidir. `SUPABASE_*` olmadan uçlar 503
verir; SQL'i değil ama göçü bozar.

**Yazma kilidiyle (20261219120000) ilişkisi:** teknik olarak bağımsız
(önünde/arkasında koşabilir); planlanan sıra 7 — FAZ 2'den sonra, kendi
kontrol listesiyle. Tek çakışma §c-6: yazmalar API'de olsa bile geri-okuma
`.select()`'leri SELECT yetkisine bağlıdır — mobilde yazma göçü bittiği için
bu artık yalnız bu iki dosyanın işidir.

**Geri alma:** FAZ 2 dosyasının sonundaki GERİ ALMA bloğu (tek tabloyu geri
aç; FAZ1 kolon ACL'leri silindiği için geri açış TAM tablo erişimidir —
mümkün olan en kısa süre). FAZ 1 GERİ ALINMAZ — view'lar tablo açıkken de
kapalıyken de zararsızdır.

---

## (g) ZATEN KARŞILANMIŞ — dokunma listesi

Sunucu içi service_role okumaları revoke'tan etkilenmez ve API'ye taşınma
gerektirmez (dosya:satır'lar §a'nın son bloğunda): pin-login
(`players.parent_phone` tespiti `api/auth/pin-login/route.ts:290-293`),
`requests/decide` iç okuması (`:101-104`), `player/record` check-in zinciri
(`:97-111`), `match-score` (yalnız RPC çağırır), `yonetici-bonus`,
`coach-pin`/`coach-role`/`player-pin`/`player-device-lock`, `prayer-history`
(silme öncesi kapsam sayımı), `auto-notify`, `push/register`, `refleks-odul`,
`documents`, `staff-session.ts:213-216`, `mac-sonucu-bildirimi.ts:269`.
Ayrıca `verify_pin_login_rpc` / `update_player_pin_rpc` SECURITY DEFINER'dır;
EXECUTE'ları anon'da KALIR (giriş akışı), FAZ 2 SQL'i onlara dokunmaz.
`tff_kisi_id` her iki depoda da HİÇBİR okuma/yazma kodunda geçmiyor —
yalnız FAZ1 grant listesinde duruyor; FAZ 2 onu da kapatır.
