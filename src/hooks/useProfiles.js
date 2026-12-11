import { useCallback, useEffect, useState } from 'react';

const api = () => window.haku?.profiles;

/**
 * Profiller (vanilla / Fabric / Quilt / Forge / NeoForge) ve onlarla ilgili uzun işlemler.
 * App seviyesinde tutulur ki sekme değişince süren kurulumun ilerlemesi kaybolmasın.
 *
 * progress: { [profileId]: { kind: 'loader'|'files'|'overrides'|'mod', title?, current, total } }
 */
export default function useProfiles() {
  const [profiles, setProfiles] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [progress, setProgress] = useState({});

  const reload = useCallback(async () => {
    const res = await api()?.list();
    if (res?.profiles) setProfiles(res.profiles);
    setLoaded(true);
  }, []);

  useEffect(() => {
    const profilesApi = api();
    if (!profilesApi) {
      setLoaded(true);
      return undefined;
    }
    reload();
    return profilesApi.onProgress((p) => setProgress((prev) => ({ ...prev, [p.profileId]: p })));
  }, [reload]);

  const clearProgress = (id) =>
    setProgress((prev) => {
      if (!(id in prev)) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });

  /** Uzun süren işlemi çalıştırır; sonunda listeyi yeniler. Sonuç ({ error } dahil) döner. */
  const run = useCallback(
    async (call) => {
      if (!api()) return { error: 'desktopOnly' };
      const res = await call(api());
      await reload();
      if (res?.profile) clearProgress(res.profile.id);
      return res;
    },
    [reload],
  );

  const create = useCallback((input) => run((a) => a.create(input)), [run]);
  const importModpack = useCallback((path) => run((a) => a.importModpack(path)), [run]);
  const rename = useCallback((id, name) => run((a) => a.rename(id, name)), [run]);
  const remove = useCallback((id, opts) => run((a) => a.remove(id, opts)), [run]);
  // Arkadaştan mesajla gelen paketi yeni profile kurar
  const installShared = useCallback((pack, from) => run((a) => a.installShared(pack, from)), [run]);

  return {
    profiles,
    loaded,
    progress,
    reload,
    create,
    importModpack,
    rename,
    remove,
    installShared,
    clearProgress: useCallback(clearProgress, []),
  };
}
