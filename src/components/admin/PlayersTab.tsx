"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { createClient } from "@/lib/supabase/client";
import { AGE_GROUPS, POSITIONS, Player, UserRole } from "@/types/club";
import { useOnay } from "@/components/ui/OnayDialog";
import { EASE, SPRING } from "@/lib/motion";
import {
  calcAgeGroupFromBirthDate,
  defaultPinFromPhone,
  getDuplicatePlayerKeys,
  getPlayerWarnings,
} from "@/lib/club-utils";
import { seciliKategori } from "@/lib/age-groups";

const supabase = createClient();

/**
 * K1: Yetkili /api/* çağrıları için kimlik başlıkları (AttendanceReport deseni).
 * Antrenörler HttpOnly `ikbal_staff` çerezini tarayıcı otomatik gönderir;
 * Supabase Auth ile giriş yapan yönetici için access token Bearer eklenir.
 */
async function personelBasliklari(): Promise<Record<string, string>> {
  const basliklar: Record<string, string> = { "Content-Type": "application/json" };
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (token) basliklar.Authorization = `Bearer ${token}`;
  return basliklar;
}

/**
 * K1: FAZ 2 — tarayıcıdan doğrudan Supabase yazmaları /api/admin/record
 * tek kapısına taşındı (kanonik desen: AttendanceReport.tsx). Okumalar anon
 * kalır; insert/update/delete yalnız bu yardımcidan geçer.
 */
async function adminYaz(params: {
  table: string;
  islem: "insert" | "update" | "delete";
  veri?: Record<string, unknown>;
  filtre?: Record<string, unknown>;
}): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch("/api/admin/record", {
      method: "POST",
      headers: await personelBasliklari(),
      body: JSON.stringify(params),
    });
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      error?: string;
    } | null;
    if (!res.ok || !data?.ok) {
      return { ok: false, error: data?.error || `İşlem tamamlanamadı (HTTP ${res.status}).` };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: "Sunucuya ulaşılamadı. Bağlantınızı kontrol edin." };
  }
}

/**
 * K2: adminYaz'ın OKUMA kardeşi. FAZ 2 (20261220190000) players tablosuna
 * anon/authenticated SELECT'i kapattığında tam satır (PII'li) kadro okuması
 * YALNIZ GET /api/admin/players üzerinden yapılır (service_role; yanıt:
 * { ok, veriler: tam satırlar — birth_date, parent_phone, license_no,
 * bound_device_id dâhil — toplam }). PII'siz liste gereken yerler view
 * players_halka'yı doğrudan okur; bu yardımcı yalnız PII/tam satır ihtiyacı
 * içindir. Parametreler ucun sözleşmesiyle birebir: q (full_name/player_code/
 * license_no/age_group/secondary_age_group araması), id (tek satır — cihaz
 * kilidi), yas_grubu (age_group VEYA secondary_age_group eşitliği).
 * Bu sekmede kadro listesinin KENDİSİ admin kabuğunun (admin/page.tsx) prop
 * akışıyla gelir; buradaki tek tüketim eklemesi sonrası satır geri okumasıdır.
 */
async function adminOku(params: {
  q?: string;
  id?: string;
  yasGrubu?: string;
}): Promise<{
  ok: boolean;
  veriler: Record<string, unknown>[];
  error?: string;
}> {
  try {
    const sp = new URLSearchParams();
    if (params.q) sp.set("q", params.q);
    if (params.id) sp.set("id", params.id);
    if (params.yasGrubu) sp.set("yas_grubu", params.yasGrubu);
    const soru = sp.toString();
    const res = await fetch(`/api/admin/players${soru ? `?${soru}` : ""}`, {
      method: "GET",
      headers: await personelBasliklari(),
    });
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      veriler?: Record<string, unknown>[];
      error?: string;
    } | null;
    if (!res.ok || !data?.ok) {
      return {
        ok: false,
        veriler: [],
        error: data?.error || `İşlem tamamlanamadı (HTTP ${res.status}).`,
      };
    }
    return { ok: true, veriler: Array.isArray(data.veriler) ? data.veriler : [] };
  } catch {
    return {
      ok: false,
      veriler: [],
      error: "Sunucuya ulaşılamadı. Bağlantınızı kontrol edin.",
    };
  }
}

/**
 * K1: CİHAZ KİLİDİ SIFIRLAMA (players.bound_device_id := null). Jenerik
 * /api/admin/record kapısı bu kolonu KANIT_KOLONLAR'da HER yazımda düşürür
 * (beyaz listeye almak "cihaz bağlama" yetkisini de açardı); sıfırlama yalnız
 * bu kolona özel /api/admin/player-device-lock ucundan yapılır.
 */
async function cihazKilidiSifirla(
  playerId: string
): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch("/api/admin/player-device-lock", {
      method: "POST",
      headers: await personelBasliklari(),
      body: JSON.stringify({ player_id: playerId }),
    });
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      error?: string;
    } | null;
    if (!res.ok || !data?.ok) {
      return { ok: false, error: data?.error || `İşlem tamamlanamadı (HTTP ${res.status}).` };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: "Sunucuya ulaşılamadı. Bağlantınızı kontrol edin." };
  }
}

/**
 * PERFORMANS (pencereleme): kadro yüzlerce satıra ulaşınca tablonun tamamı
 * tek seferde DOM'a çiziliyordu. Yalnızca ÇİZİM bu ilk satır sayısıyla
 * sınırlıdır — arama/filtre TAM veri kümesinde çalışmaya devam eder,
 * sayılar da tam sayısı gösterir; "Daha fazla göster" pencereyi büyütür.
 */
const RENDER_LIMIT = 50;

type ExtendedPlayer = Player & {
  skill_points?: number | null;
  secondary_age_group?: string | null;
  representative_group?: string | null;
};

interface PlayersTabProps {
  role: UserRole;
  players: Player[];
  setPlayers: React.Dispatch<React.SetStateAction<Player[]>>;
  onFeedback: (msg: string) => void;
  onLogActivity: (action: string, details: string) => Promise<void>;
  onRefreshPlayers: () => Promise<void>;
  /** URL'deki ?sporcu=<id> derin bağlantısı: bulunca arama kutusuna yazar. */
  initialPlayerId?: string;
  /** KEEP-ALIVE: sekme görünür mü? Gizlenince miktar kartları kapatılır. */
  aktifMi?: boolean;
}

export function PlayersTab({
  role,
  players,
  setPlayers,
  onFeedback,
  onLogActivity,
  onRefreshPlayers,
  initialPlayerId,
  aktifMi = true,
}: PlayersTabProps) {
  const { onay } = useOnay();
  const azaltilmis = useReducedMotion();

  const [addPlayerTabOpen, setAddPlayerTabOpen] = useState(false);
  const [playerSearch, setPlayerSearch] = useState("");
  // ?sporcu=<id> derin bağlantısı: sporcu listede bulunur bulunmaz adı aramaya
  // yazılır; kullanıcının sonraki aramasına dokunulmaz. 19.12 onarımı:
  // keep-alive öncesi "bir kez" bayrağı (boolean ref) doğruydu ama sekme artık
  // unmount edilmediği için Sekme A'ya dönerken ?sporcu=B ile gelinen ikinci
  // derin bağlantı sessizce yutuluyordu. Bayrak artık SON UYGULANAN ID'yi
  // tutar: param değişirse yeniden uygulanır, aynı ID'de kullanıcı araması
  // korunur.
  const derinBaglantiUygulananId = useRef<string | null>(null);
  useEffect(() => {
    if (!initialPlayerId) return;
    if (derinBaglantiUygulananId.current === initialPlayerId) return;
    const hedef = players.find((p) => p.id === initialPlayerId);
    if (hedef) {
      setPlayerSearch(hedef.full_name);
      derinBaglantiUygulananId.current = initialPlayerId;
    }
  }, [initialPlayerId, players]);
  const [selectedGroupFilter, setSelectedGroupFilter] = useState<string>("Tümü");
  // 17.12 düzen: "+" ve "−" artık MİKTAR KARTI açıyor (araç çubuğundaki
  // "Puan Adımı" sayısı ve modaldaki ikinci puan kutusu kaldırıldı — her
  // puan hareketi tek yerden, miktarını kullanarak veriyor).
  const [bonusHedef, setBonusHedef] = useState<ExtendedPlayer | null>(null);
  const [bonusPuan, setBonusPuan] = useState<string>("10");
  const [bonusNot, setBonusNot] = useState("");
  const [bonusGonderiliyor, setBonusGonderiliyor] = useState(false);
  const [eksiHedef, setEksiHedef] = useState<ExtendedPlayer | null>(null);
  const [eksiPuan, setEksiPuan] = useState<string>("5");
  const [eksiYapiliyor, setEksiYapiliyor] = useState(false);
  // KEEP-ALIVE (b): miktar kartları sabit konumlu overlay; sekme `hidden` ile
  // gizlenince perdenin arkasında AÇIK kalmasın — sekmeden ayrılırken kapanır.
  useEffect(() => {
    if (!aktifMi) {
      setBonusHedef(null);
      setEksiHedef(null);
    }
  }, [aktifMi]);
  const [addingPlayer, setAddingPlayer] = useState(false);
  const [savingEdit, setSavingEdit] = useState(false);

  const [newPlayer, setNewPlayer] = useState({
    full_name: "",
    birth_date: "",
    secondary_age_group: "",
    position: "Orta Saha",
    jersey_number: "",
    parent_phone: "",
    player_code: "",
    player_pin: "",
    license_no: "",
  });

  const [editingPlayer, setEditingPlayer] = useState<ExtendedPlayer | null>(
    null
  );
  const [yasGuncelleniyor, setYasGuncelleniyor] = useState(false);

  /**
   * Aktif lig etiketleri: tasks_assignments.age_group distinct ("U17 LİGİ",
   * "SÜPER AMATÖR LİGİ" vb.). TFF motoru bunlara bakarak AKTİF olan en üst
   * kategoriyi seçer. Hata olursa boş dizi döner → motor doğal hesaba düşer.
   */
  async function getirAktifLigEtiketleri(): Promise<string[]> {
    const { data, error } = await supabase
      .from("tasks_assignments")
      .select("age_group")
      .not("age_group", "is", null);
    if (error || !data) return [];
    return Array.from(
      new Set(
        (data as { age_group: string | null }[])
          .map((s) => (s.age_group || "").trim())
          .filter(Boolean)
      )
    );
  }

  /**
   * GEÇMİŞE UYGULAMA — "Yaş Gruplarını Otomatik Güncelle (TFF)":
   * tüm kadro için seciliKategori (uygun kategoriler ∩ aktif ligler, öncelik:
   * en üst aktif U → yetişkin lig) hesaplanır; farklı olanlar toplu güncellenir.
   * Doğum tarihi boş olan sporculara dokunulmaz (motor onları "Minikler" sayar).
   */
  async function topluYasGuncelle() {
    if (yasGuncelleniyor) return;
    setYasGuncelleniyor(true);
    const aktifEtiketler = await getirAktifLigEtiketleri();

    type Degisim = { id: string; ad: string; eski: string; yeni: string };
    const degisimler: Degisim[] = [];
    for (const p of players) {
      if (!p.birth_date) continue;
      const hedef = seciliKategori(p.birth_date, aktifEtiketler);
      if (hedef !== p.age_group) {
        degisimler.push({ id: p.id, ad: p.full_name, eski: p.age_group, yeni: hedef });
      }
    }
    setYasGuncelleniyor(false);

    if (degisimler.length === 0) {
      onFeedback(
        `TFF motoru kontrol edildi (${aktifEtiketler.length} aktif lig etiketi): tüm kadro zaten doğru yaş grubunda — 0 değişiklik.`
      );
      return;
    }
    if (
      !(await onay(
        `${degisimler.length} sporcunun yaş grubu TFF motoruna göre değişecek (aktif ligler: ${
          aktifEtiketler.length > 0 ? aktifEtiketler.join(", ") : "yok — doğal hesap"
        }). Onaylıyor musunuz?`,
        {
          baslik: "Yaş Gruplarını Güncelle (TFF)",
          olumluMetin: "Evet, Güncelle",
        }
      ))
    )
      return;

    setYasGuncelleniyor(true);
    const basarisizlar: string[] = [];
    // K1: /api/admin/record güncellemeyi YALNIZ tek `filtre.id` uuid ile kabul
    // eder — `.in("id", ...)` ile toplu UPDATE kapıda yok. Bu yüzden değişimler
    // sporcuya tek tek gönderilir (eski N+1 düzeltmesinin geri alınması bilinçli
    // ve kapı zorunluluğu). Başarısız sporcu eski davranışla birebir aynı
    // biçimde (`ad: mesaj`) basarisizlar'a yazılır. Uç hız sınırı: 240 yazım
    // /10 dk/IP — çok kalabalık kadrolarda son kalemler hız-sınırı hatasıyla
    // dönebilir ve kullanıcı tekrar deneyebilir.
    for (const d of degisimler) {
      const r = await adminYaz({
        table: "players",
        islem: "update",
        veri: { age_group: d.yeni },
        filtre: { id: d.id },
      });
      if (!r.ok) basarisizlar.push(`${d.ad}: ${r.error || "bilinmeyen hata"}`);
    }
    setYasGuncelleniyor(false);

    // Eski→yeni listesi konsolda da görünsün (denetim izi).
    console.table(
      degisimler.map((d) => ({ sporcu: d.ad, eski: d.eski, yeni: d.yeni }))
    );
    await onRefreshPlayers();

    const basarili = degisimler.length - basarisizlar.length;
    onFeedback(
      basarisizlar.length > 0
        ? `${basarili} sporcunun yaş grubu güncellendi, ${basarisizlar.length} kayıt başarısız: ${basarisizlar[0]}`
        : `${basarili} sporcunun yaş grubu TFF motoruna göre güncellendi.`
    );
    await onLogActivity(
      "Yaş Grubu Toplu Güncelleme (TFF)",
      `${basarili}/${degisimler.length} sporcu güncellendi (aktif ligler: ${
        aktifEtiketler.join(", ") || "yok"
      }) — ${degisimler
        .slice(0, 25)
        .map((d) => `${d.ad}: ${d.eski}→${d.yeni}`)
        .join(", ")}${degisimler.length > 25 ? ` +${degisimler.length - 25} sporcu daha` : ""}`
    );
  }

  const canManageCategories = role === "admin" || role === "coach";
  const tableColSpan =
    role === "admin" ? 7 : canManageCategories ? 6 : 5;

  const duplicateKeys = useMemo(
    () => getDuplicatePlayerKeys(players),
    [players]
  );

  const flaggedPlayersCount = useMemo(
    () =>
      players.filter((p) => getPlayerWarnings(p, duplicateKeys).length > 0)
        .length,
    [players, duplicateKeys]
  );

  const filteredPlayers = useMemo(() => {
    const q = playerSearch.toLowerCase();
    return players.filter((rawP) => {
      const p = rawP as ExtendedPlayer;
      const groupMatch =
        selectedGroupFilter === "Tümü" ||
        p.age_group === selectedGroupFilter ||
        p.secondary_age_group === selectedGroupFilter;
      const searchMatch =
        p.full_name.toLowerCase().includes(q) ||
        (p.player_code || "").toLowerCase().includes(q) ||
        (p.license_no || "").toLowerCase().includes(q) ||
        p.age_group.toLowerCase().includes(q) ||
        (p.secondary_age_group || "").toLowerCase().includes(q);
      return groupMatch && searchMatch;
    });
  }, [players, selectedGroupFilter, playerSearch]);

  const groupedPlayers = useMemo(
    () =>
      AGE_GROUPS.map((g) => ({
        group: g,
        items: filteredPlayers.filter((rawP) => {
          const p = rawP as ExtendedPlayer;
          return p.age_group === g || p.secondary_age_group === g;
        }),
      })).filter((x) => x.items.length > 0),
    [filteredPlayers]
  );

  // Pencereleme durumu: "Daha fazla göster" her tıklamada pencereyi ikiye
  // katlar; arama veya kategori filtresi değişince pencere başa döner.
  const [renderLimit, setRenderLimit] = useState(RENDER_LIMIT);
  useEffect(() => {
    setRenderLimit(RENDER_LIMIT);
  }, [playerSearch, selectedGroupFilter]);

  // groupedPlayers'ı ÇİZİM penceresine indirger. Dönen `toplam` her zaman
  // grubun TAM (filtrelenmiş) sayısıdır — başlıktaki "X Oyuncu" sayıları
  // bu yüzden hiç küçülmez. Tek turluk bütçe gruplar arasında paylaşılır:
  // ilk renderLimit sporcu çizilir, sıradaki grup(lar) butonla açılır.
  const duzenlenenId = editingPlayer?.id;
  const pencerenliGruplar = useMemo(() => {
    let kalan = renderLimit;
    const gruplar: { group: string; items: Player[]; toplam: number }[] = [];
    let cizilen = 0;
    let filtreliToplam = 0;
    for (const g of groupedPlayers) {
      filtreliToplam += g.items.length;
      if (kalan <= 0) continue; // kalan gruplar butonla gün yüzüne çıkar
      let items: Player[] = g.items.slice(0, kalan);
      // Açık düzenleme formu pencere dışında kaldıysa o satırı ayrıca çiz —
      // kullanıcı ortasında formu kaybetmesin.
      if (duzenlenenId && !items.some((x) => x.id === duzenlenenId)) {
        const ek = g.items.find((x) => x.id === duzenlenenId);
        if (ek) items = [...items, ek];
      }
      kalan -= items.length;
      cizilen += items.length;
      gruplar.push({ group: g.group, items, toplam: g.items.length });
    }
    return { gruplar, gizli: Math.max(0, filtreliToplam - cizilen) };
  }, [groupedPlayers, renderLimit, duzenlenenId]);

  function openPlayerEditor(p: ExtendedPlayer) {
    if (editingPlayer?.id === p.id) {
      setEditingPlayer(null);
      return;
    }
    setEditingPlayer({ ...p });
  }

  /**
   * SPORCU PIN YAZIMI (19.12 güvenlik denetimi Y1 kapanışı): bu iş bugüne
   * dek admin_reset_player_pin_rpc ile ANAHTARLA istemciden yapılıyordu;
   * RPC'nin tek kapısı "e-posta oturumu var" olduğu için Supabase'e kayıt
   * olan HERKES herhangi bir sporcunun PIN'ini sıfırlayabiliyordu. Yazım
   * artık /api/admin/player-pin ucunda (personel doğrulaması + dikey rol
   * + hız sınırı + denetim kaydı); RPC'nin EXECUTE yetkisi migration
   * 20261219180000 ile anon/authenticated'ten geri alınır.
   */
  async function sporcuPinYaz(
    playerId: string,
    newPin: string
  ): Promise<{ ok: boolean; error?: string }> {
    try {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      const { data: sess } = await supabase.auth.getSession();
      const token = sess.session?.access_token;
      if (token) headers.Authorization = `Bearer ${token}`;
      const res = await fetch("/api/admin/player-pin", {
        method: "POST",
        headers,
        body: JSON.stringify({ player_id: playerId, new_pin: newPin }),
      });
      const sonuc = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
      } | null;
      if (res.status === 401) {
        return {
          ok: false,
          error: "Oturumunuz düşmüş — panele yeniden giriş yapın.",
        };
      }
      if (!res.ok || !sonuc?.ok) {
        return {
          ok: false,
          error:
            sonuc?.error || `sunucuya ulaşılamadı (HTTP ${res.status}).`,
        };
      }
      return { ok: true };
    } catch {
      return { ok: false, error: "ağ hatası" };
    }
  }

  /**
   * KULÜP BONUSU GÖNDERME (2026-12-17 kararı): + puan artık skill_points'e
   * DOĞRUDAN yazılmaz — /api/admin/yonetici-bonus "ekle" ile bekleyen ödül
   * satırı olur; sporcu mobil/web "ÖDÜLLERİM"inden "Topla"yınca kartına
   * işlenir. Bu yüzden burada HİÇBİR iyimser (optimistic) puan artışı yok.
   * Ortak yardımcı: hem satır içi + butonu hem düzenleme modalı kullanır.
   */
  async function kulupBonusuGonder(
    sporcu: { id: string; full_name: string },
    puan: number,
    aciklama = "Yönetim paneli"
  ): Promise<boolean> {
    try {
      // 17.12 401 FACIASI: bu uç (ve İşlemler sekmesinin bonus uçları)
      // Authorization göndermiyordu; e-posta ile giriş yapmış yöneticiye
      // server "yetkili personel değilsin" diyordu — Diğer sekmelerdeki
      // DocumentsTab deseni artık burada da uygulanıyor.
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      const { data: sess } = await supabase.auth.getSession();
      const token = sess.session?.access_token;
      if (token) headers.Authorization = `Bearer ${token}`;
      const res = await fetch("/api/admin/yonetici-bonus", {
        method: "POST",
        headers,
        body: JSON.stringify({
          islem: "ekle",
          playerId: sporcu.id,
          puan,
          aciklama,
        }),
      });
      const sonuc = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
      } | null;
      if (res.status === 401) {
        onFeedback(
          "Oturumunuz düşmüş — lütfen panele yeniden giriş yapın ve tekrar deneyin."
        );
        return false;
      }
      if (!res.ok || !sonuc?.ok) {
        onFeedback(
          "Kulüp bonusu gönderilemedi: " +
            (sonuc?.error || `sunucuya ulaşılamadı (HTTP ${res.status}).`)
        );
        return false;
      }
    } catch {
      onFeedback("Kulüp bonusu gönderilemedi: ağ hatası.");
      return false;
    }

    onFeedback(
      `+${puan} kulüp bonusu gönderildi — ${sporcu.full_name} sporcusunun ÖDÜLLERİM'inde.`
    );
    await onLogActivity(
      "Kulüp Bonusu Gönderme",
      `${sporcu.full_name} oyuncusuna +${puan} puan kulüp bonusu gönderildi (sporcunun ÖDÜLLERİM'inde bekliyor, toplayınca kartına işlenir).`
    );
    return true;
  }

  /** Bonus kartının "Gönder"i: doğrula → gönder → kartı kapat. */
  async function bonusKartGonder() {
    if (!bonusHedef) return;
    const n = Math.trunc(Number(bonusPuan) || 0);
    if (!Number.isFinite(n) || n < 1 || n > 500) {
      onFeedback("Bonus puanı 1 ile 500 arasında olmalı.");
      return;
    }
    setBonusGonderiliyor(true);
    const ok = await kulupBonusuGonder(
      { id: bonusHedef.id, full_name: bonusHedef.full_name },
      n,
      bonusNot.trim() || "Yönetim paneli"
    );
    setBonusGonderiliyor(false);
    if (ok) {
      setBonusHedef(null);
      setBonusNot("");
    }
  }

  /** Eksi kartının "Düş"ü: bonusun tersi — doğrudan kart puanından düşer. */
  async function eksiKartUygula() {
    if (!eksiHedef) return;
    const n = Math.trunc(Number(eksiPuan) || 0);
    if (!Number.isFinite(n) || n < 1 || n > 500) {
      onFeedback("Düşülecek puan 1 ile 500 arasında olmalı.");
      return;
    }
    setEksiYapiliyor(true);
    await adjustPlayerPoints(eksiHedef, -n);
    setEksiYapiliyor(false);
    setEksiHedef(null);
  }

  async function adjustPlayerPoints(p: ExtendedPlayer, delta: number) {
    // (+) artık buradan geçmiyor: satırın "+" butonu bonus kartını açar.
    // Yine de savunma amaçlı dalsın — olası eski çağıranlar bonusu bozmasın.
    if (delta > 0) {
      await kulupBonusuGonder(p, delta);
      return;
    }

    // (−) DALI: eski davranış olduğu gibi kalır (doğrudan güncelle, taban 0).
    const snapshot = players;
    const currentPts = p.skill_points ?? 20;
    const nextPts = Math.max(0, currentPts + delta);
    const label = `${delta}`;

    setPlayers((prev) =>
      prev.map((x) =>
        x.id === p.id
          ? ({ ...x, skill_points: nextPts } as ExtendedPlayer)
          : x
      )
    );
    onFeedback(
      `${p.full_name} puanı ${nextPts} olarak güncellendi (${label}).`
    );

    // K1: FAZ 2 yazma kapısı — iyimser artış korundu, hata kapıdan dönerse geri alınır.
    const yazim = await adminYaz({
      table: "players",
      islem: "update",
      veri: { skill_points: nextPts },
      filtre: { id: p.id },
    });

    if (!yazim.ok) {
      setPlayers(snapshot);
      onFeedback("Puan güncellenemedi, geri alındı: " + (yazim.error || "bilinmeyen hata"));
      return;
    }

    await onLogActivity(
      "Yetenek Puanı Güncelleme",
      `${p.full_name} oyuncusuna ${label} puan uygulandı (Yeni puan: ${nextPts}).`
    );
  }

  async function updatePlayerPosition(player: Player, newPosition: string) {
    const snapshot = players;
    setPlayers((prev) =>
      prev.map((x) =>
        x.id === player.id ? { ...x, position: newPosition } : x
      )
    );
    onFeedback(
      `${player.full_name} mevkisi "${newPosition}" olarak güncellendi.`
    );

    // K1: FAZ 2 yazma kapısı — iyimser güncelleme korundu, hata kapıdan dönerse geri alınır.
    const yazim = await adminYaz({
      table: "players",
      islem: "update",
      veri: { position: newPosition },
      filtre: { id: player.id },
    });

    if (!yazim.ok) {
      setPlayers(snapshot);
      onFeedback("Mevki güncellenemedi, geri alındı: " + (yazim.error || "bilinmeyen hata"));
      return;
    }

    await onLogActivity(
      "Mevki Güncelleme",
      `${player.full_name} mevkisi "${newPosition}" yapıldı.`
    );
  }

  async function updatePlayerSecondaryGroup(
    player: ExtendedPlayer,
    secondGroup: string
  ) {
    const snapshot = players;
    const cleanSecond =
      secondGroup && secondGroup !== player.age_group ? secondGroup : null;

    setPlayers((prev) =>
      prev.map((x) =>
        x.id === player.id
          ? ({ ...x, secondary_age_group: cleanSecond } as ExtendedPlayer)
          : x
      )
    );
    onFeedback(
      `${player.full_name} ikinci kategorisi güncellendi (${
        cleanSecond || "Yok"
      }).`
    );

    // K1: FAZ 2 yazma kapısı — iyimser güncelleme korundu, hata kapıdan dönerse geri alınır.
    const yazim = await adminYaz({
      table: "players",
      islem: "update",
      veri: { secondary_age_group: cleanSecond },
      filtre: { id: player.id },
    });

    if (!yazim.ok) {
      setPlayers(snapshot);
      onFeedback("İkinci kategori güncellenemedi: " + (yazim.error || "bilinmeyen hata"));
      return;
    }

    await onLogActivity(
      "İkinci Kategori Güncelleme",
      `${player.full_name} için ikinci kategori: ${cleanSecond || "Yok"}`
    );
  }

  async function updateRepresentativeGroup(
    player: ExtendedPlayer,
    repGroup: string
  ) {
    const snapshot = players;
    const nextRepGroup = repGroup || "Tümü";

    setPlayers((prev) =>
      prev.map((x) =>
        x.id === player.id
          ? ({ ...x, representative_group: nextRepGroup } as ExtendedPlayer)
          : x
      )
    );
    onFeedback(`${player.full_name} temsilci grubu: ${nextRepGroup}`);

    // K1: FAZ 2 yazma kapısı — iyimser güncelleme korundu, hata kapıdan dönerse geri alınır.
    const yazim = await adminYaz({
      table: "players",
      islem: "update",
      veri: { representative_group: nextRepGroup },
      filtre: { id: player.id },
    });

    if (!yazim.ok) {
      setPlayers(snapshot);
      onFeedback("Temsilci grubu güncellenemedi: " + (yazim.error || "bilinmeyen hata"));
      return;
    }

    await onLogActivity(
      "Temsilci Grubu Güncelleme",
      `${player.full_name} temsilcilik kapsamı: ${nextRepGroup}`
    );
  }

  async function addPlayer(e: React.FormEvent) {
    e.preventDefault();
    if (addingPlayer) return;

    // TFF motoru: aktif lig varsa en üst aktif kategori, yoksa doğal hesap.
    // (Etiket okunamazsa boş dizi → motor calcAgeGroupFromBirthDate'e düşer.)
    const aktifEtiketlerEkle = await getirAktifLigEtiketleri();
    const ageGroup = seciliKategori(newPlayer.birth_date, aktifEtiketlerEkle);
    const secondGroup =
      newPlayer.secondary_age_group &&
      newPlayer.secondary_age_group !== ageGroup
        ? newPlayer.secondary_age_group
        : null;
    const autoCode =
      newPlayer.player_code.trim().toUpperCase() ||
      `IKB-${Math.floor(1000 + Math.random() * 9000)}`;
    const autoPin =
      newPlayer.player_pin.trim() ||
      String(100000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000));
    const cleanLicense = newPlayer.license_no.trim() || null;
    const cleanName = newPlayer.full_name.trim();
    const jerseyNum = newPlayer.jersey_number
      ? Number(newPlayer.jersey_number)
      : null;

    const snapshot = players;
    const tempId = `temp-${Date.now()}`;
    const optimisticRow = {
      id: tempId,
      full_name: cleanName,
      birth_date: newPlayer.birth_date || null,
      age_group: ageGroup,
      secondary_age_group: secondGroup,
      representative_group: "Tümü",
      position: newPlayer.position,
      jersey_number: jerseyNum,
      parent_phone: newPlayer.parent_phone.trim() || null,
      player_code: autoCode,
      player_pin: autoPin,
      license_no: cleanLicense,
      skill_points: 20,
      // Panel 20 puanı önden yüklüyor: 🎁 Hoş Geldin hediyesi de verilmiş sayılır
      welcome_bonus_claimed: true,
      stat_pac: 20,
      stat_sho: 20,
      stat_pas: 20,
      stat_dri: 20,
      stat_def: 20,
      stat_phy: 20,
      pin_changed: false,
    } as unknown as ExtendedPlayer;

    setAddingPlayer(true);
    setPlayers((prev) => [optimisticRow, ...prev]);
    setNewPlayer({
      full_name: "",
      birth_date: "",
      secondary_age_group: "",
      position: "Orta Saha",
      jersey_number: "",
      parent_phone: "",
      player_code: "",
      player_pin: "",
      license_no: "",
    });
    onFeedback(
      `${cleanName} (${ageGroup}) eklendi. ID: ${autoCode} | Şifre: ${autoPin} | 20 Puan`
    );

    const yeniSatir: Record<string, unknown> = {
      full_name: cleanName,
      birth_date: optimisticRow.birth_date,
      age_group: ageGroup,
      secondary_age_group: secondGroup,
      representative_group: "Tümü",
      position: optimisticRow.position,
      jersey_number: jerseyNum,
      parent_phone: optimisticRow.parent_phone,
      player_code: autoCode,
      license_no: cleanLicense,
      skill_points: 20,
      welcome_bonus_claimed: true,
      stat_pac: 20,
      stat_sho: 20,
      stat_pas: 20,
      stat_dri: 20,
      stat_def: 20,
      stat_phy: 20,
    };
    // K1: FAZ 2 yazma kapısı. Uç insert'te satır id'sini geri DÖNDÜRMEZ (yanıt
    // yalnız {ok:true}) — eski `.select("id").single()` id'si artık insert
    // SONRASI iş anahtarıyla anon okunarak elde edilir: player_code panelin
    // "Oyuncu ID"sidir ve giriş kimliği olarak kullanılır; mükerrer kod
    // ihtimaline karşı en yeni created_at'lı satır alınır (yenisi en sondur).
    let yazim = await adminYaz({ table: "players", islem: "insert", veri: yeniSatir });
    if (!yazim.ok && /42703/.test(yazim.error || "")) {
      // hoş geldin migration'ı henüz çalışmamış: alanı düşürüp tekrar dene.
      // K1: Uç ham Postgres mesajını maskeleyip yalnız hatayı koduyla
      // ("...(42703)...") döndürdüğünden, kolon adı regex'i yerine 42703 kodu
      // test edilir — payload'daki tek yeni kolon welcome_bonus_claimed
      // olduğundan eski `/welcome_bonus_claimed/i` testiyle aynı anlama gelir.
      delete yeniSatir.welcome_bonus_claimed;
      yazim = await adminYaz({ table: "players", islem: "insert", veri: yeniSatir });
    }

    let eklenenId: string | null = null;
    if (yazim.ok) {
      // K2: Bu geri okuma eskiden players ANA TABLO'SUNDAN yapılıyordu; FAZ 2
      // select kilidiyle kapandığı için /api/admin/players ucundan geliyor.
      // Ucun q filtresi 5 alanda alt-dize arar (tam player_code eşitliği yok),
      // birebir davranış istemci tarafında tamamlanır: önce player_code'un
      // BÜYÜK HARF tam eşitleri (autoCode zaten uppercase), sonra eski sorgunun
      // .order("created_at", desc).limit(1) karşılığı en yeni created_at seçilir.
      // Okuma hatası eskisi gibi eklenenId=null döndürür → iyimser satır geri
      // alınır (rollback dalı değişmedi).
      const geriOkuma = await adminOku({ q: autoCode });
      const eslesenler = geriOkuma.veriler
        .filter((v) => String(v.player_code || "").toUpperCase() === autoCode)
        .sort(
          (a, b) =>
            Date.parse(String(b.created_at ?? "")) -
            Date.parse(String(a.created_at ?? ""))
        );
      eklenenId = (eslesenler[0]?.id as string | undefined) ?? null;
    }

    setAddingPlayer(false);

    // K1: Yazma başarısızsa ya da (uç id döndürmediği için) satır geri
    // okunamazsa eski davranış birebir korunur: iyimser satır geri alınır.
    if (!yazim.ok || !eklenenId) {
      setPlayers(snapshot);
      onFeedback(
        "Oyuncu eklenemedi, geri alındı: " + (yazim.error || "bilinmeyen hata")
      );
      return;
    }

    const pinSonuc = await sporcuPinYaz(eklenenId, autoPin);
    if (!pinSonuc.ok) {
      onFeedback(
        `${cleanName} eklendi (ID: ${autoCode}) ancak PIN tanımlanamadı: ${
          pinSonuc.error || "sunucuya ulaşılamadı."
        }`
      );
      await onRefreshPlayers();
      return;
    }

    await onLogActivity(
      "Oyuncu Ekleme",
      `${cleanName} (${ageGroup}${
        secondGroup ? ` + ${secondGroup}` : ""
      }) eklendi — ID: ${autoCode} | Ön yüklü 20 puan`
    );
    await onRefreshPlayers();
  }

  async function savePlayerEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editingPlayer || savingEdit) return;

    const snapshot = players;
    // K1: düzenleme öncesi cihaz kilidi değeri — kullanıcı modalda "Cihaz
    // Kilidini Sıfırla" dediyse bunu kayıttan SONRA ayrı uçla uygulamamız
    // gerekiyor (bound_device_id jenerik yazma kapısından geçemez).
    const oncekiKilit =
      snapshot.find((x) => x.id === editingPlayer.id)?.bound_device_id ?? null;
    const updatedAgeGroup =
      editingPlayer.age_group ||
      (editingPlayer.birth_date
        ? calcAgeGroupFromBirthDate(editingPlayer.birth_date)
        : "U15");
    const cleanSecondGroup =
      editingPlayer.secondary_age_group &&
      editingPlayer.secondary_age_group !== updatedAgeGroup
        ? editingPlayer.secondary_age_group
        : null;
    const isRep = Boolean(editingPlayer.is_representative);
    const repGroup = isRep ? editingPlayer.representative_group || "Tümü" : "Tümü";
    const cleanLicense = editingPlayer.license_no?.trim() || null;

    // 17.12 DÜZEN: düzenleme modalı puanı DEĞİŞTİRMEZ. Bonusun tek yeri
    // satırın "+" kartı, eksi alma tek yeri satırın "−" butonu. Bu,
    // "modalda da +/− vardı, satırda da var — hangisi geçerli?" kargaşasını
    // bitirme kararıdır (kullanıcı: "bonus için hâlâ iki ekleme yeri var").
    const updatedRecord: ExtendedPlayer = {
      ...editingPlayer,
      full_name: editingPlayer.full_name.trim(),
      birth_date: editingPlayer.birth_date || null,
      age_group: updatedAgeGroup,
      secondary_age_group: cleanSecondGroup,
      representative_group: repGroup,
      position: editingPlayer.position,
      jersey_number: editingPlayer.jersey_number
        ? Number(editingPlayer.jersey_number)
        : null,
      parent_phone: editingPlayer.parent_phone?.trim() || null,
      player_code: editingPlayer.player_code?.trim().toUpperCase() || null,
      player_pin: editingPlayer.player_pin?.trim() || null,
      is_representative: isRep,
      license_no: cleanLicense,
      bound_device_id: editingPlayer.bound_device_id,
      skill_points: editingPlayer.skill_points ?? 20,
    };

    setSavingEdit(true);
    setPlayers((prev) =>
      prev.map((x) => (x.id === updatedRecord.id ? updatedRecord : x))
    );
    setEditingPlayer(null);

    onFeedback(`${updatedRecord.full_name} bilgileri güncellendi.`);

    // K1: FAZ 2 yazma kapısı. bound_device_id bilinçli olarak payload'da YOK —
    // record ucu kimlik kolonlarını KANIT_KOLONLAR'da sessizce düşürürdü.
    // Eski kodun bu kolondaki tek anlamlı etkisi null yazmak (kilit sıfırlama)
    // idi; o iş artık aşağıdaki /api/admin/player-device-lock çağrısında.
    const yazim = await adminYaz({
      table: "players",
      islem: "update",
      veri: {
        full_name: updatedRecord.full_name,
        birth_date: updatedRecord.birth_date,
        age_group: updatedAgeGroup,
        secondary_age_group: cleanSecondGroup,
        representative_group: repGroup,
        position: updatedRecord.position,
        jersey_number: updatedRecord.jersey_number,
        parent_phone: updatedRecord.parent_phone,
        player_code: updatedRecord.player_code,
        is_representative: isRep,
        license_no: cleanLicense,
        // skill_points BİLİNLİKLE payload'da yok (17.12): puanın tek yolu
        // satırın "+" bonus kartı / "−" butonu. Modal puanı ezmesin.
      },
      filtre: { id: updatedRecord.id },
    });

    setSavingEdit(false);

    if (!yazim.ok) {
      setPlayers(snapshot);
      onFeedback(
        "Güncelleme hatası, geri alındı: " + (yazim.error || "bilinmeyen hata")
      );
      return;
    }

    // Cihaz kilidi sıfırlama: satırda kilit VAR iken kullanıcı "Cihaz Kilidini
    // Sıfırla"ya bastıysa (gönderilen değer null) boşaltılır. K1: jenerik kapı
    // bu kolonu yazamadığı için sunucuya özel açılmış tek kolonluk uç kullanılır.
    // Sıfırlama başarısız olursa diğer alanlar zaten kaydedildi — düzenleme
    // geri ALINMAZ, PIN dalındaki gibi ayrı uyarı gösterilir.
    if (oncekiKilit && !updatedRecord.bound_device_id) {
      const kilitSonuc = await cihazKilidiSifirla(updatedRecord.id);
      if (!kilitSonuc.ok) {
        onFeedback(
          `${updatedRecord.full_name} bilgileri güncellendi ancak cihaz kilidi sıfırlanamadı: ${
            kilitSonuc.error || "bilinmeyen hata"
          }`
        );
      }
    }

    const nextPin = updatedRecord.player_pin?.trim() || "";
    if (nextPin) {
      const pinGuncelSonuc = await sporcuPinYaz(updatedRecord.id, nextPin);
      if (!pinGuncelSonuc.ok) {
        onFeedback(
          `${updatedRecord.full_name} bilgileri güncellendi ancak PIN güncellenemedi: ${
            pinGuncelSonuc.error || "bilinmeyen hata"
          }`
        );
      } else {
        onFeedback(`${updatedRecord.full_name} bilgileri ve PIN güncellendi.`);
      }
    }

    await onLogActivity(
      "Oyuncu Düzenleme",
      `${updatedRecord.full_name} (${updatedAgeGroup}${
        cleanSecondGroup ? ` + ${cleanSecondGroup}` : ""
      }) güncellendi.`
    );
    await onRefreshPlayers();
  }

  async function deletePlayer(id: string, name: string) {
    if (
      !(await onay(`${name} adlı oyuncuyu silmek istediğinize emin misiniz?`, {
        baslik: "Oyuncuyu Sil",
        olumluMetin: "Evet, Sil",
      }))
    )
      return;

    const snapshot = players;
    setPlayers((prev) => prev.filter((p) => p.id !== id));
    if (editingPlayer?.id === id) setEditingPlayer(null);
    onFeedback(`${name} kadrodan silindi.`);

    const yazim = await adminYaz({ table: "players", islem: "delete", filtre: { id } });
    if (!yazim.ok) {
      setPlayers(snapshot);
      onFeedback(
        "Oyuncu silinemedi, geri alındı: " + (yazim.error || "bilinmeyen hata")
      );
      return;
    }

    await onLogActivity("Oyuncu Silme", `${name} kadrodan silindi.`);
  }

  void defaultPinFromPhone;

  return (
    <div className="space-y-6 text-[var(--text-primary)] tabular-nums min-w-0">
      <AnimatePresence>
        {role === "admin" && flaggedPlayersCount > 0 && (
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.25, ease: EASE.yumusak }}
            className="k-artik p-4 bg-[var(--status-warning-bg)]/55 border-[var(--status-warning-text)]/35 text-xs sm:text-sm font-medium flex items-center gap-3"
          >
            <span className="k-etiket k-etiket--uyari shrink-0">
              {flaggedPlayersCount} Uyarı
            </span>
            <span>
              <strong>Kontrol Edilmesi Gereken Sporcular:</strong> Doğum tarihi
              eksik, isim hatalı veya mükerrer kayıtlar aşağıda işaretlendi.
            </span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 29.12: DESIGN.md §3 — yuvarlak kartta tek kenar şeridi (border-l-4)
          yasak; üç "SEKMELİ FORM" açıcısıyla ortak tam-çerçeve+ton varyantı */}
      {role === "admin" && (
        <div className="k-artik k-artik--cagri p-4 sm:p-6 min-w-0">
          <button
            type="button"
            aria-expanded={addPlayerTabOpen}
            onClick={() => setAddPlayerTabOpen((prev) => !prev)}
            className="w-full flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-left cursor-pointer"
          >
            <div className="space-y-0.5">
              <span className="k-koz text-[10px] !text-[var(--brand-red)] block">
                KADRO KAYDI • SEKMELİ FORM
              </span>
              <h2 className="k-posta text-lg sm:text-xl text-[var(--text-primary)]">
                Yeni Oyuncu Ekle (Ön Yüklü 20 Puan)
              </h2>
              <p className="text-xs text-[var(--text-secondary)]">
                {addPlayerTabOpen
                  ? "Sekme açık — yeni oyuncu bilgilerini girip kadroya ekleyebilirsiniz."
                  : "Yeni oyuncu ekleme formunu açmak için kutuya tıklayın."}
              </p>
            </div>
            <span className="inline-flex items-center gap-2 px-3.5 py-2 rounded-2xl bg-[var(--brand-navy)] text-white text-xs font-black shrink-0 self-start sm:self-center">
              <span className="w-2 h-2 rounded-full bg-[var(--brand-amber)]" />
              {addPlayerTabOpen ? "Sekmeyi Kapat" : "Form Sekmesini Aç"}
            </span>
          </button>

          <AnimatePresence initial={false}>
            {addPlayerTabOpen && (
              <motion.form
                onSubmit={addPlayer}
                initial={
                  azaltilmis ? false : { opacity: 0, height: 0, marginTop: 0 }
                }
                animate={{ opacity: 1, height: "auto", marginTop: 16 }}
                exit={
                  azaltilmis
                    ? undefined
                    : { opacity: 0, height: 0, marginTop: 0 }
                }
                transition={SPRING.yumusak}
                className="overflow-hidden space-y-4 pt-4 border-t border-[var(--border-subtle)]"
              >
                <div className="grid grid-cols-1 md:grid-cols-4 gap-3 items-center">
                  <input
                    required
                    placeholder="Ad Soyad"
                    value={newPlayer.full_name}
                    onChange={(e) =>
                      setNewPlayer({ ...newPlayer, full_name: e.target.value })
                    }
                    className="k-alan font-semibold min-h-[42px]"
                  />

                  <input
                    type="text"
                    inputMode="numeric"
                    required
                    aria-label="Doğum Tarihi (gg.aa.yyy)"
                    placeholder="gg.aa.yyy"
                    value={
                      newPlayer.birth_date
                        ? newPlayer.birth_date.split("-").reverse().join(".")
                        : ""
                    }
                    onFocus={(e) => {
                      e.currentTarget.type = "date";
                    }}
                    onBlur={(e) => {
                      if (!e.currentTarget.value) {
                        e.currentTarget.type = "text";
                      }
                    }}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (/^\d{4}-\d{2}-\d{2}$/.test(val)) {
                        setNewPlayer({ ...newPlayer, birth_date: val });
                        return;
                      }
                      const digits = val.replace(/\D/g, "").slice(0, 8);
                      let formatted = digits;
                      if (digits.length > 4) {
                        formatted = `${digits.slice(0, 2)}.${digits.slice(
                          2,
                          4
                        )}.${digits.slice(4)}`;
                      } else if (digits.length > 2) {
                        formatted = `${digits.slice(0, 2)}.${digits.slice(2)}`;
                      }
                      const parts = formatted.split(".");
                      if (parts.length === 3 && parts[2].length === 4) {
                        const isoDate = `${parts[2]}-${parts[1].padStart(
                          2,
                          "0"
                        )}-${parts[0].padStart(2, "0")}`;
                        setNewPlayer({ ...newPlayer, birth_date: isoDate });
                      } else if (!formatted) {
                        setNewPlayer({ ...newPlayer, birth_date: "" });
                      }
                    }}
                    className="k-alan font-semibold min-h-[42px]"
                  />

                  <select
                    value={newPlayer.secondary_age_group}
                    onChange={(e) =>
                      setNewPlayer({
                        ...newPlayer,
                        secondary_age_group: e.target.value,
                      })
                    }
                    className="k-alan font-semibold min-h-[42px]"
                  >
                    <option value="">İkinci Kategori (Opsiyonel)</option>
                    {AGE_GROUPS.map((g) => (
                      <option key={g} value={g}>
                        + {g} Bildirimi
                      </option>
                    ))}
                  </select>
                  <input
                    placeholder="Veli Telefon (05xx...)"
                    value={newPlayer.parent_phone}
                    onChange={(e) =>
                      setNewPlayer({
                        ...newPlayer,
                        parent_phone: e.target.value,
                      })
                    }
                    className="k-alan font-semibold min-h-[42px]"
                  />
                  <select
                    value={newPlayer.position}
                    onChange={(e) =>
                      setNewPlayer({ ...newPlayer, position: e.target.value })
                    }
                    className="k-alan font-semibold min-h-[42px]"
                  >
                    {POSITIONS.map((pos) => (
                      <option key={pos} value={pos}>
                        {pos}
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    placeholder="Forma No"
                    value={newPlayer.jersey_number}
                    onChange={(e) =>
                      setNewPlayer({
                        ...newPlayer,
                        jersey_number: e.target.value,
                      })
                    }
                    className="k-alan font-semibold min-h-[42px]"
                  />
                  <input
                    placeholder="Lisans No (Opsiyonel)"
                    value={newPlayer.license_no}
                    onChange={(e) =>
                      setNewPlayer({ ...newPlayer, license_no: e.target.value })
                    }
                    className="k-alan font-semibold min-h-[42px]"
                  />
                  <input
                    placeholder="Özel ID (Boşsa IKB-XXXX)"
                    value={newPlayer.player_code}
                    onChange={(e) =>
                      setNewPlayer({ ...newPlayer, player_code: e.target.value })
                    }
                    className="k-alan uppercase font-mono font-bold min-h-[42px]"
                  />
                </div>

                <div className="grid grid-cols-1 md:grid-cols-4 gap-3 items-center">
                  <input
                    placeholder="Şifre (Boşsa Otomatik 6 Hane)"
                    value={newPlayer.player_pin}
                    onChange={(e) =>
                      setNewPlayer({ ...newPlayer, player_pin: e.target.value })
                    }
                    className="k-alan font-semibold min-h-[42px]"
                  />
                  <div className="md:col-span-3 flex justify-end">
                    <motion.button
                      whileTap={{ scale: 0.97 }}
                      type="submit"
                      disabled={addingPlayer}
                      className="k-buton k-buton--kirmizi w-full sm:w-auto min-h-[42px] !px-6 !py-2.5"
                    >
                      {addingPlayer ? "Ekleniyor..." : "+ Oyuncu Ekle"}
                    </motion.button>
                  </div>
                </div>
              </motion.form>
            )}
          </AnimatePresence>
        </div>
      )}

      <div className="k-artik p-4 sm:p-6 space-y-5 min-w-0">
        <div className="flex flex-wrap justify-between items-center gap-3">
          <div className="flex flex-wrap gap-1.5">
            {["Tümü", ...AGE_GROUPS].map((g) => {
              const active = selectedGroupFilter === g;
              return (
                <button
                  key={g}
                  type="button"
                  onClick={() => setSelectedGroupFilter(g)}
                  className={`relative min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-extrabold transition-colors cursor-pointer ${
                    active
                      ? "text-white"
                      : "bg-[var(--bg-subtle)] text-[var(--text-secondary)] border border-[var(--border-subtle)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {active && !azaltilmis && (
                    <motion.span
                      layoutId="players-grup-pil"
                      transition={SPRING.yumusak}
                      className="absolute inset-0 rounded-xl bg-[var(--brand-navy)]"
                    />
                  )}
                  {active && azaltilmis && (
                    <span className="absolute inset-0 rounded-xl bg-[var(--brand-navy)]" />
                  )}
                  <span className="relative z-10">
                    {g === "Çorum Süper Amatör Ligi" ? "SAL" : g}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2 w-full md:w-auto">
            {role === "admin" && (
              <motion.button
                whileTap={{ scale: 0.97 }}
                type="button"
                onClick={topluYasGuncelle}
                disabled={yasGuncelleniyor}
                title="Tüm kadronun yaş grubunu TFF uygunluk motoruna göre toplu düzeltir: uygun kategoriler ∩ aktif ligler (en üst aktif U, yoksa yetişkin lig)."
                className="k-buton k-buton--lacivert min-h-[38px] !py-2 !px-3 !text-xs whitespace-nowrap disabled:opacity-60"
              >
                {yasGuncelleniyor
                  ? "TFF Motoru Çalışıyor..."
                  : "Yaş Gruplarını Otomatik Güncelle (TFF)"}
              </motion.button>
            )}
            <input
              placeholder="İsim, ID veya lisans ara..."
              value={playerSearch}
              onChange={(e) => setPlayerSearch(e.target.value)}
              className="k-alan flex-1 md:w-64 min-h-[38px] !py-2"
            />
          </div>
        </div>

        {pencerenliGruplar.gruplar.map(({ group, items, toplam }) => (
          <div
            key={group}
            className="border border-[var(--border-subtle)] rounded-2xl overflow-hidden shadow-2xs"
          >
            <div className="k-sahne text-white px-4 py-2.5 font-extrabold text-xs sm:text-sm flex justify-between items-center">
              <span className="k-posta text-base font-medium">
                {group} Kategorisi
              </span>
              <span className="px-2.5 py-0.5 rounded-full k-cam--marka text-[11px] font-black">
                {items.length < toplam ? `${items.length} / ${toplam}` : toplam}{" "}
                Oyuncu
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left text-[var(--text-primary)]">
                <thead className="bg-[var(--bg-subtle)] text-[var(--brand-ink)] text-[10px] uppercase tracking-wider font-extrabold border-b border-[var(--border-subtle)]">
                  <tr>
                    <th className="p-3">Ad Soyad</th>
                    <th className="p-3">Doğum Tarihi</th>
                    <th className="p-3">Kategoriler</th>
                    <th className="p-3">Mevki / Forma</th>
                    <th className="p-3">Puan</th>
                    {role === "admin" && <th className="p-3">Oyuncu ID</th>}
                    {canManageCategories && <th className="p-3">İşlem</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {items.map((rawP) => {
                    const p = rawP as ExtendedPlayer;
                    const warnings =
                      role === "admin"
                        ? getPlayerWarnings(p, duplicateKeys)
                        : [];
                    const isEditingThisRow =
                      canManageCategories && editingPlayer?.id === p.id;

                    return (
                      <React.Fragment key={p.id}>
                        <tr
                          className={
                            warnings.length > 0
                              ? "bg-[var(--status-warning-bg)]/35 transition-colors"
                              : "bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle)]/70 transition-colors"
                          }
                        >
                          <td className="p-3 font-extrabold text-[var(--text-primary)]">
                            {p.full_name}
                            {p.is_representative && (
                              <span className="ml-2 k-etiket k-etiket--bilgi">
                                Temsilci ({p.representative_group || "Tüm Takım"})
                              </span>
                            )}
                            {warnings.map((w) => (
                              <span
                                key={w}
                                className="ml-1.5 k-etiket k-etiket--tehlike"
                              >
                                {w}
                              </span>
                            ))}
                          </td>
                          <td className="p-3 text-xs font-semibold text-[var(--text-secondary)] whitespace-nowrap">
                            {p.birth_date
                              ? p.birth_date.split("-").reverse().join(".")
                              : "Eksik"}
                          </td>
                          <td className="p-3 text-xs space-y-1.5">
                            <div className="font-extrabold text-[var(--text-primary)]">
                              Ana: {p.age_group}
                            </div>
                            <select
                              value={p.secondary_age_group || ""}
                              onChange={(e) =>
                                updatePlayerSecondaryGroup(p, e.target.value)
                              }
                              aria-label={`${p.full_name} ikinci kategori`}
                              className="k-alan !w-auto !py-1.5 !px-2.5 !text-[11px] min-h-[36px]"
                            >
                              <option value="">+ 2. Kategori Yok</option>
                              {AGE_GROUPS.filter((g) => g !== p.age_group).map(
                                (g) => (
                                  <option key={g} value={g}>
                                    + {g}
                                  </option>
                                )
                              )}
                            </select>
                            {p.is_representative && role === "admin" && (
                              <div>
                                <select
                                  value={p.representative_group || "Tümü"}
                                  onChange={(e) =>
                                    updateRepresentativeGroup(p, e.target.value)
                                  }
                                  className="k-alan !w-auto !bg-[var(--status-info-bg)]/40 !py-1.5 !px-2.5 !text-[11px] min-h-[36px]"
                                >
                                  <option value="Tümü">Temsil: Tüm Takım</option>
                                  {AGE_GROUPS.map((g) => (
                                    <option key={g} value={g}>
                                      Temsil: {g}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            )}
                          </td>
                          <td className="p-3 text-xs text-[var(--text-primary)]">
                            <div className="flex items-center gap-2">
                              <select
                                value={p.position || "Orta Saha"}
                                onChange={(e) =>
                                  updatePlayerPosition(p, e.target.value)
                                }
                                className="k-alan !w-auto !py-1.5 !px-2.5 !text-[11px] font-bold min-h-[36px]"
                              >
                                {POSITIONS.map((pos) => (
                                  <option key={pos} value={pos}>
                                    {pos}
                                  </option>
                                ))}
                              </select>
                              {p.jersey_number ? (
                                <span className="k-etiket k-etiket--lacivert shrink-0">
                                  #{p.jersey_number}
                                </span>
                              ) : null}
                            </div>
                          </td>
                          <td className="p-3 text-xs font-black text-[var(--brand-ink)] whitespace-nowrap">
                            {p.skill_points ?? 20}p
                          </td>
                          {role === "admin" && (
                            <td className="p-3 font-mono text-xs font-semibold text-[var(--text-secondary)] whitespace-nowrap">
                              {p.player_code}
                            </td>
                          )}
                          {canManageCategories && (
                            <td className="p-3">
                              {/* 17.12 UX: aksiyonlar tek hizada, sağa yaslı,
                                  eş boy — flex-wrap yok (butonlar birbirinin
                                  altına kırılıp "düzensiz" duruyordu).
                                  Yuvarlak 36px: + bonus / − puan / sil.
                                  Hap: Düzenle. */}
                              <div className="flex items-center justify-end gap-1.5 whitespace-nowrap">
                                {role === "admin" && (
                                  <>
                                    <motion.button
                                      whileTap={{ scale: 0.9 }}
                                      type="button"
                                      aria-label="Kulüp bonusu gönder"
                                      title="Kulüp Bonusu gönder — miktar ve not kartı açılır (sporcunun ÖDÜLLERİM'ine düşer)"
                                      onClick={() => {
                                        setBonusHedef(p);
                                        setBonusPuan("10");
                                        setBonusNot("");
                                      }}
                                      className="w-9 h-9 rounded-full border-2 border-[var(--status-success-text)]/60 bg-[var(--status-success-bg)] hover:bg-[var(--brand-success)] hover:text-white hover:border-[var(--brand-success)] text-[var(--status-success-text)] flex items-center justify-center text-base font-black cursor-pointer transition shrink-0"
                                    >
                                      +
                                    </motion.button>
                                    <motion.button
                                      whileTap={{ scale: 0.9 }}
                                      type="button"
                                      aria-label="Puan düş"
                                      title="Puan düş — miktar kartı açılır (doğrudan kart puanından iner)"
                                      onClick={() => {
                                        setEksiHedef(p);
                                        setEksiPuan("5");
                                      }}
                                      className="w-9 h-9 rounded-full border-2 border-[var(--status-danger-text)]/60 bg-[var(--status-danger-bg)] hover:bg-[var(--brand-red)] hover:text-white hover:border-[var(--brand-red)] text-[var(--status-danger-text)] flex items-center justify-center text-base font-black cursor-pointer transition shrink-0"
                                    >
                                      −
                                    </motion.button>
                                  </>
                                )}
                                <button
                                  type="button"
                                  onClick={() => openPlayerEditor(p)}
                                  className="k-buton k-buton--lacivert min-h-[36px] !py-1.5 !px-3 !text-xs shrink-0"
                                >
                                  {isEditingThisRow ? "Kapat" : "Düzenle"}
                                </button>
                                {role === "admin" && (
                                  <motion.button
                                    whileTap={{ scale: 0.9 }}
                                    type="button"
                                    aria-label="Sporcuyu sil"
                                    title="Sporcuyu kadrodan sil"
                                    onClick={() => deletePlayer(p.id, p.full_name)}
                                    className="w-9 h-9 rounded-full border-2 border-[var(--status-danger-text)]/40 bg-[var(--status-danger-bg)] hover:border-[var(--status-danger-text)]/80 text-[var(--status-danger-text)] flex items-center justify-center cursor-pointer transition shrink-0"
                                  >
                                    {/* Emoji yerine panelin SVG ikon dili (emoji
                                        işletim sistemine göre değişiyor ve renk
                                        token'larını yok sayıyordu). */}
                                    <svg
                                      viewBox="0 0 24 24"
                                      fill="none"
                                      stroke="currentColor"
                                      strokeWidth="2.2"
                                      strokeLinecap="round"
                                      strokeLinejoin="round"
                                      className="w-4 h-4"
                                      aria-hidden="true"
                                    >
                                      <path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2m3 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
                                    </svg>
                                  </motion.button>
                                )}
                              </div>
                            </td>
                          )}
                        </tr>

                        {isEditingThisRow && editingPlayer && (
                          <tr className="bg-[var(--bg-subtle)]">
                            <td colSpan={tableColSpan} className="p-4">
                              <motion.form
                                initial={azaltilmis ? false : { opacity: 0, y: 10 }}
                                animate={{ opacity: 1, y: 0 }}
                                transition={SPRING.yumusak}
                                onSubmit={savePlayerEdit}
                                className="k-artik p-5 border-2 border-[var(--brand-red)] space-y-4 text-[var(--text-primary)]"
                              >
                                <div className="flex justify-between items-center">
                                  <div>
                                    <span className="k-koz text-[10px] block">
                                      SPORCU KARTI DÜZENLEME
                                    </span>
                                    <h3 className="k-posta text-lg text-[var(--text-primary)]">
                                      {editingPlayer.full_name}
                                    </h3>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => setEditingPlayer(null)}
                                    className="k-buton k-buton--hayalet !py-1.5 !px-3 !text-xs"
                                  >
                                    Vazgeç
                                  </button>
                                </div>

                                {/* 17.12: "Oyuncu Puan Düzenle" kutusu buradan
                                    KALDIRILDI — bonusun tek ekleme yeri satırın
                                    "+" kartı, eksi almanın tek yeri satırın "−"
                                    butonu (kullanıcı: iki ekleme yeri + dağınık
                                    puan adımı şikâyeti). */}

                                <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                                  <div>
                                    <label className="k-koz text-[10px] block mb-1">
                                      Ad Soyad
                                    </label>
                                    <input
                                      required
                                      disabled={role !== "admin"}
                                      value={editingPlayer.full_name}
                                      onChange={(e) =>
                                        setEditingPlayer({
                                          ...editingPlayer,
                                          full_name: e.target.value,
                                        })
                                      }
                                      className="k-alan font-bold"
                                    />
                                  </div>
                                  <div>
                                    <label className="k-koz text-[10px] block mb-1">
                                      Doğum Tarihi (Kadro Yaş Kuralı)
                                    </label>
                                    <input
                                      type="date"
                                      disabled={role !== "admin"}
                                      value={editingPlayer.birth_date || ""}
                                      onChange={(e) =>
                                        setEditingPlayer({
                                          ...editingPlayer,
                                          birth_date: e.target.value,
                                        })
                                      }
                                      className="k-alan font-bold"
                                    />
                                  </div>
                                  <div>
                                    <label className="k-koz text-[10px] block mb-1">
                                      Ana Kategori
                                    </label>
                                    <select
                                      value={editingPlayer.age_group}
                                      onChange={(e) =>
                                        setEditingPlayer({
                                          ...editingPlayer,
                                          age_group: e.target.value,
                                        })
                                      }
                                      className="k-alan font-bold"
                                    >
                                      {AGE_GROUPS.map((g) => (
                                        <option key={g} value={g}>
                                          {g}
                                        </option>
                                      ))}
                                    </select>
                                  </div>
                                  <div>
                                    <label className="k-koz text-[10px] block mb-1">
                                      İkinci Kategori (Bildirim İçin)
                                    </label>
                                    <select
                                      value={
                                        editingPlayer.secondary_age_group || ""
                                      }
                                      onChange={(e) =>
                                        setEditingPlayer({
                                          ...editingPlayer,
                                          secondary_age_group:
                                            e.target.value || null,
                                        })
                                      }
                                      className="k-alan font-bold"
                                    >
                                      <option value="">Yok (Tek Kategori)</option>
                                      {AGE_GROUPS.filter(
                                        (g) => g !== editingPlayer.age_group
                                      ).map((g) => (
                                        <option key={g} value={g}>
                                          + {g}
                                        </option>
                                      ))}
                                    </select>
                                  </div>
                                  <div>
                                    <label className="k-koz text-[10px] block mb-1">
                                      Telefon
                                    </label>
                                    <input
                                      disabled={role !== "admin"}
                                      value={editingPlayer.parent_phone || ""}
                                      onChange={(e) =>
                                        setEditingPlayer({
                                          ...editingPlayer,
                                          parent_phone: e.target.value,
                                        })
                                      }
                                      placeholder="Telefon"
                                      className="k-alan font-bold"
                                    />
                                  </div>
                                  <div>
                                    <label className="k-koz text-[10px] block mb-1">
                                      Mevki
                                    </label>
                                    <select
                                      value={editingPlayer.position || "Orta Saha"}
                                      onChange={(e) =>
                                        setEditingPlayer({
                                          ...editingPlayer,
                                          position: e.target.value,
                                        })
                                      }
                                      className="k-alan font-bold"
                                    >
                                      {POSITIONS.map((pos) => (
                                        <option key={pos} value={pos}>
                                          {pos}
                                        </option>
                                      ))}
                                    </select>
                                  </div>
                                  <div>
                                    <label className="k-koz text-[10px] block mb-1">
                                      Forma No
                                    </label>
                                    <input
                                      type="number"
                                      disabled={role !== "admin"}
                                      placeholder="Forma No"
                                      value={editingPlayer.jersey_number ?? ""}
                                      onChange={(e) =>
                                        setEditingPlayer({
                                          ...editingPlayer,
                                          jersey_number: e.target.value
                                            ? Number(e.target.value)
                                            : null,
                                        })
                                      }
                                      className="k-alan font-bold"
                                    />
                                  </div>
                                  <div>
                                    <label className="k-koz text-[10px] block mb-1">
                                      Lisans No
                                    </label>
                                    <input
                                      disabled={role !== "admin"}
                                      value={editingPlayer.license_no || ""}
                                      onChange={(e) =>
                                        setEditingPlayer({
                                          ...editingPlayer,
                                          license_no: e.target.value,
                                        })
                                      }
                                      placeholder="Lisans Numarası"
                                      className="k-alan font-bold"
                                    />
                                  </div>
                                </div>

                                {role === "admin" && (
                                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                                    <div>
                                      <label className="k-koz text-[10px] block mb-1">
                                        Oyuncu ID
                                      </label>
                                      <input
                                        value={editingPlayer.player_code || ""}
                                        onChange={(e) =>
                                          setEditingPlayer({
                                            ...editingPlayer,
                                            player_code: e.target.value,
                                          })
                                        }
                                        placeholder="Oyuncu ID"
                                        className="k-alan uppercase font-mono font-bold"
                                      />
                                    </div>
                                    <div>
                                      <label className="k-koz text-[10px] block mb-1">
                                        Şifre
                                      </label>
                                      <input
                                        value={editingPlayer.player_pin || ""}
                                        onChange={(e) =>
                                          setEditingPlayer({
                                            ...editingPlayer,
                                            player_pin: e.target.value,
                                          })
                                        }
                                        placeholder="Şifre"
                                        className="k-alan font-bold"
                                      />
                                    </div>
                                    <div>
                                      <label className="k-koz text-[10px] block mb-1">
                                        Temsilci Grubu (Varsayılan: Tüm Takım)
                                      </label>
                                      <select
                                        disabled={!editingPlayer.is_representative}
                                        value={
                                          editingPlayer.representative_group ||
                                          "Tümü"
                                        }
                                        onChange={(e) =>
                                          setEditingPlayer({
                                            ...editingPlayer,
                                            representative_group:
                                              e.target.value,
                                          })
                                        }
                                        className="k-alan font-bold disabled:opacity-50"
                                      >
                                        <option value="Tümü">Tüm Takım</option>
                                        {AGE_GROUPS.map((g) => (
                                          <option key={g} value={g}>
                                            {g} Temsilcisi
                                          </option>
                                        ))}
                                      </select>
                                    </div>
                                  </div>
                                )}

                                <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                                  <div className="flex flex-wrap items-center gap-4">
                                    {role === "admin" && (
                                      <>
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setEditingPlayer({
                                              ...editingPlayer,
                                              bound_device_id: null,
                                            })
                                          }
                                          className="k-buton k-buton--hayalet !py-2 !px-3 !text-xs"
                                        >
                                          {editingPlayer.bound_device_id
                                            ? "Cihaz Kilidini Sıfırla"
                                            : "Cihaz Bağlı Değil"}
                                        </button>
                                        <label className="flex items-center gap-2 text-xs sm:text-sm font-bold text-[var(--text-primary)] cursor-pointer">
                                          <input
                                            type="checkbox"
                                            checked={Boolean(
                                              editingPlayer.is_representative
                                            )}
                                            onChange={(e) => {
                                              const checked = e.target.checked;
                                              setEditingPlayer({
                                                ...editingPlayer,
                                                is_representative: checked,
                                                representative_group: checked
                                                  ? editingPlayer.representative_group ||
                                                    "Tümü"
                                                  : "Tümü",
                                              });
                                            }}
                                            className="accent-[var(--brand-red)]"
                                          />
                                          Temsilci Yetkisi Ver (Önyüklü: Tüm
                                          Takım)
                                        </label>
                                      </>
                                    )}
                                  </div>
                                  <motion.button
                                    whileTap={{ scale: 0.97 }}
                                    type="submit"
                                    disabled={savingEdit}
                                    className="k-buton k-buton--lacivert !px-6 !py-2.5"
                                  >
                                    Değişiklikleri Kaydet
                                  </motion.button>
                                </div>
                              </motion.form>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        ))}

        {/* Pencereleme butonu: çizilmeyen satırlar burada açılır. Yazan
            sayı filtrenin TAM sonucundan düşülen satır sayısıdır. */}
        {pencerenliGruplar.gizli > 0 && (
          <button
            type="button"
            onClick={() => setRenderLimit((n) => n * 2)}
            className="k-buton k-buton--lacivert w-full min-h-[42px] !text-xs"
          >
            Daha fazla göster (kalan {pencerenliGruplar.gizli} sporcu)
          </button>
        )}

        {/* 17.12 UX denetimi: arama/filtre boş küme dönerse tablo hiçbir şey
            çizmiyordu — "site çöktü" gibi görünüyordu. Görünür boş durum. */}
        {filteredPlayers.length === 0 && (
          <div className="rounded-2xl bg-[var(--bg-subtle)] border border-dashed border-[var(--border-strong)] p-8 text-center text-xs font-bold text-[var(--text-secondary)]">
            {playerSearch.trim()
              ? `"${playerSearch.trim()}" için sporcu bulunamadı.`
              : "Bu kriterlerde sporcu bulunamadı."}
          </div>
        )}
      </div>

      {/* KULÜP BONUSU — TEK EKLEME YERİ (17.12). Satırın "+" butonu açar:
          hızlı miktar çipleri + serbest sayı + isteğe bağlı not. Eski
          "modalda ikinci +/− kutusu" ve araç çubuğundaki "Puan Adımı"
          sayısı bu kartla birlikte kaldırıldı. */}
      {bonusHedef && (
        <div
          className="fixed inset-0 z-[9000] bg-black/50 flex items-center justify-center p-4"
          onClick={() => !bonusGonderiliyor && setBonusHedef(null)}
        >
          <div
            className="w-[min(92vw,400px)] rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="text-sm font-black text-[var(--text-primary)]">
              Kulüp Bonusu — {bonusHedef.full_name}
            </div>
            <div className="text-[11px] text-[var(--text-secondary)] mt-1 leading-relaxed">
              Puan sporcunun <b>ÖDÜLLERİM</b> ekranına bekleyen ödül olarak
              düşer; sporcusu "Topla" dediğinde kartına işlenir.
            </div>

            <div className="flex flex-wrap items-center gap-2 mt-4">
              {[5, 10, 25, 50].map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setBonusPuan(String(c))}
                  className={`min-h-[36px] px-4 rounded-xl text-xs font-black border-2 transition cursor-pointer ${
                    bonusPuan === String(c)
                      ? "border-[var(--brand-success)] bg-[var(--status-success-bg)] text-[var(--status-success-text)]"
                      : "border-[var(--border-strong)] text-[var(--text-secondary)] hover:border-[var(--brand-success)]/60"
                  }`}
                >
                  +{c}
                </button>
              ))}
              <input
                type="number"
                min={1}
                max={500}
                value={bonusPuan}
                onChange={(e) =>
                  setBonusPuan(e.target.value.replace(/[^0-9]/g, "").slice(0, 3))
                }
                aria-label="Bonus puanı"
                className="w-20 k-alan text-center font-black min-h-[36px]"
              />
            </div>

            <input
              type="text"
              maxLength={200}
              value={bonusNot}
              onChange={(e) => setBonusNot(e.target.value)}
              placeholder="Not (isteğe bağlı) — örn: antrenman disiplini"
              className="k-alan w-full mt-3 min-h-[38px]"
            />

            <div className="flex items-center justify-end gap-2 mt-4">
              <button
                type="button"
                onClick={() => setBonusHedef(null)}
                disabled={bonusGonderiliyor}
                className="k-buton k-buton--hayalet min-h-[38px] !px-4 !text-xs"
              >
                Vazgeç
              </button>
              <motion.button
                whileTap={{ scale: 0.97 }}
                type="button"
                onClick={() => void bonusKartGonder()}
                disabled={
                  bonusGonderiliyor ||
                  !(Number(bonusPuan) >= 1 && Number(bonusPuan) <= 500)
                }
                className="k-buton k-buton--lacivert min-h-[38px] !px-5 !text-xs disabled:opacity-60"
              >
                {bonusGonderiliyor ? "Gönderiliyor…" : "Bonusu Gönder"}
              </motion.button>
            </div>
          </div>
        </div>
      )}

      {/* PUAN DÜŞME KARTI (17.12): "+ kartının kırmızı ikizi — aynı düzen,
          ters yön. Bonusun aksine ANINDA kart puanından iner (beklemez). */}
      {eksiHedef && (
        <div
          className="fixed inset-0 z-[9000] bg-black/50 flex items-center justify-center p-4"
          onClick={() => !eksiYapiliyor && setEksiHedef(null)}
        >
          <div
            className="w-[min(92vw,400px)] rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="text-sm font-black text-[var(--text-primary)]">
              − Puan Düş — {eksiHedef.full_name}
            </div>
            <div className="text-[11px] text-[var(--text-secondary)] mt-1 leading-relaxed">
              Seçilen puan <b>doğrudan</b> sporcunun kart puanından düşülür
              (bonus gibi ÖDÜLLERİM&apos;de beklemez). Kart puanı en fazla 0&apos;a
              iner.
            </div>

            <div className="flex flex-wrap items-center gap-2 mt-4">
              {[5, 10, 25, 50].map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setEksiPuan(String(c))}
                  className={`min-h-[36px] px-4 rounded-xl text-xs font-black border-2 transition cursor-pointer ${
                    eksiPuan === String(c)
                      ? "border-[var(--brand-red)] bg-[var(--status-danger-bg)] text-[var(--status-danger-text)]"
                      : "border-[var(--border-strong)] text-[var(--text-secondary)] hover:border-[var(--brand-red)]/60"
                  }`}
                >
                  −{c}
                </button>
              ))}
              <input
                type="number"
                min={1}
                max={500}
                value={eksiPuan}
                onChange={(e) =>
                  setEksiPuan(e.target.value.replace(/[^0-9]/g, "").slice(0, 3))
                }
                aria-label="Düşülecek puan"
                className="w-20 k-alan text-center font-black min-h-[36px]"
              />
            </div>

            <div className="text-[11px] text-[var(--text-secondary)] mt-2">
              Mevcut puan: <b>{eksiHedef.skill_points ?? 20}p</b> → en fazla{" "}
              <b>{Math.max(0, Math.trunc(Number(eksiHedef.skill_points ?? 20)))}p</b>{" "}
              düşülebilir.
            </div>

            <div className="flex items-center justify-end gap-2 mt-4">
              <button
                type="button"
                onClick={() => setEksiHedef(null)}
                disabled={eksiYapiliyor}
                className="k-buton k-buton--hayalet min-h-[38px] !px-4 !text-xs"
              >
                Vazgeç
              </button>
              <motion.button
                whileTap={{ scale: 0.97 }}
                type="button"
                onClick={() => void eksiKartUygula()}
                disabled={
                  eksiYapiliyor ||
                  !(Number(eksiPuan) >= 1 && Number(eksiPuan) <= 500)
                }
                className="k-buton k-buton--kirmizi min-h-[38px] !px-5 !text-xs disabled:opacity-60"
              >
                {eksiYapiliyor ? "Düşülüyor…" : "Puanı Düş"}
              </motion.button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}