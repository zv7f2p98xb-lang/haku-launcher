import { useCallback, useEffect, useState } from 'react';

const api = () => window.haku?.updates;

/**
 * Otomatik güncelleme durumu (ana süreçteki electron/updater.js).
 * status.state: 'unsupported' | 'idle' | 'checking' | 'upToDate' | 'downloading' | 'downloaded' | 'error'
 * Kontrol ve indirme kendiliğinden olur; kurulum yalnızca install() ile (kullanıcı onayıyla).
 */
export function useUpdates() {
  const [status, setStatus] = useState(null);

  useEffect(() => {
    const updates = api();
    if (!updates) return undefined;
    let alive = true;
    updates.status().then((s) => alive && !s?.error && setStatus(s));
    const off = updates.onStatus((s) => setStatus(s));
    // İnternete bağlanır bağlanmaz kontrol et (Wi-Fi/kablo geri geldi)
    const onOnline = () => updates.check('online');
    window.addEventListener('online', onOnline);
    return () => {
      alive = false;
      off();
      window.removeEventListener('online', onOnline);
    };
  }, []);

  const check = useCallback(() => api()?.check(), []);
  const install = useCallback(() => api()?.install(), []);

  return { status, check, install };
}
