import { useCallback, useEffect, useRef, useState } from 'react';

const api = () => window.haku?.social;
const POLL_MS = 20000;

/**
 * Arkadaşların e4mc ile açtığı dünyalar. Yalnızca oturum açıkken ve `active` iken (panel açık)
 * sık yoklanır; kapalıyken dakikada bir (rozet için).
 */
export function useFriendWorlds(signedIn, active) {
  const [worlds, setWorlds] = useState([]);
  const [hosting, setHosting] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);
  const busy = useRef(false);

  const refresh = useCallback(async () => {
    if (!signedIn || busy.current || !api()?.listFriendWorlds) return;
    busy.current = true;
    setLoading(true);
    try {
      const res = await api().listFriendWorlds();
      if (res?.error) {
        setError(res.error);
        return;
      }
      setError(null);
      setWorlds(Array.isArray(res?.worlds) ? res.worlds : []);
      setHosting(res?.hosting ?? null);
    } finally {
      busy.current = false;
      setLoading(false);
    }
  }, [signedIn]);

  useEffect(() => {
    if (!signedIn) {
      setWorlds([]);
      setHosting(null);
      setError(null);
      return undefined;
    }
    refresh();
    const timer = setInterval(() => {
      if (!document.hidden) refresh();
    }, active ? POLL_MS : POLL_MS * 3);
    return () => clearInterval(timer);
  }, [signedIn, active, refresh]);

  return { worlds, hosting, error, loading, refresh };
}
