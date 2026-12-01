/**
 * Sporcu yazma işlemlerinin istemci tarafı tek kapısı.
 *
 * Neden: yazmalar doğrudan Supabase'e (yayındaki anahtar) ve player_id'yi
 * localStorage'dan alarak gidiyordu. Artık POST /api/player/record üzerinden,
 * girişte sunucunun verdiği imzalı oturumla yapılıyor; kimlik sunucuda
 * çözülüyor (src/lib/player-session.ts).
 */

const OTURUM_ANAHTARI = "ikbal_player_session";

export type SporcuIstemSonucu<T = Record<string, unknown>> = {
  ok: boolean;
  durum: number;
  error?: string;
  kod?: string;
} & Partial<T>;

export function oyuncuOturumuKaydet(deger?: string | null): void {
  if (typeof window === "undefined") return;
  try {
    if (deger) window.localStorage.setItem(OTURUM_ANAHTARI, deger);
    else window.localStorage.removeItem(OTURUM_ANAHTARI);
  } catch {
    // private mode / kota: oturum olmadan çalışmaya devam edilir,
    // yazma uçları 401 döner ve kullanıcı yeniden girişe yönlendirilir.
  }
}

export function oyuncuOturumu(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(OTURUM_ANAHTARI);
  } catch {
    return null;
  }
}

export const OTURUM_YOK_KODU = "player_session_missing";

/** Sunucuya sporcu yazması gönderir. HTTP durumunu da taşır (401 → yeniden giriş). */
export async function sporcuIstem(
  islem: string,
  veri: Record<string, unknown> = {}
): Promise<SporcuIstemSonucu> {
  try {
    const token = oyuncuOturumu();
    const res = await fetch("/api/player/record", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { "x-player-session": token } : {}),
      },
      credentials: "include",
      body: JSON.stringify({ islem, ...veri }),
    });
    const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    return {
      ...((data || {}) as Record<string, unknown>),
      ok: Boolean(data?.ok),
      durum: res.status,
    } as SporcuIstemSonucu;
  } catch (e) {
    return {
      ok: false,
      durum: 0,
      error: "Sunucuya ulaşılamadı. Bağlantınızı kontrol edin.",
      kod: "network",
    };
  }
}

/** 401 için tek noktadan mesaj: eski oturumlarla yeni token zorunluluğu. */
export const OTURUM_YOK_MESAJI =
  "Oturumunuz doğrulanamadı. Lütfen bir kez sporcu olarak tekrar giriş yapın.";
