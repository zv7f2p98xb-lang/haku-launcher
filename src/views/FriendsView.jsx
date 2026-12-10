import { useEffect, useRef, useState } from 'react';
import {
  AtSign,
  Check,
  CircleAlert,
  CircleCheck,
  Clock,
  CloudOff,
  Inbox,
  Loader2,
  LogIn,
  LogOut,
  RefreshCw,
  Send,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { hasTranslation, useLanguage } from '../i18n/LanguageContext.jsx';
import { INPUT_CLASS, PRIMARY_BUTTON, SECONDARY_BUTTON } from '../components/ui.jsx';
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
export default function FriendsView({ social }) {
  const { t } = useLanguage();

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
    body = <SignedIn social={social} />;
  }

  return (
    <section className="animate-fade-in flex h-full flex-col overflow-y-auto bg-gradient-to-b from-slate-900/60 to-zinc-950 px-10 pt-10 pb-10">
      <header>
        <h2 className="text-2xl font-bold text-zinc-100">{t('friends.title')}</h2>
        <p className="mt-1 text-sm text-zinc-500">{t('friends.subtitle')}</p>
      </header>
      {body}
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

function SignedIn({ social }) {
  const { t } = useLanguage();
  const errorText = useErrorText();
  const { user, friends, incoming, outgoing } = social;
  const [query, setQuery] = useState('');
  const [adding, setAdding] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const [rowBusy, setRowBusy] = useState({});
  const [signingOut, setSigningOut] = useState(false);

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
    <div className="mx-auto mt-8 w-full max-w-3xl space-y-6">
      {/* Profil şeridi */}
      <div className="glass flex flex-wrap items-center gap-4 rounded-2xl px-5 py-4">
        <Avatar name={user.username} size="lg" />
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-2">
            <span className="truncate text-base font-bold text-zinc-100">@{user.username ?? '…'}</span>
            <span className="rounded-md bg-cyan-400/10 px-1.5 py-0.5 text-[10px] font-bold tracking-wider text-cyan-300 uppercase">
              {t('friends.profile.badge')}
            </span>
          </p>
          {user.email && <p className="mt-0.5 truncate text-xs text-zinc-500">{maskEmail(user.email)}</p>}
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
            <PersonRow key={r.id} name={r.username}>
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

      {/* Arkadaşlar */}
      <ListSection icon={Users} title={t('friends.list.title')} count={friends.length}>
        {friends.length === 0 ? (
          <p className="px-5 py-6 text-center text-sm text-zinc-500">{t('friends.list.empty')}</p>
        ) : (
          friends.map((f) => (
            <PersonRow key={f.id} name={f.username} meta={t('friends.list.since', { date: formatDate(f.updatedAt) })}>
              <ConfirmButton busy={rowBusy[f.id]} onConfirm={() => act(f.id, social.removeFriendship)} label={t('friends.list.remove')} confirmLabel={t('friends.list.confirmRemove')} />
            </PersonRow>
          ))
        )}
      </ListSection>

      {/* Gönderilen istekler */}
      {outgoing.length > 0 && (
        <ListSection icon={Send} title={t('friends.outgoing.title')} count={outgoing.length}>
          {outgoing.map((r) => (
            <PersonRow key={r.id} name={r.username}>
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

function PersonRow({ name, meta, children }) {
  return (
    <li className="flex items-center gap-3 px-5 py-3">
      <Avatar name={name} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold text-zinc-100">{name ? `@${name}` : '—'}</p>
        {meta && <p className="text-[11px] text-zinc-500">{meta}</p>}
      </div>
      <div className="flex shrink-0 items-center gap-2">{children}</div>
    </li>
  );
}

/** İlk harften buz temalı avatar */
function Avatar({ name, size = 'md' }) {
  const letter = (name ?? '?').charAt(0).toUpperCase();
  const dims = size === 'lg' ? 'size-12 text-lg' : 'size-9 text-sm';
  return (
    <span
      aria-hidden
      className={`flex shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-sky-300/30 to-cyan-500/20 font-bold text-cyan-100 ring-1 ring-sky-300/30 shadow-[inset_0_1px_0_rgb(255_255_255/0.15)] ${dims}`}
    >
      {letter}
    </span>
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
