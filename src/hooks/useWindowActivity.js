import { useEffect, useState } from 'react';

/**
 * Pencere küçültüldü mü, sayfa gizli mi, oyun çalışıyor mu?
 * Ağır işleri (video arka plan gibi) duraklatmak için kullanılır.
 */
export default function useWindowActivity() {
  const [minimized, setMinimized] = useState(false);
  const [hidden, setHidden] = useState(() => document.hidden);
  const [gameRunning, setGameRunning] = useState(false);

  useEffect(() => {
    const onVisibility = () => setHidden(document.hidden);
    document.addEventListener('visibilitychange', onVisibility);

    const offWindow = window.haku?.window?.onStateChange?.((s) => setMinimized(Boolean(s?.minimized || !s?.visible)));
    const offGame = window.haku?.game?.onStateChange?.((s) => setGameRunning(Boolean(s?.running)));

    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      offWindow?.();
      offGame?.();
    };
  }, []);

  return { minimized, hidden, gameRunning };
}
