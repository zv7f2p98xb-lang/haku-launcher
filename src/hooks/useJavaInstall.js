import { useCallback, useEffect, useState } from 'react';

const api = () => window.haku?.game;

/** Haku'nun taşınabilir Java'sını uygulama içinden kurar; ilerlemeyi izler */
export function useJavaInstall() {
  const [installing, setInstalling] = useState(null); // ana sürüm
  const [progress, setProgress] = useState(null); // { received, total }
  const [error, setError] = useState(null);

  useEffect(() => api()?.onJavaProgress?.((p) => setProgress({ received: p.received, total: p.total })), []);

  const install = useCallback(async (required) => {
    if (!api()?.installJava) return { error: 'desktopOnly' };
    setInstalling(required);
    setProgress(null);
    setError(null);
    const res = await api().installJava(required);
    setInstalling(null);
    setProgress(null);
    if (res?.error) setError(res.error);
    return res;
  }, []);

  const percent = progress?.total > 0 ? Math.min(100, Math.floor((progress.received / progress.total) * 100)) : null;
  return { installing, percent, error, install };
}
