import { useCallback, useEffect, useRef, useState } from 'react';

const EMPTY = { versions: [], latest: null, source: null };

/**
 * Mojang'ın resmi sürüm listesi (main süreci önbellekler ve ayarlardaki
 * snapshot / eski sürüm filtrelerini uygular).
 * source: 'network' | 'cache' (internet yok, kayıtlı liste) | 'local' (yalnızca kurulu sürümler)
 */
export default function useVersions({ showSnapshots, showOldVersions, enabled, flushSettings }) {
  const [data, setData] = useState(EMPTY);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const requestId = useRef(0);

  const load = useCallback(async (refresh = false) => {
    const game = window.haku?.game;
    if (!game) {
      setLoading(false);
      setError('desktopOnly');
      return;
    }
    const id = ++requestId.current;
    setLoading(true);
    // Filtre değişikliği henüz gönderilmediyse önce o gitsin (IPC sırası korunur)
    flushSettings?.();
    const res = await game.fetchVersions({ refresh });
    if (id !== requestId.current) return; // daha yeni bir istek var
    if (res?.error) {
      setError(res.error);
    } else {
      setError(null);
      setData({ versions: res.versions ?? [], latest: res.latest ?? null, source: res.source ?? null });
    }
    setLoading(false);
  }, [flushSettings]);

  // Filtre ayarları değişince yeniden iste (main ayarları zaten kaydetmiş olur)
  useEffect(() => {
    if (enabled) load(false);
  }, [enabled, showSnapshots, showOldVersions, load]);

  return { ...data, loading, error, reload: load };
}
