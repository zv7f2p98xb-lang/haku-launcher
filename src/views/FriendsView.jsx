import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AtSign,
  Camera,
  Check,
  CircleAlert,
  CircleCheck,
  Clock,
  Eye,
  CloudOff,
  Gamepad2,
  Globe,
  Inbox,
  Loader2,
  LogIn,
  LogOut,
  MessageCircle,
  RefreshCw,
  Send,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { hasTranslation, useLanguage } from '../i18n/LanguageContext.jsx';
import { INPUT_CLASS, PRIMARY_BUTTON, SECONDARY_BUTTON, ToggleRow } from '../components/ui.jsx';
import Avatar from '../components/Avatar.jsx';
import { DirectChat } from '../components/ChatPanel.jsx';
import { SquadChat, SquadsSection } from '../components/Squads.jsx';
import AvatarCropDialog from '../components/AvatarCropDialog.jsx';
import { VoiceBadge, VoiceJoinButton } from '../components/Voice.jsx';
import { playError, playSuccess } from '../audio/sfx.js';

const USERNAME_RE = /^[a-zA-Z0-9_]{3,20}$/;
const PASSWORD_MIN = 6;
const CHECK_DELAY_MS = 400;
const CONFIRM_MS = 3000;

/** Ana süreç hata kodu → çeviri; bilinmeyen kodda ana sürecin İngilizce mesajı */
function useErrorText() {
  const { t } = useLanguage();
  return (res) => {
    if (!res?.error) return null;
    const key = `friends.errors.${res.error}`;
    return hasTranslation(key) ? t(key) : (res.message ?? t('friends.errors.unknown'));
  };
}

/**
 * Arkadaşlar: Haku hesabı (Minecraft hesabından ayrı) ile giriş, arkadaş ekleme ve istekler.
 * social: useSocial() dönüşü.
 */
export default function FriendsView({ social, profiles, onOpenProfile, onJoinWorld, gameBusy }) {
  const { t } = useLanguage();
  // Sohbet paneli kaydırılan listenin dışına çizilir: sayfa kaysa da panel yerinde kalır
  const [overlay, setOverlay] = useState(null);

  let body;
  if (!social.loaded) {
    body = (
      <div className="flex flex-1 items-center justify-center text-zinc-500">
        <Loader2 className="size-6 animate-spin" />
      </div>
    );
  } else if (!social.configured) {
    body = <Notice icon={CircleAlert} title={t('friends.notConfigured.title')} body={t('friends.notConfigured.body')} />;
  } else if (social.offline) {
    body = (
      <Notice icon={CloudOff} title={t('friends.offline.title')} body={t('friends.offline.body')}>
        <button type="button" onClick={social.reloadSession} className={`${SECONDARY_BUTTON} mt-5`}>
          <RefreshCw className="size-4" />
          {t('friends.offline.retry')}
        </button>
      </Notice>
    );
  } else if (!social.user) {
    body = <AuthCard social={social} />;
  } else {
    body = <SignedIn social={social} profiles={profiles} onOpenProfile={onOpenProfile} onJoinWorld={onJoinWorld} gameBusy={gameBusy} overlay={overlay} />;
  }

  return (
    <section className="animate-fade-in relative h-full bg-gradient-to-b from-slate-900/60 to-zinc-950">
      <div className="flex h-full flex-col overflow-y-auto px-10 pt-10 pb-10">
        <header>
          <h2 className="text-2xl font-bold text-zinc-100">{t('friends.title')}</h2>
          <p className="mt-1 text-sm text-zinc-500">{t('friends.subtitle')}</p>
        </header>
        {body}
      </div>
      <div ref={setOverlay} />
    </section>
  );
}

function Notice({ icon: Icon, title, body, children }) {
  return (
    <div className="flex flex-1 items-center justify-center">
      <div className="glass flex max-w-md flex-col items-center rounded-2xl p-8 text-center">
        <span className="flex size-12 items-center justify-center rounded-2xl bg-sky-400/10 text-sky-300">
          <Icon className="size-6" />
        </span>
        <h3 className="mt-4 text-base font-semibold text-zinc-100">{title}</h3>
        <p className="mt-1.5 text-sm text-zinc-400">{body}</p>
        {children}
      </div>
    </div>
  );
}

function Feedback({ result }) {
  if (!result) return null;
  const ok = result.kind === 'ok';
  const Icon = ok ? CircleCheck : CircleAlert;
  return (
    <p
      role={ok ? 'status' : 'alert'}
      className={`flex items-start gap-2 rounded-lg px-3 py-2 text-xs ${
        ok ? 'bg-sky-400/10 text-sky-200' : 'border border-amber-400/20 bg-amber-400/[0.07] text-amber-200'
      }`}
    >
      <Icon className="mt-px size-3.5 shrink-0" />
      {result.text}
    </p>
  );
}

// ---------------------------------------------------------------------------
// Oturum kapalı: giriş / kayıt
// ---------------------------------------------------------------------------

function AuthCard({ social }) {
  const { t } = useLanguage();
  const errorText = useErrorText();
  const [mode, setMode] = useState('signIn');
  const [form, setForm] = useState({ username: '', email: '', password: '' });
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const availability = useUsernameAvailability(social, mode === 'signUp' ? form.username : '');

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const switchMode = (next) => {
    setMode(next);
    setFeedback(null);
  };

  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim());
  const canSubmit =
    !busy &&
    emailOk &&
    (mode === 'signIn'
      ? form.password.length > 0
      : form.password.length >= PASSWORD_MIN && availability.state === 'available');

  const submit = async (e) => {
    e.preventDefault();
    if (!canSubmit) return;
    setBusy(true);
    setFeedback(null);
    const payload = { email: form.email.trim(), password: form.password };
    const res =
      mode === 'signIn' ? await social.signIn(payload) : await social.signUp({ ...payload, username: form.username.trim() });
    setBusy(false);
    if (res?.ok) {
      playSuccess();
      if (res.needsEmailConfirmation) {
        setMode('signIn');
        setForm((f) => ({ ...f, password: '' }));
        setFeedback({ kind: 'ok', text: t('friends.auth.confirmEmail', { email: payload.email }) });
      }
      return;
    }
    playError();
    setFeedback({ kind: 'error', text: errorText(res ?? { error: 'unknown' }) });
  };

  const tabs = [
    { id: 'signIn', label: t('friends.auth.signInTab') },
    { id: 'signUp', label: t('friends.auth.signUpTab') },
  ];

  return (
    <div className="flex flex-1 items-start justify-center pt-8">
      <form onSubmit={submit} className="glass w-full max-w-md rounded-2xl p-7" noValidate>
        <p className="mb-5 flex items-start gap-2 rounded-lg bg-white/[0.03] px-3 py-2.5 text-xs text-zinc-400">
          <Users className="mt-px size-3.5 shrink-0 text-sky-300" />
          {t('friends.auth.note')}
        </p>

        <div role="tablist" className="mb-6 grid grid-cols-2 gap-1.5 rounded-xl border border-white/10 bg-zinc-950/60 p-1">
          {tabs.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={mode === id}
              onClick={() => switchMode(id)}
              className={`rounded-lg px-2 py-2 text-xs font-semibold transition-colors ${
                mode === id ? 'bg-cyan-400/15 text-cyan-200 ring-1 ring-cyan-400/30' : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="space-y-4">
          {mode === 'signUp' && (
            <Field id="haku-username" label={t('friends.auth.username')} hint={<AvailabilityHint availability={availability} />}>
              <input
                id="haku-username"
                value={form.username}
                onChange={set('username')}
                maxLength={20}
                autoComplete="username"
                spellCheck={false}
                placeholder={t('friends.auth.usernamePlaceholder')}
                className={INPUT_CLASS}
              />
            </Field>
          )}
          <Field id="haku-email" label={t('friends.auth.email')}>
            <input
              id="haku-email"
              type="email"
              value={form.email}
              onChange={set('email')}
              maxLength={254}
              autoComplete="email"
              spellCheck={false}
              placeholder="you@example.com"
              className={INPUT_CLASS}
            />
          </Field>
          <Field
            id="haku-password"
            label={t('friends.auth.password')}
            hint={mode === 'signUp' && <span className="text-zinc-500">{t('friends.auth.passwordHint', { min: PASSWORD_MIN })}</span>}
          >
            <input
              id="haku-password"
              type="password"
              value={form.password}
              onChange={set('password')}
              maxLength={72}
              autoComplete={mode === 'signIn' ? 'current-password' : 'new-password'}
              className={INPUT_CLASS}
            />
          </Field>

          <Feedback result={feedback} />

          <button type="submit" disabled={!canSubmit} className={`${PRIMARY_BUTTON} w-full justify-center py-2.5`}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : mode === 'signIn' ? <LogIn className="size-4" /> : <UserPlus className="size-4" />}
            {mode === 'signIn' ? t('friends.auth.signIn') : t('friends.auth.create')}
          </button>
        </div>
      </form>
    </div>
  );
}

function Field({ id, label, hint, children }) {
  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between gap-3">
        <label htmlFor={id} className="text-xs font-medium text-zinc-300">
          {label}
        </label>
        {hint && <span className="text-[11px]">{hint}</span>}
      </div>
      {children}
    </div>
  );
}

/** Kayıt formunda kullanıcı adı: biçim anında, müsaitlik yazmayı bırakınca sunucudan */
function useUsernameAvailability(social, raw) {
  const [state, setState] = useState({ state: 'empty' });
  const seq = useRef(0);
  const name = raw.trim();
  // useCallback ile sabit: her çizimde yeniden kontrol tetiklenmesin
  const check = social.checkUsername;

  useEffect(() => {
    const id = ++seq.current;
    if (!name) {
      setState({ state: 'empty' });
      return undefined;
    }
    if (!USERNAME_RE.test(name)) {
      setState({ state: 'invalid' });
      return undefined;
    }
    setState({ state: 'checking' });
    const timer = setTimeout(async () => {
      const res = await check(name);
      if (id !== seq.current) return; // daha yeni bir yazım var
      if (res?.error) setState({ state: 'error', res });
      else setState({ state: res?.available ? 'available' : 'taken' });
    }, CHECK_DELAY_MS);
    return () => clearTimeout(timer);
  }, [name, check]);

  return state;
}

function AvailabilityHint({ availability }) {
  const { t } = useLanguage();
  const map = {
    invalid: ['text-amber-300', t('friends.auth.usernameRules')],
    checking: ['text-zinc-500', t('friends.auth.checking')],
    available: ['text-sky-300', t('friends.auth.available')],
    taken: ['text-amber-300', t('friends.auth.taken')],
    error: ['text-amber-300', t('friends.auth.checkFailed')],
  };
  const entry = map[availability.state];
  if (!entry) return null;
  return <span className={`font-medium ${entry[0]}`}>{entry[1]}</span>;
}

// ---------------------------------------------------------------------------
// Oturum açık
// ---------------------------------------------------------------------------

function SignedIn({ social, profiles, onOpenProfile, onJoinWorld, gameBusy, overlay }) {
  const { t } = useLanguage();
  const errorText = useErrorText();
  const { user, friends, incoming, outgoing } = social;
  const [query, setQuery] = useState('');
  const [adding, setAdding] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const [rowBusy, setRowBusy] = useState({});
  const [signingOut, setSigningOut] = useState(false);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [avatarFeedback, setAvatarFeedback] = useState(null);
  // Kırpma penceresi: { id, preview, width, height }
  const [cropping, setCropping] = useState(null);
  const [cropBusy, setCropBusy] = useState(false);
  const [cropError, setCropError] = useState(null);
  // Açık sohbet: { type: 'dm', id: arkadaşın kullanıcı id'si } | { type: 'squad', id: grup id'si }
  const [chat, setChat] = useState(null);
  const chatWith = chat?.type === 'dm' ? chat.id : null;
  const chatFriend = chatWith ? friends.find((f) => f.userId === chatWith) : null;
  const chatSquad = chat?.type === 'squad' ? social.squads.find((s) => s.id === chat.id) : null;
  const setChatWith = useCallback((id) => setChat(id ? { type: 'dm', id } : null), []);
  // Arkadaşlıktan çıkarılan kişiyle / ayrılınan grupla sohbet kapanır (yeni kurulan grup listeye gelene kadar beklenir)
  useEffect(() => {
    if (chat?.type === 'dm' && !chatFriend) setChat(null);
    if (chat?.type === 'squad' && social.squadsLoaded && !chatSquad && Date.now() - (chat.at ?? 0) > 5000) setChat(null);
  }, [chat, chatFriend, chatSquad, social.squadsLoaded]);
  const closeChat = useCallback(() => setChat(null), []);
  const openSquad = useCallback((id) => setChat({ type: 'squad', id, at: Date.now() }), []);

  /** Fotoğraf seçilince kırpma penceresi açılır; yükleme oradan yapılır */
  const pickAvatar = async () => {
    if (avatarBusy) return;
    setAvatarBusy(true);
    setAvatarFeedback(null);
    const res = await social.pickAvatar();
    setAvatarBusy(false);
    if (!res || res.canceled) return;
    if (!res.ok) {
      playError();
      setAvatarFeedback({ kind: 'error', text: errorText(res) });
      return;
    }
    setCropError(null);
    setCropping(res);
  };
  const saveCrop = async (crop) => {
    setCropBusy(true);
    setCropError(null);
    const res = await social.uploadAvatar(cropping.id, crop);
    setCropBusy(false);
    if (res?.ok) {
      playSuccess();
      setCropping(null);
      return;
    }
    playError();
    setCropError(errorText(res ?? { error: 'unknown' }));
  };
  const cancelCrop = useCallback(() => {
    setCropping(null);
    social.discardAvatar();
  }, [social]);

  const changeAvatar = async (call) => {
    if (avatarBusy) return;
    setAvatarBusy(true);
    setAvatarFeedback(null);
    const res = await call();
    setAvatarBusy(false);
    if (res?.canceled) return;
    if (res?.ok) {
      playSuccess();
      return;
    }
    playError();
    setAvatarFeedback({ kind: 'error', text: errorText(res ?? { error: 'unknown' }) });
  };

  const add = async (e) => {
    e.preventDefault();
    const name = query.trim();
    if (!name || adding) return;
    if (!USERNAME_RE.test(name)) {
      playError();
      setFeedback({ kind: 'error', text: t('friends.errors.invalidUsername') });
      return;
    }
    setAdding(true);
    setFeedback(null);
    const res = await social.sendFriendRequest(name);
    setAdding(false);
    if (res?.ok) {
      playSuccess();
      setQuery('');
      setFeedback({ kind: 'ok', text: t('friends.add.sent', { username: res.username }) });
    } else {
      playError();
      setFeedback({ kind: 'error', text: errorText(res ?? { error: 'unknown' }) });
    }
  };

  /** Satır aksiyonu: kabul / reddet / iptal / çıkar */
  const act = async (id, call, { success } = {}) => {
    setRowBusy((b) => ({ ...b, [id]: true }));
    const res = await call(id);
    setRowBusy((b) => ({ ...b, [id]: false }));
    if (res?.ok) {
      if (success) playSuccess();
      return;
    }
    playError();
    setFeedback({ kind: 'error', text: errorText(res ?? { error: 'unknown' }) });
  };

  return (
    // Sohbet paneli açıkken içerik sola kayar, satırdaki butonlar panelin altında kalmaz
    <div className={`mt-8 w-full space-y-6 ${chatFriend ? 'max-w-[min(48rem,calc(100%-416px))]' : 'mx-auto max-w-3xl'}`}>
      {/* Profil şeridi */}
      <div className="glass flex flex-wrap items-center gap-4 rounded-2xl px-5 py-4">
        <button
          type="button"
          onClick={pickAvatar}
          disabled={avatarBusy}
          aria-label={t('friends.avatar.change')}
          title={t('friends.avatar.change')}
          className="group relative shrink-0 rounded-full focus-visible:ring-2 focus-visible:ring-cyan-400/60 focus-visible:outline-none disabled:cursor-wait"
        >
          <Avatar name={user.username} url={user.avatarUrl} size="lg" />
          <span
            className={`absolute inset-0 flex items-center justify-center rounded-full bg-zinc-950/60 text-cyan-100 transition-opacity ${
              avatarBusy ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
            }`}
          >
            {avatarBusy ? <Loader2 className="size-5 animate-spin" /> : <Camera className="size-5" />}
          </span>
        </button>
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-2">
            <span className="truncate text-base font-bold text-zinc-100">@{user.username ?? '…'}</span>
            <span className="rounded-md bg-cyan-400/10 px-1.5 py-0.5 text-[10px] font-bold tracking-wider text-cyan-300 uppercase">
              {t('friends.profile.badge')}
            </span>
          </p>
          {user.email && <p className="mt-0.5 truncate text-xs text-zinc-500">{maskEmail(user.email)}</p>}
          <p className="mt-1 flex items-center gap-3 text-[11px] font-semibold">
            <button
              type="button"
              disabled={avatarBusy}
              onClick={pickAvatar}
              className="text-sky-300 transition-colors hover:text-sky-200 disabled:opacity-50"
            >
              {user.avatarUrl ? t('friends.avatar.change') : t('friends.avatar.add')}
            </button>
            {user.avatarUrl && (
              <button
                type="button"
                disabled={avatarBusy}
                onClick={() => changeAvatar(social.removeAvatar)}
                className="text-zinc-500 transition-colors hover:text-zinc-300 disabled:opacity-50"
              >
                {t('friends.avatar.remove')}
              </button>
            )}
          </p>
        </div>
        <button type="button" onClick={social.refresh} disabled={social.listsLoading} className={SECONDARY_BUTTON}>
          <RefreshCw className={`size-4 ${social.listsLoading ? 'animate-spin' : ''}`} />
          {t('friends.profile.refresh')}
        </button>
        <button
          type="button"
          disabled={signingOut}
          onClick={async () => {
            setSigningOut(true);
            await social.signOut();
          }}
          className={SECONDARY_BUTTON}
        >
          <LogOut className="size-4" />
          {t('friends.profile.signOut')}
        </button>
      </div>

      {avatarFeedback && <Feedback result={avatarFeedback} />}

      <PresencePrivacy />
      {cropping && <AvatarCropDialog image={cropping} busy={cropBusy} error={cropError} onSave={saveCrop} onCancel={cancelCrop} />}

      {/* Arkadaş ekle */}
      <form onSubmit={add} className="glass space-y-3 rounded-2xl p-5">
        <label htmlFor="add-friend" className="text-xs font-semibold tracking-widest text-zinc-400 uppercase">
          {t('friends.add.title')}
        </label>
        <div className="flex gap-3">
          <div className="relative min-w-0 flex-1">
            <AtSign className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-zinc-600" />
            <input
              id="add-friend"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              maxLength={20}
              spellCheck={false}
              autoComplete="off"
              placeholder={t('friends.add.placeholder')}
              className={`${INPUT_CLASS} pl-10`}
            />
          </div>
          <button type="submit" disabled={adding || !query.trim()} className={`${PRIMARY_BUTTON} shrink-0`}>
            {adding ? <Loader2 className="size-4 animate-spin" /> : <UserPlus className="size-4" />}
            {t('friends.add.button')}
          </button>
        </div>
        <Feedback result={feedback} />
        {social.listsError && social.listsError.error !== 'notSignedIn' && (
          <Feedback result={{ kind: 'error', text: errorText(social.listsError) }} />
        )}
      </form>

      {/* Gelen istekler */}
      {incoming.length > 0 && (
        <ListSection icon={Inbox} title={t('friends.incoming.title')} count={incoming.length} accent>
          {incoming.map((r) => (
            <PersonRow key={r.id} name={r.username} avatarUrl={r.avatarUrl}>
              <button
                type="button"
                disabled={rowBusy[r.id]}
                onClick={() => act(r.id, social.acceptRequest, { success: true })}
                className={PRIMARY_BUTTON}
              >
                <Check className="size-4" />
                {t('friends.incoming.accept')}
              </button>
              <button type="button" disabled={rowBusy[r.id]} onClick={() => act(r.id, social.removeFriendship)} className={SECONDARY_BUTTON}>
                <X className="size-4" />
                {t('friends.incoming.decline')}
              </button>
            </PersonRow>
          ))}
        </ListSection>
      )}

      <SquadsSection social={social} openId={chatSquad?.id ?? null} onOpen={openSquad} />

      {/* Arkadaşlar */}
      <ListSection icon={Users} title={t('friends.list.title')} count={friends.length}>
        {friends.length === 0 ? (
          <p className="px-5 py-6 text-center text-sm text-zinc-500">{t('friends.list.empty')}</p>
        ) : (
          [...friends].sort((a, b) => PRESENCE_RANK[a.presence?.state ?? 'offline'] - PRESENCE_RANK[b.presence?.state ?? 'offline']).map((f) => {
            const convo = social.conversations[f.userId];
            const unread = convo?.unread ?? 0;
            const meta = convo
              ? `${convo.lastFromMe ? t('friends.chat.you') : ''}${convo.lastBody.replace(/\s+/g, ' ')}`
              : t('friends.list.since', { date: formatDate(f.updatedAt) });
            return (
            <PersonRow key={f.id} name={f.username} avatarUrl={f.avatarUrl} meta={meta} metaStrong={unread > 0} presence={f.presence ?? { state: 'offline' }}>
              <VoiceBadge target={{ type: 'dm', friendId: f.userId }} me={social.user?.id} />
              <button
                type="button"
                onClick={() => setChatWith(f.userId)}
                aria-label={unread ? `${t('friends.chat.open')}, ${t('friends.chat.unreadAria', { count: unread })}` : t('friends.chat.open')}
                className={`relative ${chatWith === f.userId ? PRIMARY_BUTTON : SECONDARY_BUTTON}`}
              >
                <MessageCircle className="size-4" />
                {t('friends.chat.open')}
                {unread > 0 && (
                  <span className="absolute -top-1.5 -right-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-cyan-400 px-1 text-[10px] font-bold text-zinc-950 tabular-nums ring-2 ring-zinc-950">
                    {unread > 9 ? '9+' : unread}
                  </span>
                )}
              </button>
              <ConfirmButton busy={rowBusy[f.id]} onConfirm={() => act(f.id, social.removeFriendship)} label={t('friends.list.remove')} confirmLabel={t('friends.list.confirmRemove')} />
            </PersonRow>
            );
          })
        )}
      </ListSection>

      {/* Gönderilen istekler */}
      {outgoing.length > 0 && (
        <ListSection icon={Send} title={t('friends.outgoing.title')} count={outgoing.length}>
          {outgoing.map((r) => (
            <PersonRow key={r.id} name={r.username} avatarUrl={r.avatarUrl}>
              <span className="flex items-center gap-1.5 rounded-md bg-white/5 px-2 py-1 text-[11px] font-semibold text-zinc-400">
                <Clock className="size-3" />
                {t('friends.outgoing.pending')}
              </span>
              <button type="button" disabled={rowBusy[r.id]} onClick={() => act(r.id, social.removeFriendship)} className={SECONDARY_BUTTON}>
                <X className="size-4" />
                {t('friends.outgoing.cancel')}
              </button>
            </PersonRow>
          ))}
        </ListSection>
      )}
      {overlay &&
        createPortal(
          <>
            {chatFriend && (
              <DirectChat
                key={chatFriend.userId}
                friend={chatFriend}
                social={social}
                profiles={profiles}
                onOpenProfile={onOpenProfile}
                onClose={closeChat}
                headerActions={<VoiceJoinButton target={{ type: 'dm', friendId: chatFriend.userId }} me={social.user?.id} />}
              />
            )}
            {chatSquad && (
              <SquadChat
                key={chatSquad.id}
                squad={chatSquad}
                social={social}
                profiles={profiles}
                onOpenProfile={onOpenProfile}
                onClose={closeChat}
                onJoinWorld={onJoinWorld}
                gameBusy={gameBusy}
              />
            )}
          </>,
          overlay,
        )}
    </div>
  );
}

function ListSection({ icon: Icon, title, count, accent = false, children }) {
  return (
    <div className={`glass overflow-hidden rounded-2xl ${accent ? 'ring-1 ring-cyan-400/25' : ''}`}>
      <h3 className="flex items-center gap-2 border-b border-white/5 px-5 py-3 text-xs font-semibold tracking-widest text-zinc-400 uppercase">
        <Icon className={`size-3.5 ${accent ? 'text-cyan-300' : 'text-sky-400'}`} />
        {title}
        <span
          className={`ml-1 rounded-full px-1.5 py-px text-[10px] tabular-nums ${
            accent ? 'bg-cyan-400 font-bold text-zinc-950' : 'bg-white/5 text-zinc-400'
          }`}
        >
          {count}
        </span>
      </h3>
      <ul className="divide-y divide-white/5">{children}</ul>
    </div>
  );
}

const PRESENCE_RANK = { playing: 0, online: 1, offline: 2 };
const LOADER_NAMES = { vanilla: 'Vanilla', fabric: 'Fabric', quilt: 'Quilt', forge: 'Forge', neoforge: 'NeoForge' };

/** Arkadaşın canlı durumu: renkli nokta + kısa metin (oynuyorsa sürüm / profil / sunucu) */
function presenceText(t, p) {
  if (!p || p.state === 'offline') return t('friends.presence.offline');
  if (p.state === 'online') return t('friends.presence.online');
  const parts = [];
  if (p.profileName) parts.push(p.profileName);
  if (p.mcVersion) parts.push(p.loader && p.loader !== 'vanilla' ? `${p.mcVersion} ${LOADER_NAMES[p.loader] ?? p.loader}` : p.mcVersion);
  let text = parts.length ? t('friends.presence.playingWhat', { what: parts.join(' · ') }) : t('friends.presence.playing');
  if (p.server) text += ` · ${t('friends.presence.onServer', { server: p.server })}`;
  else if (p.hosting) text += ` · ${t('friends.presence.hosting')}`;
  return text;
}

const PRESENCE_DOT = { playing: 'bg-emerald-400', online: 'bg-cyan-400', offline: 'bg-zinc-600' };

function PersonRow({ name, avatarUrl, meta, metaStrong = false, presence, children }) {
  const { t } = useLanguage();
  const state = presence?.state ?? 'offline';
  return (
    <li className="flex items-center gap-3 px-5 py-3">
      <span className="relative shrink-0">
        <Avatar name={name} url={avatarUrl} />
        {presence && (
          <span
            className={`absolute -right-0.5 -bottom-0.5 size-3 rounded-full ring-2 ring-zinc-900 ${PRESENCE_DOT[state]}`}
            aria-hidden="true"
          />
        )}
      </span>
      <div className="min-w-0 flex-1">
        <p className="flex min-w-0 items-center gap-2">
          <span className="truncate text-sm font-semibold text-zinc-100">{name ? `@${name}` : '—'}</span>
          {presence && (
            <span
              className={`flex min-w-0 items-center gap-1 truncate text-[11px] font-semibold ${
                state === 'playing' ? 'text-emerald-300' : state === 'online' ? 'text-cyan-300' : 'text-zinc-600'
              }`}
              title={presenceText(t, presence)}
            >
              {state === 'playing' && <Gamepad2 className="size-3 shrink-0" />}
              <span className="truncate">{presenceText(t, presence)}</span>
            </span>
          )}
        </p>
        {meta && <p className={`truncate text-[11px] ${metaStrong ? 'font-semibold text-cyan-200' : 'text-zinc-500'}`}>{meta}</p>}
      </div>
      <div className="flex shrink-0 items-center gap-2">{children}</div>
    </li>
  );
}

/** Canlı durum gizliliği: çevrimiçi görün / ne oynadığını göster / sunucuyu göster */
function PresencePrivacy() {
  const { t } = useLanguage();
  const [prefs, setPrefs] = useState(null);
  const [available, setAvailable] = useState(true);
  const [open, setOpen] = useState(false);
  const api = () => window.haku?.social;

  useEffect(() => {
    api()?.getPresenceSettings?.().then((res) => {
      if (res?.settings) setPrefs(res.settings);
      if (res && res.available === false) setAvailable(false);
    });
  }, []);

  const change = async (partial) => {
    setPrefs((p) => ({ ...p, ...partial }));
    const res = await api()?.setPresenceSettings(partial);
    if (res?.settings) setPrefs(res.settings);
  };
  if (!prefs) return null;

  const summary = !prefs.enabled
    ? t('friends.presence.privacy.summaryHidden')
    : prefs.showServer
      ? t('friends.presence.privacy.summaryAll')
      : prefs.showGame
        ? t('friends.presence.privacy.summaryGame')
        : t('friends.presence.privacy.summaryOnline');

  return (
    <div className="glass rounded-2xl">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full items-center gap-3 px-5 py-3 text-left"
      >
        <Eye className="size-4 shrink-0 text-cyan-300" />
        <span className="min-w-0 flex-1">
          <span className="block text-xs font-semibold tracking-widest text-zinc-400 uppercase">{t('friends.presence.privacy.title')}</span>
          <span className="block truncate text-[11px] text-zinc-500">{summary}</span>
        </span>
        <span className="text-[11px] font-semibold text-sky-300">{open ? t('friends.presence.privacy.close') : t('friends.presence.privacy.edit')}</span>
      </button>
      {open && (
        <div className="space-y-4 border-t border-white/5 px-5 py-4">
          {!available && <p className="text-[11px] text-amber-200/80">{t('friends.presence.privacy.notSetUp')}</p>}
          <ToggleRow label={t('friends.presence.privacy.enabled')} hint={t('friends.presence.privacy.enabledHint')} checked={prefs.enabled} onChange={(v) => change({ enabled: v })} />
          {prefs.enabled && (
            <ToggleRow label={t('friends.presence.privacy.showGame')} hint={t('friends.presence.privacy.showGameHint')} checked={prefs.showGame} onChange={(v) => change({ showGame: v })} />
          )}
          {prefs.enabled && prefs.showGame && (
            <ToggleRow label={t('friends.presence.privacy.showServer')} hint={t('friends.presence.privacy.showServerHint')} checked={prefs.showServer} onChange={(v) => change({ showServer: v })} />
          )}
          <p className="flex items-start gap-1.5 text-[11px] leading-relaxed text-zinc-500">
            <Globe className="mt-px size-3 shrink-0" />
            {t('friends.presence.privacy.note')}
          </p>
        </div>
      )}
    </div>
  );
}

/** İki adımlı onay: ilk tık "emin misin?", 3 sn içinde ikinci tık işlemi yapar */
function ConfirmButton({ busy, onConfirm, label, confirmLabel }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return undefined;
    const timer = setTimeout(() => setArmed(false), CONFIRM_MS);
    return () => clearTimeout(timer);
  }, [armed]);
  return (
    <button
      type="button"
      disabled={busy}
      onClick={() => {
        if (armed) {
          setArmed(false);
          onConfirm();
        } else setArmed(true);
      }}
      className={
        armed
          ? 'flex items-center gap-2 rounded-lg border border-amber-400/40 bg-amber-400/10 px-4 py-2 text-xs font-semibold text-amber-200 transition-colors disabled:opacity-40'
          : SECONDARY_BUTTON
      }
    >
      <X className="size-4" />
      {armed ? confirmLabel : label}
    </button>
  );
}

function maskEmail(email) {
  const [local, domain] = email.split('@');
  if (!domain) return email;
  return `${local.slice(0, 2)}${'•'.repeat(Math.max(1, Math.min(6, local.length - 2)))}@${domain}`;
}

function formatDate(iso) {
  const d = iso ? new Date(iso) : null;
  return d && !Number.isNaN(d.getTime()) ? d.toLocaleDateString('en', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';
}
