import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Check, CircleAlert, Globe, Loader2, Package, RotateCw, SendHorizontal, Server, X } from 'lucide-react';
import { hasTranslation, useLanguage } from '../i18n/LanguageContext.jsx';
import Avatar from './Avatar.jsx';
import { playError } from '../audio/sfx.js';
import { profileForWorld } from './QuickJoin.jsx';

const MESSAGE_MAX = 1000;
// Sohbet açıkken yeni mesajlar bu aralıkla yoklanır (realtime kapalı)
const POLL_MS = 4000;
const GROUP_GAP_MS = 5 * 60 * 1000;
// Kurulan paket mesajları → oluşturulan profil (sohbet yeniden açılınca tekrar "Install" çıkmasın)
const INSTALLED_KEY = 'haku.installedPacks';
const readInstalled = () => {
  try {
    const v = JSON.parse(localStorage.getItem(INSTALLED_KEY) ?? '{}');
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
};
const rememberInstalled = (messageId, profileId) => {
  const all = readInstalled();
  all[messageId] = profileId;
  // Sınırsız büyümesin
  const keys = Object.keys(all);
  for (const k of keys.slice(0, Math.max(0, keys.length - 200))) delete all[k];
  localStorage.setItem(INSTALLED_KEY, JSON.stringify(all));
};

/**
 * Sohbet paneli (Friends ekranının sağında açılır): bire bir sohbet ya da Squad sohbeti.
 * channel: {
 *   key, title, subtitle, avatar (öğe), aria, emptyText, placeholder,
 *   load(opts), send(body, attachment), markRead(), refresh(),
 *   senders: Map<userId, { username, avatarUrl }> | null (grup: mesajın üstünde gönderen adı),
 *   packFrom(message): kurulan paketin "kimden" bilgisi, canShareWorlds, headerActions, drawer
 * }
 */
export function DirectChat({ friend, social, headerActions = null, ...rest }) {
  const { t } = useLanguage();
  const { getMessages, sendMessage, markRead, refreshConversations } = social;
  const channel = {
    key: `dm:${friend.userId}`,
    title: `@${friend.username}`,
    subtitle: t('friends.chat.subtitle'),
    avatar: <Avatar name={friend.username} url={friend.avatarUrl} />,
    aria: t('friends.chat.aria', { username: friend.username }),
    emptyText: t('friends.chat.empty', { username: friend.username }),
    placeholder: t('friends.chat.placeholder', { username: friend.username }),
    load: (opts) => getMessages(friend.userId, opts),
    send: (body, attachment) => sendMessage(friend.userId, body, attachment),
    markRead: () => markRead(friend.userId),
    refresh: refreshConversations,
    senders: null,
    packFrom: () => friend.username,
    canShareWorlds: false,
    headerActions,
  };
  return <ChatPanel channel={channel} {...rest} />;
}

export default function ChatPanel({ channel, profiles, onOpenProfile, onClose, onJoinWorld, gameBusy = false }) {
  const { t } = useLanguage();
  const [messages, setMessages] = useState([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [draft, setDraft] = useState('');
  const [pending, setPending] = useState([]); // { tempId, body, attachment?, failed?, error? }
  const [picking, setPicking] = useState(false); // paket seçici açık mı
  const [sharing, setSharing] = useState(null); // { profileId } | { error }
  // mesaj id → { state: 'installing'|'done'|'error', profileId?, missing?, error? }
  const [installs, setInstalls] = useState(() =>
    Object.fromEntries(Object.entries(readInstalled()).map(([id, profileId]) => [id, { state: 'done', profileId, missing: [] }])),
  );
  const listRef = useRef(null);
  const inputRef = useRef(null);
  const stickToBottom = useRef(true);
  const preserveScroll = useRef(null);
  const [pickingWorld, setPickingWorld] = useState(false);
  // Kanal nesnesi her çizimde yenilenir; etkiler yalnızca anahtar değişince yeniden kurulsun
  const ch = useRef(channel);
  ch.current = channel;
  const chatKey = channel.key;
  const getMessages = useCallback((opts) => ch.current.load(opts), []);
  const sendMessage = useCallback((body, attachment) => ch.current.send(body, attachment), []);
  const markRead = useCallback(() => ch.current.markRead(), []);
  const refreshConversations = useCallback(() => ch.current.refresh?.(), []);

  const errorText = useCallback(
    (res) => {
      const key = `friends.errors.${res?.error}`;
      return hasTranslation(key) ? t(key) : (res?.message ?? t('friends.errors.unknown'));
    },
    [t],
  );

  /** Gelen mesajları id'ye göre birleştir, zamana göre sırala */
  const merge = useCallback((incoming, { prepend = false } = {}) => {
    if (!incoming?.length) return;
    setMessages((cur) => {
      const seen = new Set(cur.map((m) => m.id));
      const fresh = incoming.filter((m) => !seen.has(m.id));
      if (!fresh.length) return cur;
      const next = prepend ? [...fresh, ...cur] : [...cur, ...fresh];
      return next.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    });
  }, []);

  // İlk yükleme
  useEffect(() => {
    let alive = true;
    setMessages([]);
    setPending([]);
    setLoading(true);
    setLoadError(null);
    stickToBottom.current = true;
    getMessages().then((res) => {
      if (!alive) return;
      setLoading(false);
      if (!res || res.error) {
        setLoadError(res ?? { error: 'unknown' });
        return;
      }
      setMessages(res.messages);
      setHasMore(res.hasMore);
      if (res.messages.some((m) => !m.fromMe && !m.readAt)) markRead().then(() => refreshConversations());
    });
    inputRef.current?.focus();
    return () => {
      alive = false;
    };
  }, [chatKey, getMessages, markRead, refreshConversations]);

  // Yeni mesajları yokla
  const lastAt = messages.length ? messages[messages.length - 1].createdAt : null;
  const lastAtRef = useRef(lastAt);
  lastAtRef.current = lastAt;
  useEffect(() => {
    if (loading || loadError) return undefined;
    let busy = false;
    const tick = async () => {
      if (busy || document.visibilityState !== 'visible') return;
      busy = true;
      const res = await getMessages(lastAtRef.current ? { after: lastAtRef.current } : undefined);
      busy = false;
      if (!res || res.error) return;
      merge(res.messages);
      if (res.messages.some((m) => !m.fromMe)) markRead().then(() => refreshConversations());
    };
    const timer = setInterval(tick, POLL_MS);
    window.addEventListener('focus', tick);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', tick);
    };
  }, [chatKey, loading, loadError, getMessages, markRead, merge, refreshConversations]);

  // Kaydırma: en alttaysak yeni mesajda alta in; eski mesajlar yüklenince konumu koru
  useLayoutEffect(() => {
    const el = listRef.current;
    if (!el) return;
    if (preserveScroll.current != null) {
      el.scrollTop = el.scrollHeight - preserveScroll.current;
      preserveScroll.current = null;
    } else if (stickToBottom.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages, pending, loading]);

  const onScroll = () => {
    const el = listRef.current;
    if (el) stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
  };

  const loadOlder = async () => {
    if (loadingOlder || !messages.length) return;
    setLoadingOlder(true);
    const res = await getMessages({ before: messages[0].createdAt });
    setLoadingOlder(false);
    if (!res || res.error) return;
    const el = listRef.current;
    if (el) preserveScroll.current = el.scrollHeight - el.scrollTop;
    merge(res.messages, { prepend: true });
    setHasMore(res.hasMore);
  };

  const deliver = async (tempId, body, attachment) => {
    const res = await sendMessage(body, attachment);
    if (res?.ok) {
      setPending((p) => p.filter((x) => x.tempId !== tempId));
      merge([res.message]);
      refreshConversations();
    } else {
      playError();
      setPending((p) => p.map((x) => (x.tempId === tempId ? { ...x, failed: true, error: errorText(res) } : x)));
    }
  };

  const send = () => {
    const body = draft.trim();
    if (!body || body.length > MESSAGE_MAX) return;
    const tempId = `tmp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setPending((p) => [...p, { tempId, body }]);
    setDraft('');
    stickToBottom.current = true;
    deliver(tempId, body);
  };

  const retry = (item) => {
    setPending((p) => p.map((x) => (x.tempId === item.tempId ? { tempId: x.tempId, body: x.body, attachment: x.attachment } : x)));
    deliver(item.tempId, item.body, item.attachment);
  };

  // Oyun tarafı hataları (profiles.errors) da çevrilsin
  const packErrorText = (res) => {
    for (const key of [`friends.errors.${res?.error}`, `profiles.errors.${res?.error}`]) if (hasTranslation(key)) return t(key);
    return t('friends.errors.unknown');
  };

  /** Seçilen profilin Modrinth içeriğini paket olarak gönderir */
  const sharePack = async (profileId) => {
    setSharing({ profileId });
    const res = await window.haku?.profiles?.sharePack(profileId);
    if (!res?.ok) {
      playError();
      setSharing({ error: packErrorText(res ?? { error: 'desktopOnly' }) });
      return;
    }
    setSharing(null);
    setPicking(false);
    const tempId = `tmp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const body = t('friends.chat.pack.body', { name: res.pack.name });
    setPending((p) => [...p, { tempId, body, attachment: res.pack }]);
    stickToBottom.current = true;
    deliver(tempId, body, res.pack);
  };

  /** Dünya / sunucu duyurusu gönderir */
  const shareWorld = (world) => {
    setPickingWorld(false);
    const tempId = `tmp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const body = world.type === 'lan' ? t('squads.world.bodyLan') : t('squads.world.bodyServer', { name: world.name ?? world.address });
    setPending((p) => [...p, { tempId, body, attachment: world }]);
    stickToBottom.current = true;
    deliver(tempId, body, world);
  };

  const senderOf = (m) => (m.fromMe ? null : (channel.senders?.get(m.senderId) ?? null));

  const installPack = async (message) => {
    setInstalls((s) => ({ ...s, [message.id]: { state: 'installing' } }));
    const res = await profiles.installShared(message.attachment, ch.current.packFrom(message));
    if (res?.ok) {
      rememberInstalled(message.id, res.profile.id);
      setInstalls((s) => ({ ...s, [message.id]: { state: 'done', profileId: res.profile.id, missing: res.missing ?? [] } }));
    } else {
      playError();
      setInstalls((s) => ({ ...s, [message.id]: { state: 'error', error: packErrorText(res) } }));
    }
  };

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const over = draft.length > MESSAGE_MAX;

  return (
    <aside
      aria-label={channel.aria}
      className="animate-fade-in glass absolute inset-y-4 right-4 z-30 flex w-[400px] max-w-[calc(100%-2rem)] flex-col overflow-hidden rounded-2xl shadow-2xl shadow-black/60"
    >
      <header className="flex items-center gap-3 border-b border-white/5 px-4 py-3">
        {channel.avatar}
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-zinc-100">{channel.title}</p>
          <p className="truncate text-[11px] text-zinc-500">{channel.subtitle}</p>
        </div>
        {channel.headerActions}
        <button
          type="button"
          onClick={onClose}
          aria-label={t('common.close')}
          className="rounded-lg p-1.5 text-zinc-500 transition-colors hover:bg-white/5 hover:text-zinc-200"
        >
          <X className="size-4" />
        </button>
      </header>
      {channel.drawer}

      <div ref={listRef} onScroll={onScroll} className="min-h-0 flex-1 overflow-y-auto px-4 py-4" aria-live="polite">
        {loading ? (
          <div className="flex h-full items-center justify-center text-zinc-500">
            <Loader2 className="size-5 animate-spin" />
          </div>
        ) : loadError ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center">
            <CircleAlert className="size-5 text-rose-300" />
            <p className="text-sm text-zinc-300">{errorText(loadError)}</p>
          </div>
        ) : (
          <>
            {hasMore && (
              <div className="mb-3 flex justify-center">
                <button
                  type="button"
                  onClick={loadOlder}
                  disabled={loadingOlder}
                  className="flex items-center gap-1.5 rounded-full bg-white/5 px-3 py-1 text-[11px] font-semibold text-zinc-400 transition-colors hover:bg-white/10 hover:text-zinc-200 disabled:opacity-50"
                >
                  {loadingOlder && <Loader2 className="size-3 animate-spin" />}
                  {t('friends.chat.older')}
                </button>
              </div>
            )}
            {messages.length === 0 && pending.length === 0 && (
              <p className="mt-10 text-center text-sm text-zinc-500">{channel.emptyText}</p>
            )}
            <ol className="flex flex-col gap-1.5">
              {messages.map((m, i) => {
                const prev = messages[i - 1];
                const next = messages[i + 1];
                const showDay = !prev || dayKey(prev.createdAt) !== dayKey(m.createdAt);
                // Saat, aynı kişinin 5 dk içindeki ardışık mesaj grubunun yalnızca sonunda gösterilir
                const sameSender = (a, b) => a.fromMe === b.fromMe && (a.senderId ?? null) === (b.senderId ?? null);
                const endsGroup =
                  !next || !sameSender(next, m) || Date.parse(next.createdAt) - Date.parse(m.createdAt) > GROUP_GAP_MS || dayKey(next.createdAt) !== dayKey(m.createdAt);
                const startsGroup =
                  !prev || !sameSender(prev, m) || Date.parse(m.createdAt) - Date.parse(prev.createdAt) > GROUP_GAP_MS || showDay;
                const sender = channel.senders && !m.fromMe && startsGroup ? senderOf(m) : null;
                return (
                  <li key={m.id} className="flex flex-col">
                    {showDay && <p className="my-2 text-center text-[10px] font-semibold tracking-widest text-zinc-600 uppercase">{formatDay(m.createdAt, t)}</p>}
                    {channel.senders && !m.fromMe && startsGroup && (
                      <p className="mt-1 mb-0.5 flex items-center gap-1.5 px-1 text-[11px] font-semibold text-zinc-400">
                        <Avatar name={sender?.username ?? '?'} url={sender?.avatarUrl} size="xs" />
                        {sender?.username ? `@${sender.username}` : t('squads.formerMember')}
                      </p>
                    )}
                    {m.attachment?.kind === 'world' ? (
                      <WorldCard
                        world={m.attachment}
                        fromMe={m.fromMe}
                        from={m.fromMe ? null : (senderOf(m)?.username ?? null)}
                        time={endsGroup ? formatTime(m.createdAt) : null}
                        profiles={profiles?.profiles ?? []}
                        disabled={gameBusy}
                        onJoin={onJoinWorld}
                      />
                    ) : m.attachment ? (
                      <PackCard
                        pack={m.attachment}
                        fromMe={m.fromMe}
                        time={endsGroup ? formatTime(m.createdAt) : null}
                        install={
                          installs[m.id]?.state === 'done' && profiles?.loaded && !profiles.profiles.some((p) => p.id === installs[m.id].profileId)
                            ? undefined
                            : installs[m.id]
                        }
                        onInstall={profiles ? () => installPack(m) : null}
                        onOpen={(id) => onOpenProfile?.(id)}
                      />
                    ) : (
                      <Bubble fromMe={m.fromMe} body={m.body} time={endsGroup ? formatTime(m.createdAt) : null} title={formatTime(m.createdAt)} />
                    )}
                  </li>
                );
              })}
              {pending.map((p) => (
                <li key={p.tempId} className="flex flex-col">
                  {p.attachment?.kind === 'world' ? (
                    <WorldCard world={p.attachment} fromMe time={p.failed ? null : t('friends.chat.sending')} faded={!p.failed} profiles={[]} />
                  ) : p.attachment ? (
                    <PackCard pack={p.attachment} fromMe time={p.failed ? null : t('friends.chat.sending')} faded={!p.failed} />
                  ) : (
                    <Bubble fromMe body={p.body} time={p.failed ? null : t('friends.chat.sending')} faded={!p.failed} />
                  )}
                  {p.failed && (
                    <button
                      type="button"
                      onClick={() => retry(p)}
                      className="mt-1 flex items-center gap-1 self-end text-[11px] text-rose-300 hover:text-rose-200"
                    >
                      <RotateCw className="size-3" />
                      {p.error} · {t('friends.chat.retry')}
                    </button>
                  )}
                </li>
              ))}
            </ol>
          </>
        )}
      </div>

      {pickingWorld && <WorldPicker onPick={shareWorld} onClose={() => setPickingWorld(false)} />}

      {picking && (
        <PackPicker
          profiles={profiles?.profiles ?? []}
          sharing={sharing}
          onPick={sharePack}
          onClose={() => {
            setPicking(false);
            setSharing(null);
          }}
        />
      )}

      <form
        className="border-t border-white/5 p-3"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <div className="flex items-end gap-2">
          {profiles && (
            <button
              type="button"
              onClick={() => {
                setPicking((v) => !v);
                setPickingWorld(false);
                setSharing(null);
              }}
              disabled={Boolean(loadError)}
              aria-label={t('friends.chat.pack.attach')}
              aria-expanded={picking}
              title={t('friends.chat.pack.attach')}
              className={`flex size-10 shrink-0 items-center justify-center rounded-xl border transition-colors disabled:opacity-50 ${
                picking ? 'border-cyan-400/50 bg-cyan-400/10 text-cyan-200' : 'border-white/10 text-zinc-400 hover:bg-white/5 hover:text-zinc-100'
              }`}
            >
              <Package className="size-4" />
            </button>
          )}
          {channel.canShareWorlds && (
            <button
              type="button"
              onClick={() => {
                setPickingWorld((v) => !v);
                setPicking(false);
              }}
              disabled={Boolean(loadError)}
              aria-label={t('squads.world.attach')}
              aria-expanded={pickingWorld}
              title={t('squads.world.attach')}
              className={`flex size-10 shrink-0 items-center justify-center rounded-xl border transition-colors disabled:opacity-50 ${
                pickingWorld ? 'border-emerald-400/50 bg-emerald-400/10 text-emerald-200' : 'border-white/10 text-zinc-400 hover:bg-white/5 hover:text-zinc-100'
              }`}
            >
              <Globe className="size-4" />
            </button>
          )}
          <textarea
            ref={inputRef}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                send();
              }
            }}
            rows={1}
            maxLength={MESSAGE_MAX + 200}
            disabled={Boolean(loadError)}
            placeholder={channel.placeholder}
            aria-label={channel.placeholder}
            className="max-h-32 min-h-10 flex-1 resize-none rounded-xl border border-white/10 bg-zinc-950/60 px-3 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-cyan-400/50 focus:outline-none disabled:opacity-50 [field-sizing:content]"
          />
          <button
            type="submit"
            disabled={!draft.trim() || over || Boolean(loadError)}
            aria-label={t('friends.chat.send')}
            className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-cyan-400 text-zinc-950 transition-colors hover:bg-cyan-300 disabled:bg-white/5 disabled:text-zinc-600"
          >
            <SendHorizontal className="size-4" />
          </button>
        </div>
        <p className={`mt-1.5 flex justify-between text-[10px] ${over ? 'text-rose-300' : 'text-zinc-600'}`}>
          <span>{t('friends.chat.hint')}</span>
          {draft.length > MESSAGE_MAX - 200 && (
            <span className="tabular-nums">
              {draft.length}/{MESSAGE_MAX}
            </span>
          )}
        </p>
      </form>
    </aside>
  );
}

function Bubble({ fromMe, body, time, title, faded = false }) {
  return (
    <div className={`flex max-w-[85%] flex-col ${fromMe ? 'items-end self-end' : 'items-start self-start'} ${faded ? 'opacity-60' : ''}`}>
      <p
        title={title}
        className={`rounded-2xl px-3.5 py-2 text-sm break-words whitespace-pre-wrap select-text ${
          fromMe ? 'rounded-br-md bg-cyan-400/90 text-zinc-950' : 'rounded-bl-md bg-white/[0.07] text-zinc-100'
        }`}
      >
        {body}
      </p>
      {time && <span className="mt-0.5 px-1 text-[10px] text-zinc-600 tabular-nums">{time}</span>}
    </div>
  );
}

/** Profil seçici: seçilen profilin içeriği paket olarak gönderilir */
function PackPicker({ profiles, sharing, onPick, onClose }) {
  const { t } = useLanguage();
  const busyId = sharing?.profileId;
  return (
    <div className="animate-fade-in border-t border-white/5 bg-zinc-950/40 px-3 pt-3">
      <div className="mb-2 flex items-start justify-between gap-2">
        <div>
          <p className="text-xs font-semibold text-zinc-200">{t('friends.chat.pack.pickTitle')}</p>
          <p className="text-[11px] text-zinc-500">{t('friends.chat.pack.pickHint')}</p>
        </div>
        <button type="button" onClick={onClose} aria-label={t('common.close')} className="rounded-lg p-1 text-zinc-500 hover:bg-white/5 hover:text-zinc-200">
          <X className="size-3.5" />
        </button>
      </div>
      {profiles.length === 0 ? (
        <p className="pb-3 text-[11px] text-zinc-500">{t('friends.chat.pack.noProfiles')}</p>
      ) : (
        <ul className="max-h-44 space-y-1 overflow-y-auto pb-3">
          {profiles.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                disabled={Boolean(busyId)}
                onClick={() => onPick(p.id)}
                className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-white/5 disabled:opacity-60"
              >
                {busyId === p.id ? <Loader2 className="size-4 shrink-0 animate-spin text-cyan-300" /> : <Package className="size-4 shrink-0 text-zinc-500" />}
                <span className="min-w-0 flex-1 truncate text-sm text-zinc-200">{p.name}</span>
                <span className="shrink-0 text-[11px] text-zinc-500">
                  {p.mcVersion} · {p.loader}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {sharing?.error && (
        <p role="alert" className="flex items-start gap-1.5 pb-3 text-[11px] text-rose-300">
          <CircleAlert className="mt-px size-3 shrink-0" />
          {sharing.error}
        </p>
      )}
    </div>
  );
}

const LOADER_NAMES = { vanilla: 'Vanilla', fabric: 'Fabric', quilt: 'Quilt', forge: 'Forge', neoforge: 'NeoForge' };

/** Duyurulacak dünya seçici: açık LAN dünyan ve kayıtlı sunucuların */
function WorldPicker({ onPick, onClose }) {
  const { t } = useLanguage();
  const [state, setState] = useState(null); // { hosting, servers } | { error }
  useEffect(() => {
    let alive = true;
    window.haku?.social?.shareableWorlds?.().then((res) => alive && setState(res && !res.error ? res : { error: true }));
    return () => {
      alive = false;
    };
  }, []);
  const items = state && !state.error ? [...(state.hosting ? [state.hosting] : []), ...state.servers] : [];
  return (
    <div className="animate-fade-in border-t border-white/5 bg-zinc-950/40 px-3 pt-3">
      <div className="mb-2 flex items-start justify-between gap-2">
        <div>
          <p className="text-xs font-semibold text-zinc-200">{t('squads.world.pickTitle')}</p>
          <p className="text-[11px] text-zinc-500">{t('squads.world.pickHint')}</p>
        </div>
        <button type="button" onClick={onClose} aria-label={t('common.close')} className="rounded-lg p-1 text-zinc-500 hover:bg-white/5 hover:text-zinc-200">
          <X className="size-3.5" />
        </button>
      </div>
      {!state ? (
        <p className="flex justify-center pb-3 text-zinc-500">
          <Loader2 className="size-4 animate-spin" />
        </p>
      ) : items.length === 0 ? (
        <p className="pb-3 text-[11px] text-zinc-500">{t('squads.world.nothing')}</p>
      ) : (
        <ul className="max-h-44 space-y-1 overflow-y-auto pb-3">
          {items.map((w) => (
            <li key={`${w.type}:${w.address}`}>
              <button type="button" onClick={() => onPick(w)} className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-white/5">
                {w.type === 'lan' ? <Globe className="size-4 shrink-0 text-emerald-300" /> : <Server className="size-4 shrink-0 text-zinc-500" />}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm text-zinc-200">{w.type === 'lan' ? t('squads.world.yourWorld') : (w.name ?? w.address)}</span>
                  <span className="block truncate text-[11px] text-zinc-500">{w.type === 'lan' ? (w.name ?? t('squads.world.lanHint')) : w.address}</span>
                </span>
                {w.mcVersion && (
                  <span className="shrink-0 text-[11px] text-zinc-500">
                    {w.mcVersion} · {LOADER_NAMES[w.loader] ?? w.loader}
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Mesajdaki dünya / sunucu duyurusu; alıcı uygun profille tek tıkla katılır */
function WorldCard({ world, fromMe, from, time, faded = false, profiles, disabled = false, onJoin }) {
  const { t } = useLanguage();
  const lan = world.type === 'lan';
  const loader = world.loader ? (LOADER_NAMES[world.loader] ?? world.loader) : null;
  // Sürümü bilinen duyuru uyumlu profil ister; bilinmeyen sunucu seçili profil/sürümle açılır
  const needsProfile = Boolean(world.mcVersion && world.loader);
  const profile = needsProfile ? profileForWorld(profiles, { mcVersion: world.mcVersion, loader: world.loader, username: from ?? '' }, null) : null;
  const canShowJoin = onJoin && (!lan || !fromMe);
  const canJoin = canShowJoin && !disabled && (!needsProfile || profile);
  const Icon = lan ? Globe : Server;
  return (
    <div className={`flex w-[85%] flex-col ${fromMe ? 'items-end self-end' : 'items-start self-start'} ${faded ? 'opacity-60' : ''}`}>
      <div className={`w-full rounded-2xl border p-3 ${fromMe ? 'rounded-br-md border-emerald-400/30 bg-emerald-400/10' : 'rounded-bl-md border-white/10 bg-white/[0.05]'}`}>
        <div className="flex items-start gap-2.5">
          <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-emerald-400/15 text-emerald-300">
            <Icon className="size-4.5" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-[10px] font-semibold tracking-widest text-emerald-300/80 uppercase">{t(lan ? 'squads.world.labelLan' : 'squads.world.labelServer')}</p>
            <p className="truncate text-sm font-semibold text-zinc-100">{lan ? (world.name ?? t('squads.world.lanHint')) : (world.name ?? world.address)}</p>
            <p className="truncate text-[11px] text-zinc-400">
              {[!lan && world.name ? world.address : null, world.mcVersion ? `${t('common.minecraftVersion', { version: world.mcVersion })} · ${loader}` : null]
                .filter(Boolean)
                .join(' · ') || t('squads.world.anyVersion')}
            </p>
          </div>
        </div>
        {canShowJoin && (
          <div className="mt-3">
            {needsProfile && !profile && (
              <p className="mb-1.5 text-[11px] leading-snug text-amber-200/80">{t('squads.world.needsProfile', { version: world.mcVersion, loader })}</p>
            )}
            <button
              type="button"
              disabled={!canJoin}
              onClick={() => onJoin(world, profile, from)}
              title={profile ? t('quickJoin.friends.joinWith', { profile: profile.name }) : undefined}
              className="rounded-lg bg-emerald-400 px-3.5 py-1.5 text-xs font-semibold text-zinc-950 transition-colors hover:bg-emerald-300 disabled:bg-white/5 disabled:text-zinc-600"
            >
              {t('squads.world.join')}
            </button>
            {profile && <span className="ml-2 text-[11px] text-emerald-300/80">{t('quickJoin.friends.joinWith', { profile: profile.name })}</span>}
          </div>
        )}
      </div>
      {time && <span className="mt-0.5 px-1 text-[10px] text-zinc-600 tabular-nums">{time}</span>}
    </div>
  );
}

/** Mesajdaki mod paketi kartı; alıcı tek tıkla yeni profil olarak kurar */
function PackCard({ pack, fromMe, time, faded = false, install, onInstall, onOpen }) {
  const { t } = useLanguage();
  const count = (type) => pack.items.filter((it) => it.type === type).length;
  const counts = [
    ['mod', 'mods'],
    ['shader', 'shaders'],
    ['resourcepack', 'resourcepacks'],
  ]
    .map(([type, key]) => [key, count(type)])
    .filter(([, n]) => n > 0)
    .map(([key, n]) => t(`friends.chat.pack.${key}`, { count: n }));
  // Bağımlılıklar (ör. Fabric API) başlıklarda gösterilmez
  const titles = pack.items.filter((it) => !it.dependency).map((it) => it.title);
  const shown = titles.slice(0, 4);
  const state = install?.state;

  return (
    <div className={`flex w-[85%] flex-col ${fromMe ? 'items-end self-end' : 'items-start self-start'} ${faded ? 'opacity-60' : ''}`}>
      <div className={`w-full rounded-2xl border p-3 ${fromMe ? 'rounded-br-md border-cyan-400/30 bg-cyan-400/10' : 'rounded-bl-md border-white/10 bg-white/[0.05]'}`}>
        <div className="flex items-start gap-2.5">
          <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-cyan-400/15 text-cyan-300">
            <Package className="size-4.5" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-[10px] font-semibold tracking-widest text-cyan-300/80 uppercase">{t('friends.chat.pack.label')}</p>
            <p className="truncate text-sm font-semibold text-zinc-100">{pack.name}</p>
            <p className="text-[11px] text-zinc-400">
              {t('common.minecraftVersion', { version: pack.mcVersion })} · {LOADER_NAMES[pack.loader] ?? pack.loader}
            </p>
          </div>
        </div>
        <p className="mt-2 text-[11px] text-zinc-400">{counts.join(' · ')}</p>
        {shown.length > 0 && (
          <p className="mt-1 text-[11px] break-words text-zinc-500">
            {shown.join(', ')}
            {titles.length > shown.length && ` ${t('friends.chat.pack.more', { count: titles.length - shown.length })}`}
          </p>
        )}

        {!fromMe && onInstall && (
          <div className="mt-3">
            {state === 'installing' ? (
              <p className="flex items-center gap-1.5 text-[11px] text-cyan-200">
                <Loader2 className="size-3.5 animate-spin" />
                {t('friends.chat.pack.installing')}
              </p>
            ) : state === 'done' ? (
              <div className="space-y-1.5">
                <p className="flex items-center gap-1.5 text-[11px] text-emerald-300">
                  <Check className="size-3.5" />
                  {t('friends.chat.pack.installed')}
                </p>
                {install.missing?.length > 0 && <p className="text-[11px] text-amber-300/90">{t('friends.chat.pack.missing', { list: install.missing.join(', ') })}</p>}
                <button
                  type="button"
                  onClick={() => onOpen(install.profileId)}
                  className="rounded-lg bg-white/10 px-3 py-1.5 text-xs font-semibold text-zinc-100 transition-colors hover:bg-white/15"
                >
                  {t('friends.chat.pack.open')}
                </button>
              </div>
            ) : (
              <>
                {state === 'error' && (
                  <p role="alert" className="mb-1.5 flex items-start gap-1.5 text-[11px] text-rose-300">
                    <CircleAlert className="mt-px size-3 shrink-0" />
                    {install.error}
                  </p>
                )}
                <button
                  type="button"
                  onClick={onInstall}
                  className="rounded-lg bg-cyan-400 px-3.5 py-1.5 text-xs font-semibold text-zinc-950 transition-colors hover:bg-cyan-300"
                >
                  {t('friends.chat.pack.install')}
                </button>
              </>
            )}
          </div>
        )}
      </div>
      {time && <span className="mt-0.5 px-1 text-[10px] text-zinc-600 tabular-nums">{time}</span>}
    </div>
  );
}

const dayKey = (iso) => new Date(iso).toDateString();

function formatDay(iso, t) {
  const d = new Date(iso);
  const today = new Date();
  const yesterday = new Date(Date.now() - 86400000);
  if (d.toDateString() === today.toDateString()) return t('friends.chat.today');
  if (d.toDateString() === yesterday.toDateString()) return t('friends.chat.yesterday');
  return d.toLocaleDateString('en', { day: 'numeric', month: 'short', year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric' });
}

function formatTime(iso) {
  return new Date(iso).toLocaleTimeString('en', { hour: '2-digit', minute: '2-digit', hour12: false });
}
