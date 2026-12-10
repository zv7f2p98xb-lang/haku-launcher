import { useCallback, useEffect, useRef, useState } from 'react';

const api = () => window.haku?.social;
const EMPTY_LISTS = { friends: [], incoming: [], outgoing: [] };
// Oturum açıkken arkadaş listesi arka planda bu aralıkla yenilenir (realtime kapalı)
const POLL_MS = 60 * 1000;

/**
 * Haku hesabı ve arkadaşlar (ana süreçteki electron/social).
 * Aksiyonlar ana sürecin yanıtını döner: başarıda { ok: true, … }, hatada { error, message }.
 */
export function useSocial() {
  // { user: { id, email, username } | null, configured, offline? } — null: henüz yüklenmedi
  const [session, setSession] = useState(null);
  const [lists, setLists] = useState(EMPTY_LISTS);
  const [listsLoading, setListsLoading] = useState(false);
  const [listsError, setListsError] = useState(null);
  const user = session?.user ?? null;
  const signedIn = Boolean(user);
  const inFlight = useRef(null);

  const loadSession = useCallback(async () => {
    const res = await api()?.getSession();
    if (!res) {
      setSession({ user: null, configured: false });
      return null;
    }
    if (res.error) {
      setSession({ user: null, configured: res.error !== 'notConfigured', error: res.error });
      return null;
    }
    setSession(res);
    return res;
  }, []);

  /** Arkadaş listelerini çeker; aynı anda tek istek. */
  const refresh = useCallback(async () => {
    if (!api()) return null;
    if (inFlight.current) return inFlight.current;
    setListsLoading(true);
    inFlight.current = (async () => {
      const res = await api().listFriends();
      if (res?.error) {
        setListsError(res);
        // Oturum sunucuda düşmüşse çıkış durumuna geç
        if (res.error === 'notSignedIn') {
          setSession((s) => ({ ...(s ?? { configured: true }), user: null }));
          setLists(EMPTY_LISTS);
        }
      } else if (res) {
        setListsError(null);
        setLists(res);
      }
      return res;
    })();
    try {
      return await inFlight.current;
    } finally {
      inFlight.current = null;
      setListsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadSession();
  }, [loadSession]);

  // Oturum açılınca listeyi çek; açıkken periyodik ve pencere odaklanınca yenile
  useEffect(() => {
    if (!signedIn) {
      setLists(EMPTY_LISTS);
      setListsError(null);
      return undefined;
    }
    refresh();
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') refresh();
    }, POLL_MS);
    const onFocus = () => refresh();
    window.addEventListener('focus', onFocus);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [signedIn, user?.id, refresh]);

  const checkUsername = useCallback((username) => api()?.checkUsername(username), []);

  const signUp = useCallback(async (form) => {
    const res = await api()?.signUp(form);
    if (res?.ok && res.user) setSession({ user: res.user, configured: true });
    return res;
  }, []);

  const signIn = useCallback(async (form) => {
    const res = await api()?.signIn(form);
    if (res?.ok && res.user) setSession({ user: res.user, configured: true });
    return res;
  }, []);

  const signOut = useCallback(async () => {
    const res = await api()?.signOut();
    setSession((s) => ({ ...(s ?? { configured: true }), user: null }));
    setLists(EMPTY_LISTS);
    return res;
  }, []);

  /** Değişiklik yapan aksiyonlardan sonra listeyi yenile */
  const mutate = useCallback(
    (call) =>
      async (...args) => {
        const res = await call(...args);
        if (res?.ok) await refresh();
        return res;
      },
    [refresh],
  );

  /** Profil fotoğrafı: ana süreç dosya seçtirir ve yükler; başarıda oturumdaki kullanıcı güncellenir */
  const updateAvatar = useCallback(
    (call) => async () => {
      const res = await call();
      if (res?.ok && res.user) setSession((s) => ({ ...(s ?? { configured: true }), user: res.user }));
      return res;
    },
    [],
  );
  const chooseAvatar = useCallback(() => updateAvatar(() => api()?.chooseAvatar())(), [updateAvatar]);
  const removeAvatar = useCallback(() => updateAvatar(() => api()?.removeAvatar())(), [updateAvatar]);

  const sendFriendRequest = useCallback((username) => mutate((u) => api()?.sendFriendRequest(u))(username), [mutate]);
  const acceptRequest = useCallback((id) => mutate((x) => api()?.acceptRequest(x))(id), [mutate]);
  const removeFriendship = useCallback((id) => mutate((x) => api()?.removeFriendship(x))(id), [mutate]);

  return {
    session,
    loaded: session !== null,
    configured: session?.configured ?? false,
    offline: Boolean(session?.offline),
    user,
    ...lists,
    listsLoading,
    listsError,
    reloadSession: loadSession,
    refresh,
    checkUsername,
    signUp,
    signIn,
    signOut,
    sendFriendRequest,
    acceptRequest,
    removeFriendship,
    chooseAvatar,
    removeAvatar,
  };
}
