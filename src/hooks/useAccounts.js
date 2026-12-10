import { useCallback, useEffect, useState } from 'react';

const api = () => window.haku?.accounts;
const EMPTY = { active: 'offline', microsoft: [], secureStorage: true };

/**
 * Hesaplar: offline (Ayarlar'daki kullanıcı adı) + Microsoft hesapları.
 * active: 'offline' ya da Microsoft hesabının UUID'si.
 */
export default function useAccounts() {
  const [state, setState] = useState(EMPTY);
  const [loaded, setLoaded] = useState(false);
  const [signingIn, setSigningIn] = useState(false);

  const apply = (res) => {
    if (res && !res.error && Array.isArray(res.microsoft)) setState({ active: res.active, microsoft: res.microsoft, secureStorage: res.secureStorage });
    return res;
  };

  const reload = useCallback(async () => {
    const accounts = api();
    if (!accounts) return;
    apply(await accounts.list());
    setLoaded(true);
  }, []);

  useEffect(() => {
    reload();
  }, [reload]);

  const login = useCallback(async () => {
    const accounts = api();
    if (!accounts) return { error: 'desktopOnly' };
    setSigningIn(true);
    try {
      return apply(await accounts.login());
    } finally {
      setSigningIn(false);
    }
  }, []);

  const setActive = useCallback(async (id) => apply(await api()?.setActive(id)), []);
  const remove = useCallback(async (uuid) => apply(await api()?.remove(uuid)), []);

  const activeAccount = state.active === 'offline' ? null : (state.microsoft.find((a) => a.uuid === state.active) ?? null);

  return { ...state, activeAccount, loaded, signingIn, reload, login, setActive, remove };
}
