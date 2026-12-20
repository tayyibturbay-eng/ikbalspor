# Güvenlik Sertleştirmesi — Uygulama Sırası

Bu dosya 2026-12-01 güvenlik çalışmasının çalışma sırasını ve doğrulamasını tutar.
Kod tarafı **bilerek başarısız olacak** şekilde yazıldı: aşağıdaki adımlar
yapılmadan giriş / duyuru / talep onayı çalışmaz, güvensiz eski akışa dönmez.

## 1. Supabase SQL (FAZ 1) — önce bu çalıştırılmalı

Supabase Dashboard → SQL Editor → `supabase/migrations/20261201120000_guvenlik_faz1.sql`
içeriğini yapıştırıp çalıştır.

Ne yapıyor:
- `pgcrypto` eklentisini kurar (şu an eksik; bu yüzden `crypt()` çağrıları `42883` hatası veriyordu).
- `verify_pin_login_rpc(p_code, p_pin, p_role, p_device_id)` — giriş doğrulamasının tek kapısı.
  Eski fonksiyon `(p_code, p_pin, p_role)` imzalıydı, kod `(p_code, p_pin, p_device_id)` gönderiyordu;
  bu uyumsuzluk her girişi düz-metin yedeğe düşürüyordu.
- `update_player_pin_rpc`, `admin_reset_player_pin_rpc`, `admin_reset_coach_pin_rpc`.
- Kimlik bilgisi kolonlarının (**players.player_pin / pin_hash / pin_changed**,
  **coaches.pin / pin_hash**) okuma **ve yazma** yetkisini `anon` + `authenticated`dan geri alır.
- Cihaz kilidini veritabanına taşır: bağlı cihaz varsa ve cihaz kimliği gönderilmezse giriş reddedilir
  (eskiden `deviceId` alanını çıkarmak kilidi tamamen devre dışı bırakıyordu).

Doğrulama:
```sql
select extensions.crypt('123', extensions.gen_salt('bf'));         -- hash üretmeli
select public.verify_pin_login_rpc('IKB-101', '<gerçek-pin>', 'player');  -- {"ok": true, ...}
```
Publishable anahtarla (artık hata beklenir):
```
GET /rest/v1/players?select=player_pin   → 400/404 (kolon yok/erişilemez)
GET /rest/v1/players?select=player_code  → 200 (açık kolonlar çalışmaya devam)
```

## 2. Vercel ortam değişkenleri

| Değişken | Durum | Neden |
|---|---|---|
| `SESSION_SECRET` | **ZORUNLU** (≥16 karakter) | Eksikse personel oturumu üretilemez (kod artık üretimde throw ediyor). Eskiden herkese açık anon anahtardan türetiliyor, bu yüzden sahte "admin" çerezi üretilebiliyordu. `openssl rand -base64 48` |
| `STAFF_EMAILS` | **ZORUNLU** (yönetici kullanacaksa) | Bearer ile gelen Supabase kullanıcısının personel olduğunu kanıtlaması gerekir. Virgülle ayrılmış e-posta listesi. Eskiden geçerli HER hesap personeldi. |
| `SUPABASE_SERVICE_ROLE_KEY` | **ZORUNLU** | `/api/requests/decide` ve `/api/send-push`, talep/onay ve duyuru işlemlerinde anon yazma yetkileri geri alındığı için service-role ile yazar. Asla `NEXT_PUBLIC_` ile işaretlenmez; istemci paketine girmemeli. |
| `CRON_SECRET` | Kullanılmıyor | Kodda hiç okunmuyor — silinebilir. |

## 3. Deploy sonrası elle kontrol edilecekler

1. **Supabase Auth → Sign Ins / Sign Ups**: kayıt AKIKSA kapatın. Panelde "her giriş yapan
   yöneticidir" varsayımı olduğu için açık kayıt = yönetici üretmek demektir.
   (Kod tarafında `signUp` çağrısı yok; hesaplar dashboard'dan açılmalı.)
2. **Rate limit**: `src/lib/rate-limit.ts` bellek içi `Map` kullanır; serverless'ta her Lambda
   kendi sayacını tutar → PIN brute-force sınırı pratikte zayıf. Kalıcı solution: Upstash/Redis.
3. **`/api/sync-corumfit-matches`** gelen `url`'i sunucudan çeker (SSRF). Corumfit alan adı
   dışına kapalı bir izin listesi ekleyin.
4. **Yönetici rol kaynağı yok**: `/admin` sayfası geçerli bir Supabase oturumu gördüğünde
   rolü `admin` yapıyor, `localStorage.ikbal_coach` varsa `coach`. Gerçek yetki FAZ 2'de
   rol tablosu + RLS ile verilmeli.

## 4. FAZ 2 (SQL dosyasının sonunda yorumlu)

Kod hazır olduğunda sırayla:
1. `player_push_tokens` okuma/silme yetkisini `anon`dan al (push artık `/api/send-push` üzerinden).
2. `membership_requests` update/delete yetkisini `anon`dan al (onay artık `/api/requests/decide`).
3. Varsayılan PIN kuralını (veli telefonunun son 4 hanesi) tamamen kaldır, herkes PIN'ini değiştirsin,
   sonra `parent_phone` / `birth_date` erişimini de daralt.
4. Herkes hash ile giriş yapınca `players.player_pin` ve `coaches.pin` kolonlarını düşür.
5. Rol tablosu (`staff_roles`) kur; `admin_reset_*` RPC'lerini ve RLS'i ona bağla.
6. Web paneli hâlâ birçok tabloya anon anahtarla yazıyor (eğitim, aidat, envanter, yoklama).
   Kalıcı çözüm: bu işlemleri `personeliDogrula` ile korunan API rotalarına taşımak.

## 20.12 — Kalıcı hız sayacı (Upstash) + hesap kilidi

**Ne değişti (FAZ 2 §2.5.1 / §2.5.2 / §2.6.1):**
- **Kalıcı sayaç:** `src/lib/rate-limit.ts` bellek içi `Map` kullanmaya devam eder
  (bazı route'lar onu çağırır), ama PIN brute-force'un dayandığı `pin-login` ve
  cron'u koruyan `mac-yedek` artık `src/lib/rate-limit-upstash.ts` içindeki
  `sureliSinir(anahtar, limit, pencereSaniye)` helper'ını kullanır. Env varsa sayaç
  Upstash Redis'te durur → tüm Lambda örnekleri TEK sayacı görür (eskiden her Lambda
  ayrı sayıyordu, sınır sembolikti).
  - `pin-login`: aynı limitler korundu — kod+IP başına **8 / 15 dk**, IP başına **40 / saat** (sporcu ve antrenör ayrı kovalar).
  - `mac-yedek`: ek olarak **4 / saat GLOBAL** tavan (IP değil; cron'da kullanıcı IP'si yok) — CRON_SECRET'e savunma derinliği.
- **Hesap kilidi (§2.5.2):** `player_credentials` ve `coach_credentials` tablolarına
  `failed_attempts` (int, default 0) ve `locked_until` (timestamptz) eklendi. Aynı
  hesap üst üste **5 hatalı** denemeden sonra **15 dk** girişe kapanır; **başarılı
  girişte sayaç sıfırlanır**. Kilitli hesap doğru PIN girse bile reddedilir; yanıt
  `wrong_pin` kod ailesinde kalır (mesaj: "Çok fazla deneme — 15 dk bekleyin") —
  mobil istemciler bozulmaz. Zorlama `/api/auth/pin-login` route'undadır (service-role).
- **Giriş denemesi kaydı (§2.6.1):** her deneme (başarılı + hatalı) `login_attempts`
  tablosuna yazılır (`ts, rol, hedef, ip, ok`). Bu tablo **RLS AÇIK + POLİTİKA BİLEREK
  YOK** → yalnız service role (sunucu) okur/yazar; istemci erişemez.

**Çalıştırılması ŞART olan SQL:**
`supabase/migrations/20261220150000_hesap_kilidi.sql` Supabase SQL panelinde
çalıştırılmalı. İdempotenttir ("add column if not exists" + "create table if not
exists"), HER ZAMAN güvenle tekrar koşar. Kod tarafı kolonları bulamazsa giriş
yine çalışır (fail-open), yani deploy ile SQL arasındaki sıraya gerek yok — ama
kilit ancak SQL koşulduktan sonra aktifleşir.

**Fail-open / Upstash durumu:** `UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN`
Vercel env'ine (Production) eklenene kadar **middleware de bu helper'lar da fail-open**
çalışır: sayaç bellek içi `sinirla`ya düşer (bugünkü zayıf davranış sürer), Upstash'a
ulaşılamazsa yine bellek içine düşer ve **asla kullanıcıyı kilitlemez / throw etmez**.
Vercel'de iki değişken tanımlanınca kalıcı sayaç kendiliğinden etkinleşir; ayrıca
middleware de (zaten Upstash tabanlı) oturum/IP kovalarını kalıcı saymaya devam eder.
`.env.example` iki değişkeni ve fail-open notunu içerir.
