import { useCallback, useEffect, useState } from 'react';

const api = window.haku?.background;

/** public/default-bg.mp4 — dev'de Vite, üretimde dist/ içinden sunulur. */
export const DEFAULT_BACKGROUND = `${import.meta.env.BASE_URL}default-bg.mp4`;

/**
 * Seçili canlı arka planı main process'ten okur ve değiştirir.
 * Kalıcı kayıt main tarafında (userData/haku-settings.json) tutulur.
 */
export default function useLiveBackground() {
  const [custom, setCustom] = useState(null); // { url, name } | null
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    let alive = true;
    api
      ?.get()
      .then((res) => alive && setCustom(res?.background ?? null))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const run = useCallback(async (action) => {
    if (!api) return;
    setBusy(true);
    setError(null);
    try {
      const res = await action();
      if (res?.error) setError(res.error);
      else if (!res?.canceled) setCustom(res?.background ?? null);
    } catch {
      setError('unknown');
    } finally {
      setBusy(false);
    }
  }, []);

  /** labels: seçili dildeki diyalog metinleri { title, button, filter } */
  const choose = useCallback((labels) => run(() => api.choose(labels)), [run]);
  const reset = useCallback(() => run(() => api.reset()), [run]);
  /** Haku Galerisi bir duvar kağıdı uyguladı / sildi: { url, name, kind, galleryId } | null */
  const setBackground = useCallback((bg) => setCustom(bg ?? null), []);

  return {
    src: custom?.url ?? DEFAULT_BACKGROUND,
    custom,
    available: Boolean(api),
    busy,
    /** Hata kodu (settings.background.errors.<kod>) veya null */
    error,
    choose,
    reset,
    setBackground,
  };
}
