import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { CircleAlert, Loader2, RotateCw, SendHorizontal, X } from 'lucide-react';
import { hasTranslation, useLanguage } from '../i18n/LanguageContext.jsx';
import Avatar from './Avatar.jsx';
import { playError } from '../audio/sfx.js';

const MESSAGE_MAX = 1000;
// Sohbet açıkken yeni mesajlar bu aralıkla yoklanır (realtime kapalı)
const POLL_MS = 4000;
const GROUP_GAP_MS = 5 * 60 * 1000;

/**
 * Bir arkadaşla sohbet paneli (Friends ekranının sağında açılır).
 * friend: { userId, username, avatarUrl }; social: useSocial() dönüşü.
 */
export default function ChatPanel({ friend, social, onClose }) {
  const { t } = useLanguage();
  const [messages, setMessages] = useState([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [draft, setDraft] = useState('');
  const [pending, setPending] = useState([]); // { tempId, body, failed?, error? }
  const listRef = useRef(null);
  const inputRef = useRef(null);
  const stickToBottom = useRef(true);
  const preserveScroll = useRef(null);
  const friendId = friend.userId;
  const { getMessages, sendMessage, markRead, refreshConversations } = social;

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
    getMessages(friendId).then((res) => {
      if (!alive) return;
      setLoading(false);
      if (!res || res.error) {
        setLoadError(res ?? { error: 'unknown' });
        return;
      }
      setMessages(res.messages);
      setHasMore(res.hasMore);
      if (res.messages.some((m) => !m.fromMe && !m.readAt)) markRead(friendId);
    });
    inputRef.current?.focus();
    return () => {
      alive = false;
    };
  }, [friendId, getMessages, markRead]);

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
      const res = await getMessages(friendId, lastAtRef.current ? { after: lastAtRef.current } : undefined);
      busy = false;
      if (!res || res.error) return;
      merge(res.messages);
      if (res.messages.some((m) => !m.fromMe)) markRead(friendId).then(() => refreshConversations());
    };
    const timer = setInterval(tick, POLL_MS);
    window.addEventListener('focus', tick);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', tick);
    };
  }, [friendId, loading, loadError, getMessages, markRead, merge, refreshConversations]);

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
    const res = await getMessages(friendId, { before: messages[0].createdAt });
    setLoadingOlder(false);
    if (!res || res.error) return;
    const el = listRef.current;
    if (el) preserveScroll.current = el.scrollHeight - el.scrollTop;
    merge(res.messages, { prepend: true });
    setHasMore(res.hasMore);
  };

  const deliver = async (tempId, body) => {
    const res = await sendMessage(friendId, body);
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
    setPending((p) => p.map((x) => (x.tempId === item.tempId ? { tempId: x.tempId, body: x.body } : x)));
    deliver(item.tempId, item.body);
  };

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const over = draft.length > MESSAGE_MAX;

  return (
    <aside
      aria-label={t('friends.chat.aria', { username: friend.username })}
      className="animate-fade-in glass absolute inset-y-4 right-4 z-30 flex w-[400px] max-w-[calc(100%-2rem)] flex-col overflow-hidden rounded-2xl shadow-2xl shadow-black/60"
    >
      <header className="flex items-center gap-3 border-b border-white/5 px-4 py-3">
        <Avatar name={friend.username} url={friend.avatarUrl} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-zinc-100">@{friend.username}</p>
          <p className="text-[11px] text-zinc-500">{t('friends.chat.subtitle')}</p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={t('common.close')}
          className="rounded-lg p-1.5 text-zinc-500 transition-colors hover:bg-white/5 hover:text-zinc-200"
        >
          <X className="size-4" />
        </button>
      </header>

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
              <p className="mt-10 text-center text-sm text-zinc-500">{t('friends.chat.empty', { username: friend.username })}</p>
            )}
            <ol className="flex flex-col gap-1.5">
              {messages.map((m, i) => {
                const prev = messages[i - 1];
                const next = messages[i + 1];
                const showDay = !prev || dayKey(prev.createdAt) !== dayKey(m.createdAt);
                // Saat, aynı kişinin 5 dk içindeki ardışık mesaj grubunun yalnızca sonunda gösterilir
                const endsGroup =
                  !next || next.fromMe !== m.fromMe || Date.parse(next.createdAt) - Date.parse(m.createdAt) > GROUP_GAP_MS || dayKey(next.createdAt) !== dayKey(m.createdAt);
                return (
                  <li key={m.id} className="flex flex-col">
                    {showDay && <p className="my-2 text-center text-[10px] font-semibold tracking-widest text-zinc-600 uppercase">{formatDay(m.createdAt, t)}</p>}
                    <Bubble fromMe={m.fromMe} body={m.body} time={endsGroup ? formatTime(m.createdAt) : null} title={formatTime(m.createdAt)} />
                  </li>
                );
              })}
              {pending.map((p) => (
                <li key={p.tempId} className="flex flex-col">
                  <Bubble fromMe body={p.body} time={p.failed ? null : t('friends.chat.sending')} faded={!p.failed} />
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

      <form
        className="border-t border-white/5 p-3"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <div className="flex items-end gap-2">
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
            placeholder={t('friends.chat.placeholder', { username: friend.username })}
            aria-label={t('friends.chat.placeholder', { username: friend.username })}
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
