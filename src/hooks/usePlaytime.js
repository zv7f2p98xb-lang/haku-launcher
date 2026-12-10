import { useEffect, useState } from 'react';

const EMPTY = { profiles: {}, versions: {}, totalMs: 0 };

/** Oynama süreleri (main'de haku-settings.json → playtime); oyun açıkken dakikada bir güncellenir */
export default function usePlaytime() {
  const [playtime, setPlaytime] = useState(EMPTY);

  useEffect(() => {
    const api = window.haku?.playtime;
    if (!api) return undefined;
    const apply = (p) => p && !p.error && setPlaytime(p);
    api.get().then(apply);
    const off = api.onUpdate(apply);
    // Oyun kapanınca son dilim de yazılmış olur
    const offExit = window.haku.game.onExit(() => api.get().then(apply));
    return () => {
      off();
      offExit();
    };
  }, []);

  return playtime;
}

/** 45900000 → "12h 45m" (çeviri anahtarlarıyla); hiç oynanmadıysa null */
export function formatPlaytime(t, ms) {
  if (!ms || ms < 0) return null;
  const totalMinutes = Math.floor(ms / 60000);
  if (totalMinutes < 1) return t('playtime.lessThanMinute');
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  if (h === 0) return t('playtime.minutes', { m });
  if (m === 0) return t('playtime.hours', { h });
  return t('playtime.hoursMinutes', { h, m });
}
