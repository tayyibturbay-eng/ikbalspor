# Çorum İkbalspor Web — Tasarım Dili

Güncelleme: 29.12.2026 (18.12 kararları korunur) · Kaynaklar: `src/app/globals.css` (token + k-* sözlüğü), `src/lib/motion.ts`, `src/lib/mac-metni.ts`, `src/components/ikbal/*`.
Bu belge kalıcı görsel kararların evidir; koda geçirmeden önce buraya bakılır.

## 1. Renk — iki tema, tek iskelet

Marka: lacivert `#02274c`, kırmızı `#a60514`, kehribar `#fbbf24` / altın `#f59e0b`.

**Kural: tema rengi asla hardcoded hex değildir; semantik değişkendir.**

```css
--bg-canvas / --bg-surface / --bg-subtle        /* yüzey üçlüsü */
--text-primary / --text-secondary / --text-muted /* metin üçlüsü */
--border-subtle / --border-strong                /* çizgi ikilisi */
--status-{danger,success,warning,info}-{text,bg} /* durum çiftleri */
--brand-navy / --brand-red / --brand-amber       /* marka (iki temada da sabit) */
--brand-red-text                                  /* kırmızı METİN — koyu temada #fda4af */
```
Kırmızı yazı daima `--brand-red-text` taşır; `--brand-red` yalnız zemin/ikon/çizgi içindir (#a60514 koyu temada ~2.3:1'e düşer).

- Koyu tema `html.dark` **veya** `html[data-theme="dark"]` ile açılır (Navbar/ThemeSwitch sözleşmesi, `ikbalspor_theme` localStorage anahtarı, FOUC önleme script'i `(genel)/layout.tsx` içinde).
- Renkli yüzey üstünde ikincil metin o yüzeyin tonundan boyanır (sahada `emerald-100`, sahnede `slate-300`); gri asla.
- Her yeni renk koyu + açık temada ≥4.5:1 (gövde) / ≥3:1 (büyük yazı) geçmek zorunda.
- İstisna — iki temada da daima koyu kalan "gerçek dünya yüzeyleri": `k-sahne` hero, çim taktik sahası, hero üstü skorboard. Üzerlerinde beyaz metin kalıcıdır.

## 2. Tipografi

- Arayüz: **Plus Jakarta Sans** (`--font-club-sans`, 400–800).
- Display/skor: **Anton** (`--font-club-display`) — yalnız `k-buyukyazi` ile: skorboard rakamları, wordmark. Başlık metninde kullanılmaz. İstisna (18.12 kaydı): hero ve kapanış bandının poster ölçekli sezon başlıkları wordmark sayılır — orada Anton serbesttir.

| Desen | Sınıf | Ne zaman |
|---|---|---|
| Poster başlık | `k-posta text-3xl sm:text-5xl` (hero), `text-xl` (panel) | Sayfa/section başlığı |
| Eyebrow | `k-koz` (11px, 0.16em, uppercase, nokta işaretli) | Küçük etiket, alan label |
| Gövde | `k-govde text-giris` | Açıklama paragrafı |
| Rakam | `k-sayi` (tabular-nums) | Her sayı: kontenjan, skor, sayaç |

Başlıklarda negatif takip (`letter-spacing: -0.025em…-0.028em`); Türkçe karakterler için `latin-ext` subset zorunlu.

## 3. Boşluk ve derinlik

4px ızgara. Grup içi `gap-1…2`, grup arası `gap-3…4`, kart içi `p-4 sm:p-5` (büyük panel `p-5 sm:p-6`), section arası `space-y-5…6`.
Gölge ikili katman taşır: ince temasal (`0 1px 2px`) + yumuşak kalkış (`0 12px 32px -24px` → `--lift-shadow`). Sıfır ofsetli renkli hâle yalnız dekorasyondur.
İç içe kart yok: `k-artik` içinde satırlar `k-kilcık`, çipler sade zemin; kart yüzeyi bir kez kullanılır.
Yuvarlatılmış kutuda tek kenar şeridi (`border-l-4`) kullanılmaz — tam çerçeve, ton veya etiketle vurgu verilir.

**Zemin dili (29.12):** Kanvas düz renk değildir — `body` üstten lacivert vinyet + `--zemin-cizgi` biçme çizgisi taşır (alfa ≤%3, hissedilir görülmez). Panel kabukları (`/admin`, `/sporcu` kökleri + iskeletleri + AdminLogin) aynı dili `k-panel-zemin` ile taşır. Sahne yüzeylerine opt-in `k-santra-doku` eklenir: santra çemberi + iç çember + santra noktası + orta çizgi, mask ile soldan söner — hero'nun boş sağ yarısını çim okur. `k-sahne`'nin kırmızı gözü marka kırmızısına (`a60514`) çekildi; eski gül kırmızısı lacivertle mor okunuyordu.
**Vurgu kalıbı (29.12):** Form açıcı kartlar (`SEKMELİ FORM`) `k-artik--cagri` taşır — tam kırmızı çerçeve + köşeden ton; `border-l-4` şeridi DESIGN.md §3 ihlali olarak kaldırıldı.
**Odak (29.12):** Odak halkası öğenin kendi radius'unu izler (kuralda `border-radius:4px` yoktu gibi davranır — eski kural yuvarlak köşeyi odakta kareliyordu, kaldırıldı). Sahne üstündeki kontrollerin halkası kehribardır (kırmızı zeminde kırmızı halka görünmez).

## 4. Bileşen kalıpları (k-* sözlüğü)

- `k-artik` — temel kart; `k-kart` — hover'da 3px kalkan etkileşimli yüzey.
- `k-buton` + `--lacivert | --kirmizi | --hayalet` — aktifken `scale(0.985)`, hover'da ışık huzmesi (k-suvar).
- `k-alan` — girdi/select; focus'ta 3px `--brand-navy-soft` halka.
- `k-etiket` + `--lacivert|--kirmizi|--basari|--uyari|--tehlike|--bilgi` — rozet ailesi (durum, kontenjan, "Sahada/Yedek").
- `k-kilcık` — listeleme satırı (hover'da zemin boyaması + 4px içerik kayması).
- `k-sahne` (+`k-nefes`, `k-cam--marka`) — lacivert sahne hero; `k-perde` — maskeli başlık açılışı; `k-iskelet` — parıltılı yükleme; `k-cizgi` — tel ayraç.
- 29.12 eklentiler: `k-santra-doku` — sahne üstü tel santra dokusu (hero, SayfaBasligi, kapanış bandı, widget önizleme sahnesi); `k-panel-zemin` — panel kabuk zemini (yıkama + biçme çizgisi); `k-artik--cagri` — form açıcı kart vurgusu (tam çerçeve + ton).
- **Segment** (Fikstur deseni): aktif = `bg-[var(--brand-red)] text-white`; pasif = `bg-[var(--bg-subtle)] border-[var(--border-subtle)]`; ortak: `px-3.5 py-1.5 rounded-xl text-xs font-extrabold` + `aria-pressed`.
- **Forma madalyonu + slot** (Kadro Kur): mevki kodu dört renktir ve her yüzeyde aynı kalır — Kaleci kehribar, Defans lacivert/beyaz, Orta Saha zümürüt, Forvet kırmızı. Boş slot = kesikli çerçeve + kısa kod (`KL/DF/OS/FV`); dolu slot = lacivert forma kartı + yuvarlak numara madalyonu (`k-sayi`, Anton yok — UI ağırlığı). Sürüklemede eş mevki kehribar parlar, yabancı mevki kurumsal kırmızı; düşene kadar slot `scale(1.06)` ile bekler.

- **Eski görünüm kararı (18.12 akşam, sahip onayı):** ana sayfa `eski-hal-2026-12-17` (a909557) kompozisyonuna döndü — rozet çipi + cam kulüp kartlı hero, `KayitBandi` marquee'leri (hero altı + footer), Sayaç'lı rakamlar bandı, 01–04 numaralı "Neden İkbal" kartları, `k-nefes` glow gözleri, `k-sarkac` arma salınımı ve "AŞAĞI KAYDIR" oku. Skorboard denemesi (`MacGunuSkorboardu`) kaldırıldı.
- **Sahip onaylı istisna:** hero ve kapanış bandının ALTINDA tam genişlik kırmızı şerit (`border-b-4 border-[var(--brand-red)]`) marka imzasıdır ve kalıcıdır; §3'teki tek-kenar-şeridi yasağı İÇ İÇE kartlar ve serbest hem'ler içindir, bu iki bant dışındadır.
- **k-scroll-ilerleme**: üstte 3px scroll ilerleme çubuğu — saf CSS `animation-timeline: scroll()` (JS/framer YOK; desteklemeyen tarayıcıda görünmez, reduced-motion'da kapalı). Eski `KaydirmaCubugu`nun (framer) yerini aldı; framer layout bundle'ına dönmez.
- **Maç kodu/verisi**: `lib/mac-metni.ts` ortak sözlük — `kisaKod` (tr-TR küçük harf; `/i` bayrağı "İ" ile "i"yi eşleştirmez, `toLocaleLowerCase("tr-TR")` şart), `sahaAdiMi` ("Belirtilmedi" saha adı değildir → "Çorum Saha"), `bayHaftaMi`. Ana sayfa ve Fikstür aynı sözlüğü kullanır.

İkon seti yok: inline SVG, tek çizgi sözleşmesi — `strokeWidth 2.2`, `strokeLinecap/Join: round`, `aria-hidden`. Emoji/Unicode glif ikon değildir.

## 5. Hareket

Tek kaynak `src/lib/motion.ts` — oraya ekleme yapmadan easing/spring uydurulmaz.

```ts
EASE = { yumusak [.32,.72,0,1], posta [.16,1,.3,1], veda [.4,0,.2,1], manyetik }
SPRING = { yumusak 220/26, keskin 360/32, yay 420/26 }
```

| İş | Süre/yay |
|---|---|
| Basma/hover geri bildirimi | ≤160ms veya `SPRING.keskin` |
| Chip/banner giriş-çıkışı, slot seçimi | ≤180ms, `EASE.yumusak` |
| Sürükleme konukluğu, yerleşme pop'u | `SPRING.yay` / `SPRING.keskin` |
| Vitrin açılışı | 450–650ms `EASE.posta` (tek seferlik) |

Kurallar: yalnız `transform`/`opacity`/renk animasyonu (genişlik yerine `scaleX` + `origin-left`). Asla `scale(0)`'dan başlamaz — `0.9…0.94` + opacity. Çıkış girişten kısa. Sık görülen efekt yok; ekran başına tek "imzalı an" (Kadro Kur'da skorboard projektörü). Her transform animasyonu `useReducedMotion` (`azaltilmis ? undefined/false : …`) dalı taşır; CSS tarafında `prefers-reduced-motion` dalları `globals.css`'tedir (`k-nefes`, `k-perde`, `k-kayit-iz` → `animation:none`). Hover tabanlı durumlar mümkünse `@media (hover:hover)` arkasında.

## 6. Ekran reçetesi (yeni sayfada sıra)

1. `SayfaBasligi` (k-sahne hero) + sağda o ekranın canlı göstergesi varsa skorboard.
2. Konsol: `Vitrin` içinde tek `k-artik` şerit — seçimler `k-alan`, canlı sayıallar `k-etiket`.
3. Kahraman yüzey (bu ekranda çim saha), altında ikincil bölge (kulübe), sağda havuz `k-kilcık`.
4. Durum bildirimleri status tokenleriyle; boş durumlar bağlama özgü tek cümle + CTA (şablon "Henüz…" değil).

## 7. Mühendislik kuraları

- `next/dynamic` seçenekleri **satır içi nesne literal** (değişkene alınırsa Turbopack kırılır).
- `card-tiers.ts`, `ikbal-mac.ts`, `puan-durumu.ts`, `aidat.ts` byte-identical çiftlerdir: okunur, yazılmaz.
- Tema anahtarı `ikbalspor_theme`; kimlik anahtarı `ikbal_logged_player_id`; oturum olayı `ikbal-auth-changed`.
- Ortak hero bileşeni `SayfaBasligi` ekran özelinde fork'lanmaz; özel içerik `sagIcerik` slotundan verilir.
