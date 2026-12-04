# FAZ 2 Planı — kalan riskler ve sıra

FAZ 1 + FAZ .1 kimlik bilgisi sızıntısını kapattı (PIN'ler artık `players` /
`coaches` tablolarında değil; giriş yalnızca sunucu tarafı RPC ile). FAZ 2'nin
hedefi: **hiçbir istemci rolünün (anon / authenticated) doğrudan veri yazamaması**
ve **"personel kim?" sorusunun veritabanında cevaplanması**.

Aşağıdaki sıra, en yüksek etkili ve en az bağımlı olandan başlar. Her adım ayrı
SQL migration + kod değişikliği olarak alınmalı ve ayrı test edilmelidir.

---

## 2.1 — Rol kaynağı: `staff_roles` tablosu  ⚠️ en kritik açık

**Şu anki durum:** `/admin` paneli geçerli bir Supabase oturumu görünce rolü
`admin` yapıyor (`src/app/(panel)` / `src/components/...` — `localStorage.ikbal_coach`
varsa `coach`). Yani **dashboard'dan hesap açabilen herkes yönetici**. Kayıt
kapalı olduğu için pratik risk düşük ama yetki tamamen istemcide.
Ayrıca API tarafında `personeliDogrula` bearer yolunda `STAFF_EMAILS` ortam
değişkenine bakıyor — gerçeklik kaynağı bir ortam değişkeni, veritabanı değil.

**Yapılacak:**
1. SQL: `create table public.staff_roles (user_id uuid primary key references auth.users(id) on delete cascade, email text not null, role text not null check (role in ('admin','yonetici','coach')), created_at timestamptz default now());`
   - RLS açık; `anon`/`authenticated`a hiçbir yetki yok; `select` yalnızca
     `service_role` + `SECURITY DEFINER` fonksiyona.
   - `create or replace function public.staff_role_of(p_user_id uuid) returns text security definer ...`
     (execute yalnızca `service_role`).
2. Web: `staff-session.ts` bearer yolunda `STAFF_EMAILS` yerine
   `supabase.rpc("staff_role_of")` (service-role anahtarıyla) sorgulanır.
   `STAFF_EMAILS` geçiş döneminde yedek olarak kalabilir, sonra silinir.
3. Hesap açma iş akışı: hesaplar dashboard'dan açılır, ardından
   `insert into staff_roles ...` ile rol verilir. Rol vermeyen hesap = sıfır yetki.
4. Panel rolü `localStorage`'dan değil, sunucudan dönen `/api/me` cevabından okunur.

**Test:** rol verilmemiş bir hesapla `/api/requests/decide` → 403; `admin` rolüyle
→ 200; `localStorage`'ta `role:"admin"` yazarak panelde gezinme → API çağrıları patlar.

---

## 2.2 — Kalan istemci yazmalarını API'ye taşımak

Web paneli hâlâ anon/authenticated anahtarıyla şu tablolara yazıyor
(2026-12-01 satır bazlı envanter: docs/YAZMA_ENVANTERI_FAZ2B.md — eski
"`inventory`/`matches`/`attendance`" adlandırmaları yanlıştı; gerçek hedefler
`equipment_stock` + `equipment_logs` + `jersey_sets` + `match_results`,
`attendance`a ise hiçbir yerde yazılmıyor):
`dues`, `trainings`, `equipment_stock`, `equipment_logs`, `jersey_sets`,
`tasks_assignments`, `club_settings`, `activity_logs`, `prayer_sessions`,
`prayer_attendance`, `sponsors`, `match_results`, `players`, `coaches`,
`club_messages`, `match_predictions`.

**Yapılacak (tablo başına küçük PR'lar):**
1. Korunan bir API rotası: `POST /api/admin/<tablo>` → `personeliDogrula(req)` +
   `sinirla` + `createServerSupabaseClient()` (service-role) ile yazma.
   Alan beyaz listesi rotada tutulur; gövde olduğu gibi DB'ye gitmez.
2. İstemci tarafında `supabase.from(...).insert/update/delete` çağrıları
   `fetch("/api/admin/...")` ile değiştirilir.
3. Hepsi taşındığında SQL: `revoke insert, update, delete on <tablo> from anon, authenticated;`
   ve `select` de gerekiyorsa salt-okunur API'ye geçilir.

**Sıra:** önce en tehlikeliler — `player_push_tokens` (Push Token hırsızlığı:
anon anahtarla tüm sporcuların token'ları okunup silinebiliyor → duyuruları
başkasına yönlendirmek mümkün), sonra `dues` (mali veri), `trainings`,
`attendance`, `inventory`, `club_messages`.

`player_push_tokens` için hızlı kazanım: okuma/silme yetkisini `anon`dan almak
ve `push.ts` zaten `/api/send-push` üzerinden gittiği için mobil taraf etkilenmez.

---

## 2.3 — Düz metin PIN yedeğini düşürmek

FAZ 1.1 kimlikleri `player_credentials` / `coach_credentials` tablolarına taşıdı
 ama oralarda hâlâ `player_pin` / `pin` (düz metin) sütunları var; giriş ilk
 Doğrulandığında bcrypt hash'i kendiliğinden üretiyor (self-heal).

**Yapılacak:**
1. SQL: hash'i olmayan kayıt kalmadı mı diye say —
   `select count(*) from player_credentials where nullif(trim(coalesce(pin_hash,'')),'') is null;`
   `select count(*) from coach_credentials  where nullif(trim(coalesce(pin_hash,'')),'') is null;`
2. Hash'e sahip satırlar için `player_pin` / `pin` doluysa NULL'la.
3. Kod tarafında düz-metin dallanmayı (`elsif pl is not null and pl = p_pin`) kaldır.
4. Son olarak `alter table player_credentials drop column player_pin;`
   `alter table coach_credentials drop column pin;`

**Ön koşul:** herkes en az bir kez yeni sistemle giriş yapmış olmalı. Aksi halde
o kişi kilitlenir — bu yüzden öncesinde duyuru yapılıp tüm sporcu/antrenörlerin
girmesi beklenir; gerekirse `admin_reset_*_rpc` ile yeni PIN verilir.

---

## 2.4 — PII erişimini daraltmak

`parent_phone`, `birth_date`, `tff_kisi_id`, `license_no`, `bound_device_id`
hâlâ anonim anahtarla okunabiliyor. PIN artık telefondan türetilmediği için
(acil) sızıntı zinciri kırıldı, ama KVKK açısından bu veriler açık kalıyor.

**Yapılacak:** 2.2 bittiğinde panel verisi API'den geldiği için
`revoke select on public.players from anon;` + `grant select (id, player_code,
full_name, age_group, position, jersey_number, photo_url, ...)` (kadro ekranının
gerçekten ihtiyaç duyduğu kolonlar) verilir. **Dikkat:** FAZ 1'de ölçülen
`select=*` → 42501 tuzağı burada geri gelir; önce kamuya açık tüm okumaları
`select("*")` yerine açık kolon listesine çevirmek gerekir. Kontrol:
`grep -rn 'select("\*")' src/components` sıfıra inmeden bu adımı almayın.

---

## 2.5 — Rate limit ve middleware

1. **Kalıcı sayaç:** `src/lib/rate-limit.ts` bellek içi `Map` kullanıyor;
   serverless'ta her Lambda ayrı sayar → PIN brute-force koruması sembolik.
   Upstash Redis (veya Vercel KV) ile `INCR` + `EXPIRE` tabanlı sayaç.
2. **Hesap kilitleme:** aynı `code` için 5 hatalı denemeden sonra 15 dk kilit
   (SQL tarafında `player_credentials.failed_attempts/locked_until` + RPC içinde kontrol).
3. **`middleware.ts`:** `/yonetim`, `/admin`, `/panel` rotalarında staff çerezi /
   Bearer yoksa sayfayı render etmeden 401'e yönlendir. Bugün panel HTML'i
   herkese indiriliyor, veri çekilmiyor olsa da keşif yüzeyi gereksiz.
4. **SSRF:** `/api/sync-corumfit-matches` gelen `url`'i sunucudan çekiyor;
   yalnızca `corumfit.com` alt alan adlarına izin veren sabit bir liste.
5. **Güvenlik başlıkları:** `next.config` `headers()` ile `X-Content-Type-Options`,
   `Referrer-Policy`, `X-Frame-Options: DENY`, `Permissions-Policy`.

---

## 2.6 — Operasyon / gözlemlenebilirlik

1. **Başarısız giriş logu:** `verify_pin_login_rpc` içine `login_attempts`
   tablosuna kayıt (kod, ip yok ama zaman+başarısızlık) → brute-force görünür olur.
   Yazma yetkisi yalnızca definer fonksiyonda.
2. **Supabase logları:** Dashboard → Logs; anon anahtarla anormal okuma
   (ör. `players?select=*` taramaları) için uyarı.
3. `npm audit` + `npx expo install --check` (henüz hiç çalıştırılmadı).
4. Keystore tek kopya: şifreli yedek + Play Console parmak izi karşılaştırması.
5. `CRON_SECRET` Vercel'de kullanılmıyor → sil.

---

## 2.0 — Çalışma kuralları (bu iki günde yanılan varsayımlardan)

1. **Her SQL öncesi bağımlılık envanteri çıkar.** FAZ 1.1'de `drop column`,
   PIN hash'leyen tetikleyiciler yüzünden üç denemede ancak çalıştı
   (`trg_players_hash_pin`, `trg_hash_player_pin`, `trg_coaches_hash_pin`,
   `trg_hash_coach_pin`). Repo'da tablo tanımları yok (şema migration dışında
   oluşturulmuş), yani şemayı tek gerçek kaynağı olan Postgres'ten okumak şart:
   ```sql
   select tgname, tgrelid::regclass from pg_trigger where not tgisinternal;
   ```
2. **Kolon yetkisiyle gizleme yapılmaz.** Postgres'te yetkiler toplamdır;
   PostgREST `select=*`ı daraltmaz → FAZ 1 kadro ekranlarını kırdı. Gizlemenin
   tek yolu kolonu tablodan taşımak (FAZ 1.1) veya view.
3. **Hata yutulmaz.** `/api/membership-request` gerçek Postgres hatasını
   loglamadan jenerik 500'e çeviriyordu; Vercel'de tek satır log yoktu ve hata
   bu yüzden uzun süre "gizemli 500" olarak kaldı. Tüm API rotalarında
   `console.error({kod, mesaj, detay})` zorunlu (PII/payload loglanmaz).
4. **Durum sabitleri tek yerden.** Form `status:'yeni'` yazıyordu, panel
   `isPendingStatus` ile `'bekliyor'` arıyor → kayıt olsa bile görünmezdi.
   `MEMBERSHIP_STATUS` dışına çıkılmayacak.
5. **Vercel `env ls` önizlemesi yanıltıcı** (şifreli formu basıyor) ve
   `client.ts`'deki sabit yedek URL, bozuk `NEXT_PUBLIC_*` değerini tarayıcıda
   maskeliyor. Sunucu rotaları ölür, site "çalışıyor" görünür.
6. **Jenerik 502 de hata yutmaktır.** Ödül talebi `claim_prediction_reward_rpc`
   içinde patlıyor, uç sadece "Ödül aktarılamadı." dönüyordu; SQLSTATE olmadan
   hata ayırt edilemedi. Kural: RPC/Postgres hatasında `kod` alanına SQLSTATE
   yaz (`rpc_failed:42846` gibi) ve tam mesajı sunucu günlüğüne bırak. Yalnızca
   kendi `raise` mesajlarımız (P0001) kullanıcıya aynen gösterilir — diğer
   mesajlar şema adı taşıyabilir.
7. **Çalıştırılmış migration yeniden yazılmaz.** Üzerine düzeltme dosyası
   konur (`20261201200000_...`) ve eski dosyanın başına "YENİDEN ÇALIŞTIRMAYIN"
   notu bırakılır. İmza değişiyorsa eski imza `drop function if exists` ile
   temizlenir; aksi halde iki overload birlikte kalır.
8. **Postgres tip tuzakları (bu projede yaşayanlar):** `jsonb::text[]` her
   sürümde yok (42846) — JSONB uçtan uca taş; `uuid = text` yok (42883) —
   şema sabit değilse `::text` ile karşılaştır; `jsonb ->> 'k'` skaler
   elemanda patlar (22420) — önce `jsonb_typeof`. Her SQL'den önce:
   `select table_name,column_name,data_type,udt_name from information_schema.columns
      where table_schema='public' and table_name in (...)` (bkz. `docs/tani_odul_502.sql`).

---

## 2.7 — FAZ 2B uygulama sırası (canlıda uygulandıkça güncellenir)

| Sıra | İş | Durum |
|---|---|---|
| 1 | Sporcu yazmaları → `/api/player/record`, puanlama → SQL (`claim_prediction_reward_rpc`) | ✅ canlıda doğrulandı (ödül `skill_points`'e işlendi) |
| 1b | Puanlama RPC sağlamlaştırma (`20261201200000`) | ✅ çalıştırıldı |
| 2 | Push token kaydı → `/api/push/register` + mobil `push.ts` | kod hazır; **yazma yetkileri henüz kapanmadı (aşağıya bakın)** |
| 3 | Panel yazmaları → `/api/admin/record`: envanter + kolon beyaz listesi şemayla hizalandı (YAZMA_ENVANTERI_FAZ2B.md; club_settings artık `filtre.key`, `month_label` tetikleyiciye devredildi, `status` tablo bazına indi). Taşıma notları: `match_results` upsert(onConflict match_id) özel yolu ister, `players.bound_device_id` → RPC, `dues/trainings.created_by` → sunucu yazar, `coaches.pin` KANIT'ta | UI taşıması (web 71 + mobil 5 nokta) bekliyor |
| 4 | `select("*")` (49 yer) → açık kolon listesi; PII `SELECT` daraltması | bekliyor |
| 5 | `staff_roles` + `/api/me` (panel rolü `localStorage`'dan çıkar) | bekliyor |

### SIRA 2 sonrası çalıştırılacak — ŞİMDİ KOŞMAYIN

`/api/push/register` devrede ama eski AAB kurulumları hâlâ doğrudan yazıyor.
Yetki ancak **yeni AAB Play'de yayılıp eski sürüm oranı düştükten sonra**
kapatılmalı, yoksa o cihazların bildirim kaydı sessizce bozulur.

Ön koşullar (hepsi doğrulanmadan çalıştırılmayacak):
1. Yeni AAB sürüm numarası Play'de yayında ve aktif kullanıcıların çoğu güncel.
2. Sunucu günlüğünde `push/register` kayıtları en az birkaç gün görülüyor
   (`push/register` satırları; hata kodu `write_failed:*` içermiyor).
3. `docs/tani_odul_502.sql` tarzı bir sayımla token tablolarının satır sayısı
   güncel (dondurulmuş token yığını cleanup'ı için `club-push.ts` zaten
   geçersiz token'ları siliyor).

```sql
-- YENİ AAB YAYILDIKTAN SONRA:
-- revoke insert, update, delete on public.player_push_tokens from anon, authenticated;
-- revoke insert, update, delete on public.admin_push_tokens  from anon, authenticated;
-- SELECT zaten FAZ 2A'da kapatıldı; service_role yetkisi 20261201180000'de.
-- Kontrol (anon yazma 401/403 vermeli):
--   curl -X POST "$SUPABASE_URL/rest/v1/player_push_tokens" \
--        -H "apikey: $ANON" -H "Content-Type: application/json" \
--        -d '{"expo_push_token":"ExponentPushToken[test]","player_id":"00000000-0000-0000-0000-000000000000"}'
```

Aynı kural SIRA 3 için de geçerli: panel yazmalarının `INSERT/UPDATE/DELETE`
yetkisi, web paneli `/api/admin/record`a tamamen taşınmadan kapanmaz.

---

## Test listesi (her fazdan sonra)

| # | Kontrol | Beklenen |
|---|---|---|
| 1 | `GET /rest/v1/players?select=*` (anon) | 200, PIN/hash kolonu YOK |
| 2 | `GET /rest/v1/player_credentials?select=*` (anon) | 401 |
| 3 | Yanlış PIN ile 6 deneme | 6.'da kilit / 429 |
| 4 | Sporcu girişi (doğru) | `ok:true`, `player_pin` alanı YOK |
| 5 | Antrenör girişi | `staffSession` döner, sonraki çağrılarda `x-staff-session` kabul |
| 6 | Yönetici işlemi Bearer ile | `staff_roles` kaydı varsa 200, yoksa 403 |
| 7 | `/api/requests/decide` kimliksiz | 401 |
| 8 | `/api/send-push` kimliksiz | 401 |
| 9 | AAB: sporcu + antrenör girişi, duyuru gönderme, talep onayı | uçtan uca çalışır |
| 10 | Sonuçlanmış tahminde "Ödülü Al" | `skill_points` sunucuda artar, `reward_claimed=true`, ekranda aktarılan puan |
| 11 | Aynı tahminde ikinci kez "Ödülü Al" | 409 `already_claimed`, puan DEĞİŞMEZ |
| 12 | SQL düzeltmesinden sonra `docs/tani_odul_502.sql` | "resolve HATA" satırı YOK; `resolve OK` |
| 13 | `POST /api/push/register` kimlik olmadan | 401 `session_missing` |
| 14 | `POST /api/push/register` bozuk token ile | 400 `bad_token` |
| 15 | Aynı IP ile 30+ deneme | 429 + `Retry-After` |
| 16 | AAB: sporcu girişi → duyuru alır; çıkış → bir daha almaz | `player_push_tokens` satırı açılıp kapanır |
| 17 | AAB: antrenör girişi → duyuruyu personel olarak da alır | `admin_push_tokens` satırı açılır — tabloda `owner_name` KOLONU YOK (yalnız id, expo_push_token, updated_at); kayıt token anahtarıyladır |
