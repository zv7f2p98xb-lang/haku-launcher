import { useCallback, useEffect, useState } from 'react';

const IDLE = { phase: 'idle', action: null, versionId: null, busy: false, running: false };
const api = () => window.haku?.game;

/**
 * Minecraft indirme/başlatma durumu (main sürecindeki electron/game/launcher.js'ten).
 * App seviyesinde tutulur ki sekme değişince ilerleme kaybolmasın.
 *
 * phase: idle | preparing | verifying | downloading | launching | running
 */
export default function useGame() {
  const [state, setState] = useState(IDLE);
  const [progress, setProgress] = useState(null);
  const [launchError, setLaunchError] = useState(null);
  const [repairResult, setRepairResult] = useState(null);
  const [lastExit, setLastExit] = useState(null);

  useEffect(() => {
    const game = api();
    if (!game) return undefined;

    // Arayüz yeniden yüklendiyse (ör. geliştirmede) süren işlemi kaçırmamak için
    game.getState().then((s) => s && !s.error && setState(s));

    const offs = [
      game.onStateChange((s) => {
        setState(s);
        if (s.phase === 'idle' || s.phase === 'running') setProgress(null);
      }),
      game.onProgress(setProgress),
      game.onExit((e) => setLastExit({ ...e, at: Date.now() })),
    ];
    return () => offs.forEach((off) => off());
  }, []);

  const launch = useCallback(async (versionId) => {
    setLaunchError(null);
    const game = api();
    if (!game) {
      setLaunchError({ error: 'desktopOnly' });
      return;
    }
    const res = await game.launch(versionId);
    if (res?.error) setLaunchError({ ...res, versionId });
  }, []);

  const repair = useCallback(async (versionId) => {
    setRepairResult(null);
    const game = api();
    if (!game) {
      setRepairResult({ error: 'desktopOnly' });
      return;
    }
    setRepairResult({ ...(await game.repair(versionId)), versionId });
  }, []);

  return {
    ...state,
    progress,
    launch,
    repair,
    launchError,
    clearLaunchError: useCallback(() => setLaunchError(null), []),
    repairResult,
    clearRepairResult: useCallback(() => setRepairResult(null), []),
    lastExit,
  };
}
