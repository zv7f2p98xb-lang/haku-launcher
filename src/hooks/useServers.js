import { useCallback, useEffect, useRef, useState } from 'react';

const api = () => window.haku?.servers;
// Aynı sunucu 30 saniyeden sık sorgulanmaz
const PING_TTL_MS = 30_000;

/** Hızlı Sunucu Girişi için favori sunucular ve durumları */
export default function useServers() {
  const [servers, setServers] = useState([]);
  const [status, setStatus] = useState({}); // address → { loading } | ping sonucu
  const pingedAt = useRef({});

  const apply = (res) => {
    if (res && !res.error && Array.isArray(res.servers)) setServers(res.servers);
    return res;
  };

  useEffect(() => {
    api()?.list().then(apply);
  }, []);

  const ping = useCallback(async (address, force = false) => {
    const now = Date.now();
    if (!force && now - (pingedAt.current[address] ?? 0) < PING_TTL_MS) return;
    pingedAt.current[address] = now;
    setStatus((s) => ({ ...s, [address]: { ...s[address], loading: true } }));
    const res = await api()?.ping(address);
    setStatus((s) => ({ ...s, [address]: res && !res.error ? res : { online: false } }));
  }, []);

  const pingAll = useCallback((force = false) => servers.forEach((s) => ping(s.address, force)), [servers, ping]);

  const add = useCallback(async (entry) => {
    const res = apply(await api()?.add(entry));
    if (res?.server) ping(res.server.address, true);
    return res;
  }, [ping]);

  const remove = useCallback(async (id) => apply(await api()?.remove(id)), []);
  const update = useCallback(async (id, patch) => apply(await api()?.update(id, patch)), []);
  const reload = useCallback(async () => apply(await api()?.list()), []);

  return { servers, status, ping, pingAll, add, remove, update, reload };
}
