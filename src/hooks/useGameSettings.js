import { useCallback, useEffect, useRef, useState } from 'react';

// electron/game/game-settings.js içindeki varsayılanlarla aynı. Asıl kaynak main süreci;
// bunlar yalnızca ayarlar yüklenene kadar ve tarayıcıda (Electron dışında) kullanılır.
export const GAME_DEFAULTS = {
  username: '',
  ramMb: 4096,
  javaPath: '',
  jvmArgs: '',
  resolution: { width: 854, height: 480, fullscreen: false },
  isolateVersions: false,
  showSnapshots: false,
  showOldVersions: false,
  launcherBehavior: 'minimize',
  showConsole: false,
  lowPowerMode: false,
  uiSounds: true,
  uiSoundVolume: 50,
};

const MIGRATED_KEY = 'haku.gameSettingsMigrated';
const SAVE_DELAY_MS = 300;

const api = () => window.haku?.game;

function readLegacy(key) {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null');
  } catch {
    return null;
  }
}

/**
 * haku-settings.json'daki oyun ayarları. Değişiklikler arayüze anında yansır,
 * main sürecine kısa bir gecikmeyle (yazarken her tuşta değil) toplu gönderilir.
 */
export default function useGameSettings() {
  const [settings, setSettings] = useState(GAME_DEFAULTS);
  const [gameDir, setGameDir] = useState('');
  // { totalMb, maxMb }: bu bilgisayarın belleği ve oyuna verilebilecek üst sınır (tarayıcıda null)
  const [memory, setMemory] = useState(null);
  // Kayıtlı RAM sınırı aştığı için düşürüldüyse { fromMb, toMb }
  const [ramAdjusted, setRamAdjusted] = useState(null);
  const [loaded, setLoaded] = useState(() => !api());
  const pending = useRef({});
  const timer = useRef(null);

  useEffect(() => {
    const game = api();
    if (!game) return undefined;
    let alive = true;

    (async () => {
      let res = await game.getSettings();
      // Tek seferlik taşıma: eski sürümde kullanıcı adı ve RAM localStorage'da tutuluyordu
      if (res?.settings && !localStorage.getItem(MIGRATED_KEY)) {
        const patch = {};
        const username = readLegacy('haku.username');
        const ramGb = readLegacy('haku.ram');
        if (typeof username === 'string' && username && !res.settings.username) patch.username = username;
        if (Number.isFinite(ramGb)) patch.ramMb = Math.round(ramGb) * 1024;
        if (Object.keys(patch).length) res = { ...res, ...(await game.updateSettings(patch)) };
        localStorage.setItem(MIGRATED_KEY, '1');
        localStorage.removeItem('haku.username');
        localStorage.removeItem('haku.ram');
      }
      if (!alive) return;
      if (res?.settings) setSettings(res.settings);
      setGameDir(res?.gameDir ?? '');
      setMemory(res?.memory ?? null);
      setRamAdjusted(res?.ramAdjusted ?? null);
      setLoaded(true);
    })();

    return () => {
      alive = false;
    };
  }, []);

  /** Bekleyen değişiklikleri hemen gönderir (ör. OYNA'ya basılmadan önce). */
  const flush = useCallback(() => {
    clearTimeout(timer.current);
    const patch = pending.current;
    pending.current = {};
    if (Object.keys(patch).length) return api()?.updateSettings(patch);
    return undefined;
  }, []);

  // Pencere kapanırken ya da bileşen kaldırılırken kaybolmasın
  useEffect(() => {
    window.addEventListener('beforeunload', flush);
    return () => {
      window.removeEventListener('beforeunload', flush);
      flush();
    };
  }, [flush]);

  const update = useCallback(
    (patch) => {
      setSettings((s) => ({ ...s, ...patch, resolution: { ...s.resolution, ...patch.resolution } }));
      if ('ramMb' in patch) setRamAdjusted(null);
      const next = { ...pending.current, ...patch };
      if (patch.resolution) next.resolution = { ...pending.current.resolution, ...patch.resolution };
      pending.current = next;
      clearTimeout(timer.current);
      timer.current = setTimeout(flush, SAVE_DELAY_MS);
    },
    [flush],
  );

  /** Main'in döndürdüğü güncel ayarları doğrudan uygular (ör. Java seçme diyaloğundan sonra). */
  const replace = useCallback((next) => {
    if (next) setSettings(next);
  }, []);

  return { settings, gameDir, memory, ramAdjusted, loaded, update, replace, flush };
}
