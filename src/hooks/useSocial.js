import { useCallback, useEffect, useRef, useState } from 'react';

const api = () => window.haku?.social;
const EMPTY_LISTS = { friends: [], incoming: [], outgoing: [] };
// Oturum açıkken arkadaş listesi arka planda bu aralıkla yenilenir (realtime kapalı)
const POLL_MS = 60 * 1000;
// Konuşma özetleri (okunmamış mesaj sayıları) daha sık yoklanır
const CONVO_POLL_MS = 15 * 1000;
const EMPTY_CONVOS = { byFriend: {}, unreadTotal: 0, error: null };
const EMPTY_SQUADS = { list: [], unreadTotal: 0, error: null, loaded: false };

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
  const [convos, setConvos] = useState(EMPTY_CONVOS);
  const [squads, setSquads] = useState(EMPTY_SQUADS);

  /** Squads: son mesaj ve okunmamışlarla */
  const refreshSquads = useCallback(async () => {
    const res = await api()?.listSquads?.();
    if (!res) return null;
    if (res.error) {
      setSquads((s) => ({ ...s, error: res.error, loaded: true }));
      return res;
    }
    setSquads({ list: res.squads, unreadTotal: res.unreadTotal, error: null, loaded: true });
    return res;
  }, []);

  /** Konuşma özetlerini çeker: arkadaş kullanıcı id'si → { lastBody, lastAt, lastFromMe, unread } */
  const refreshConversations = useCallback(async () => {
    const res = await api()?.listConversations?.();
    if (!res) return null;
    if (res.error) {
      setConvos((c) => ({ ...c, error: res.error }));
      return res;
    }
    const byFriend = {};
    for (const c of res.conversations) byFriend[c.friendId] = c;
    setConvos({ byFriend, unreadTotal: res.unreadTotal, error: null });
    return res;
  }, []);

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

  useEffect(() => {
    if (!signedIn) {
      setConvos(EMPTY_CONVOS);
      setSquads(EMPTY_SQUADS);
      return undefined;
    }
    const all = () => {
      refreshConversations();
      refreshSquads();
    };
    all();
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') all();
    }, CONVO_POLL_MS);
    const onFocus = all;
    window.addEventListener('focus', onFocus);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [signedIn, user?.id, refreshConversations, refreshSquads]);

  const getMessages = useCallback((friendId, opts) => api()?.getMessages(friendId, opts), []);

  // --- Squads ---
  const getSquadMessages = useCallback((id, opts) => api()?.getSquadMessages(id, opts), []);
  const sendSquadMessage = useCallback((id, body, attachment) => api()?.sendSquadMessage(id, body, attachment), []);
  const markSquadRead = useCallback(async (id) => {
    setSquads((s) => {
      const cur = s.list.find((x) => x.id === id);
      if (!cur?.unread) return s;
      return { ...s, list: s.list.map((x) => (x.id === id ? { ...x, unread: 0 } : x)), unreadTotal: Math.max(0, s.unreadTotal - cur.unread) };
    });
    return api()?.markSquadRead(id);
  }, []);
  /** Grubu değiştiren işlemler: başarılıysa listeyi yenile */
  const squadAction = useCallback(
    (name) =>
      async (...args) => {
        const res = await api()?.[name](...args);
        if (res?.ok) await refreshSquads();
        return res;
      },
    [refreshSquads],
  );
  const sendMessage = useCallback((friendId, body, attachment) => api()?.sendMessage(friendId, body, attachment), []);
  const markRead = useCallback(
    async (friendId) => {
      // Rozet hemen düşsün; sunucu yanıtından sonra özet tazelenir
      setConvos((c) => {
        const cur = c.byFriend[friendId];
        if (!cur?.unread) return c;
        return { ...c, byFriend: { ...c.byFriend, [friendId]: { ...cur, unread: 0 } }, unreadTotal: Math.max(0, c.unreadTotal - cur.unread) };
      });
      const res = await api()?.markRead(friendId);
      return res;
    },
    [],
  );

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

  /** Profil fotoğrafı değişince oturumdaki kullanıcı güncellenir */
  const updateAvatar = useCallback(
    (call) => async () => {
      const res = await call();
      if (res?.ok && res.user) setSession((s) => ({ ...(s ?? { configured: true }), user: res.user }));
      return res;
    },
    [],
  );
  // Fotoğraf iki adımda: seç (önizleme döner) → kırpma penceresinde onayla ve yükle
  const pickAvatar = useCallback(() => api()?.pickAvatar(), []);
  const uploadAvatar = useCallback((id, crop) => updateAvatar(() => api()?.uploadAvatar(id, crop))(), [updateAvatar]);
  const discardAvatar = useCallback(() => api()?.discardAvatar(), []);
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
    pickAvatar,
    uploadAvatar,
    discardAvatar,
    removeAvatar,
    conversations: convos.byFriend,
    unreadMessages: convos.unreadTotal + squads.unreadTotal,
    squads: squads.list,
    squadsLoaded: squads.loaded,
    squadsError: squads.error,
    refreshSquads,
    getSquadMessages,
    sendSquadMessage,
    markSquadRead,
    createSquad: squadAction('createSquad'),
    addSquadMembers: squadAction('addSquadMembers'),
    removeSquadMember: squadAction('removeSquadMember'),
    leaveSquad: squadAction('leaveSquad'),
    renameSquad: squadAction('renameSquad'),
    deleteSquad: squadAction('deleteSquad'),
    messagesError: convos.error,
    refreshConversations,
    getMessages,
    sendMessage,
    markRead,
  };
}
