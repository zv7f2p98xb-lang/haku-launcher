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
  const [hostingStatus, setHostingStatus] = useState('idle');
  const [hostingError, setHostingError] = useState(null);
  const [realtimeConnected, setRealtimeConnected] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [upload, setUpload] = useState(null); // kendi dosyaların yükleniyorsa { done, count }
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);
  const busy = useRef(false);
  const worldsCountRef = useRef(0);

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
      const nextWorlds = Array.isArray(res?.worlds) ? res.worlds : [];
      worldsCountRef.current = nextWorlds.length;
      setWorlds(nextWorlds);
      setHosting(res?.hosting ?? null);
      setHostingStatus(res?.hostingStatus ?? (res?.hosting ? 'hosted' : 'idle'));
      setHostingError(res?.hostingError ?? null);
      setUpload(res?.upload ?? null);
      if (typeof res?.realtimeConnected === 'boolean') setRealtimeConnected(res.realtimeConnected);
    } finally {
      busy.current = false;
      setLoading(false);
    }
  }, [signedIn]);

  const retryAnnounce = useCallback(async () => {
    if (!signedIn || !api()?.retryAnnounceWorld) return;
    setRetrying(true);
    setHostingStatus('announcing');
    setHostingError(null);
    try {
      const res = await api().retryAnnounceWorld();
      if (res?.hostingStatus) {
        setHostingStatus(res.hostingStatus);
        setHostingError(res.hostingError ?? null);
      }
      await refresh();
    } finally {
      setRetrying(false);
    }
  }, [signedIn, refresh]);

  useEffect(() => {
    if (!signedIn || !api()?.onFriendWorldsChanged) return undefined;
    return api().onFriendWorldsChanged((ev) => {
      if (typeof ev?.realtimeConnected === 'boolean') setRealtimeConnected(ev.realtimeConnected);
      if (ev && 'upload' in ev) setUpload(ev.upload ?? null);
      if (ev?.changed) refresh();
    });
  }, [signedIn, refresh]);

  useEffect(() => {
    if (!signedIn) {
      worldsCountRef.current = 0;
      setWorlds([]);
      setHosting(null);
      setHostingStatus('idle');
      setHostingError(null);
      setRealtimeConnected(false);
      setRetrying(false);
      setUpload(null);
      setError(null);
      return undefined;
    }
    refresh();
    // Realtime bağlıyken rutin polling yapılmaz; yalnızca liste doluyken 60 sn'de bir TTL temizliği yapılır
    if (realtimeConnected) {
      const ttlTimer = setInterval(() => {
        if (!document.hidden && worldsCountRef.current > 0) refresh();
      }, POLL_MS * 3);
      return () => clearInterval(ttlTimer);
    }
    const timer = setInterval(() => {
      if (!document.hidden) refresh();
    }, active ? POLL_MS : POLL_MS * 3);
    return () => clearInterval(timer);
  }, [signedIn, active, realtimeConnected, refresh]);

  return { worlds, hosting, hostingStatus, hostingError, realtimeConnected, retrying, retryAnnounce, upload, error, loading, refresh };
}
