import { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { CircleAlert, CircleCheck, ImageUp, Loader2, LogOut, RotateCcw, ShieldAlert, User, Users } from 'lucide-react';
import { hasTranslation, useLanguage } from '../i18n/LanguageContext.jsx';
import { PRIMARY_BUTTON, SECONDARY_BUTTON, SectionTitle } from './ui.jsx';
import SkinWardrobe from './SkinWardrobe.jsx';

const skinApi = () => window.haku?.skins;
// three.js büyük: 3D görüntüleyici yalnızca hesaplar kartı açılınca yüklenir
const SkinViewer = lazy(() => import('./SkinViewer.jsx'));

export function accountErrorText(t, res) {
  const key = `game.errors.${res?.error}`;
  return t(hasTranslation(key) ? key : 'game.errors.unknown');
}

/** Microsoft'un dört renkli logosu */
export function MicrosoftLogo({ className = 'size-4' }) {
  return (
    <svg viewBox="0 0 21 21" aria-hidden="true" className={className}>
      <rect x="1" y="1" width="9" height="9" fill="#f25022" />
      <rect x="11" y="1" width="9" height="9" fill="#7fba00" />
      <rect x="1" y="11" width="9" height="9" fill="#00a4ef" />
      <rect x="11" y="11" width="9" height="9" fill="#ffb900" />
    </svg>
  );
}

/**
 * Ayarlar → Hesaplar: offline hesap (kullanıcı adı) + Microsoft hesapları, etkin hesabın 3D skini,
 * skin yükleme ve pelerin seçimi.
 */
export default function AccountsCard({ accounts, username, onUsernameChange, usernameError }) {
  const { t } = useLanguage();
  const [error, setError] = useState(null);
  const [skinVersion, setSkinVersion] = useState(0); // dolaptan giyilince 3D önizleme yenilensin
  const activeId = accounts.active;

  const signIn = async () => {
    setError(null);
    const res = await accounts.login();
    if (res?.error && res.error !== 'loginCanceled') setError(res);
  };

  const run = async (fn) => {
    setError(null);
    const res = await fn();
    if (res?.error) setError(res);
  };

  return (
    <div className="glass rounded-2xl p-6">
      <SectionTitle icon={Users} title={t('accounts.title')} subtitle={t('accounts.subtitle')} />

      {!accounts.secureStorage && (
        <p className="mt-4 flex items-center gap-2 rounded-lg bg-amber-400/10 px-3 py-2 text-xs text-amber-200">
          <ShieldAlert className="size-4 shrink-0" />
          {t('accounts.noSecureStorage')}
        </p>
      )}

      <div className="mt-5 flex gap-5">
        <SkinPanel key={`${activeId}-${skinVersion}`} accountId={activeId} onSignIn={signIn} />

        <div className="min-w-0 flex-1 space-y-2">
          {/* Offline hesap */}
          <AccountRow
            active={activeId === 'offline'}
            icon={<User className="size-4" />}
            name={username || t('accounts.offlineUnnamed')}
            kind={t('accounts.offline')}
            onUse={() => run(() => accounts.setActive('offline'))}
          >
            {activeId === 'offline' && (
              <UsernameInput value={username} onChange={onUsernameChange} errorKey={usernameError} />
            )}
          </AccountRow>

          {accounts.microsoft.map((acc) => (
            <AccountRow
              key={acc.uuid}
              active={activeId === acc.uuid}
              icon={<MicrosoftLogo />}
              name={acc.name}
              kind={t('accounts.microsoft')}
              onUse={() => run(() => accounts.setActive(acc.uuid))}
              onRemove={() => run(() => accounts.remove(acc.uuid))}
            />
          ))}

          <button
            type="button"
            onClick={signIn}
            disabled={accounts.signingIn}
            className="flex w-full items-center justify-center gap-2.5 rounded-xl border border-dashed border-white/15 px-4 py-3 text-xs font-semibold text-zinc-300 transition-colors hover:border-cyan-400/40 hover:text-cyan-200 disabled:cursor-wait disabled:opacity-60"
          >
            {accounts.signingIn ? <Loader2 className="size-4 animate-spin" /> : <MicrosoftLogo />}
            {accounts.signingIn ? t('accounts.signingIn') : t('accounts.signIn')}
          </button>

          {error && (
            <p role="alert" className="flex items-start gap-2 rounded-lg bg-red-500/10 px-3 py-2 text-xs text-red-300">
              <CircleAlert className="mt-px size-3.5 shrink-0" />
              {accountErrorText(t, error)}
            </p>
          )}
        </div>
      </div>

      <SkinWardrobe key={activeId} accountId={activeId} onWorn={() => setSkinVersion((v) => v + 1)} />
    </div>
  );
}

function AccountRow({ active, icon, name, kind, onUse, onRemove, children }) {
  const { t } = useLanguage();
  return (
    <div
      className={`rounded-xl border px-3 py-2.5 transition-colors ${
        active ? 'border-cyan-400/40 bg-cyan-400/[0.06]' : 'border-white/5 bg-white/[0.02]'
      }`}
    >
      <div className="flex items-center gap-3">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-white/5 text-zinc-300">{icon}</span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-zinc-100">{name}</p>
          <p className="text-[11px] text-zinc-500">{kind}</p>
        </div>
        {active ? (
          <span className="flex items-center gap-1 rounded-md bg-cyan-400/15 px-2 py-1 text-[10px] font-bold tracking-wide text-cyan-300 uppercase">
            <CircleCheck className="size-3" />
            {t('accounts.active')}
          </span>
        ) : (
          <button type="button" onClick={onUse} className={SECONDARY_BUTTON.replace('px-4 py-2', 'px-3 py-1.5')}>
            {t('accounts.use')}
          </button>
        )}
        {onRemove && (
          <button
            type="button"
            onClick={onRemove}
            aria-label={t('accounts.signOut', { name })}
            title={t('accounts.signOut', { name })}
            className="rounded-lg p-1.5 text-zinc-500 transition-colors hover:bg-red-500/10 hover:text-red-300"
          >
            <LogOut className="size-4" />
          </button>
        )}
      </div>
      {children}
    </div>
  );
}

/** Mevcut kullanıcı adı alanı (offline hesap etkinken) */
function UsernameInput({ value, onChange, errorKey }) {
  const { t } = useLanguage();
  return (
    <div className="mt-3">
      <div
        className={`flex items-center rounded-xl border bg-zinc-950/60 transition-colors focus-within:ring-2 ${
          errorKey
            ? 'border-red-400/40 focus-within:ring-red-400/20'
            : 'border-white/10 focus-within:border-cyan-400/50 focus-within:ring-cyan-400/15'
        }`}
      >
        <input
          id="username"
          value={value}
          onChange={(e) => onChange(e.target.value.replace(/\s/g, ''))}
          maxLength={16}
          spellCheck={false}
          autoComplete="off"
          placeholder={t('settings.username.placeholder')}
          aria-label={t('settings.username.title')}
          aria-invalid={Boolean(errorKey)}
          aria-describedby="username-help"
          className="w-full bg-transparent px-4 py-2.5 text-sm font-medium text-zinc-100 placeholder:text-zinc-600 focus:outline-none"
        />
        <span className="pr-4 text-xs tabular-nums text-zinc-600">{value.length}/16</span>
      </div>
      <p id="username-help" className={`mt-2 flex items-center gap-1.5 text-xs ${errorKey ? 'text-red-300' : 'text-emerald-300/80'}`}>
        {errorKey ? <CircleAlert className="size-3.5" /> : <CircleCheck className="size-3.5" />}
        {t(errorKey ?? 'settings.username.valid')}
      </p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Skin paneli: 3D önizleme + skin / model / pelerin
// ---------------------------------------------------------------------------

function SkinPanel({ accountId, onSignIn }) {
  const { t } = useLanguage();
  const microsoft = accountId !== 'offline';
  const [data, setData] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [pending, setPending] = useState(null); // seçilen, henüz yüklenmemiş dosya
  const [variant, setVariant] = useState('classic');
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const [hoverCape, setHoverCape] = useState(undefined);

  const applyData = useCallback((res) => {
    if (!res || res.error) return false;
    setData((prev) => ({ ...prev, ...res }));
    setVariant((microsoft ? res.skin?.variant : res.variant) ?? 'classic');
    return true;
  }, [microsoft]);

  useEffect(() => {
    let alive = true;
    skinApi()
      ?.get(accountId)
      .then((res) => {
        if (!alive) return;
        if (res?.error) setLoadError(res);
        else applyData(res);
      });
    return () => {
      alive = false;
    };
  }, [accountId, applyData]);

  const act = async (name, fn) => {
    setBusy(name);
    setError(null);
    try {
      const res = await fn();
      if (res?.error) setError(res);
      else applyData(res);
      return res;
    } finally {
      setBusy(null);
    }
  };

  const chooseFile = async () => {
    setError(null);
    const res = await skinApi()?.choose({ title: t('accounts.skin.dialogTitle'), button: t('accounts.skin.dialogButton') });
    if (!res || res.canceled) return;
    if (res.error) return setError(res);
    if (microsoft) {
      setPending(res);
    } else {
      await act('file', () => skinApi().setOffline(res.fileId, variant));
    }
  };

  const changeVariant = (v) => {
    setVariant(v);
    // Offline'da model hemen kaydedilir; Microsoft'ta yeni dosyayla birlikte yüklenir
    if (!microsoft && data) act('variant', () => skinApi().setOffline(undefined, v));
  };

  const upload = async () => {
    const res = await act('upload', () => skinApi().upload(accountId, pending.fileId, variant));
    if (!res?.error) setPending(null);
  };

  // Görüntülenen doku
  const defaults = data?.defaults ?? {};
  const fallback = variant === 'slim' ? defaults.alex : defaults.steve;
  const currentSkin = microsoft ? data?.skin?.dataUrl : data?.dataUrl;
  const skin = pending?.dataUrl ?? currentSkin ?? fallback ?? null;
  const activeCape = data?.capes?.find((c) => c.active) ?? null;
  const shownCape = hoverCape !== undefined ? hoverCape : activeCape;
  const canChangeVariant = !microsoft || Boolean(pending);

  return (
    <div className="w-[220px] shrink-0">
      <div className="relative overflow-hidden rounded-xl border border-white/5 bg-gradient-to-b from-cyan-400/[0.07] via-slate-900/40 to-zinc-950/60">
        <Suspense fallback={<div className="h-[280px] w-[218px]" />}>
          <SkinViewer skin={skin} cape={shownCape?.dataUrl ?? null} variant={variant} width={218} height={280} label={t('accounts.skin.viewerLabel')} />
        </Suspense>
        {(!data && !loadError) || busy ? (
          <span className="absolute inset-0 flex items-center justify-center bg-zinc-950/40">
            <Loader2 className="size-6 animate-spin text-cyan-300" />
          </span>
        ) : null}
        {pending && (
          <span className="absolute top-2 left-2 rounded-md bg-amber-400/15 px-2 py-0.5 text-[10px] font-bold text-amber-200">
            {t('accounts.skin.preview')}
          </span>
        )}
      </div>
      <p className="mt-1.5 text-center text-[10px] text-zinc-600">{t('accounts.skin.dragHint')}</p>

      {loadError ? (
        <div className="mt-3 space-y-2">
          <p className="text-xs text-red-300">{accountErrorText(t, loadError)}</p>
          {loadError.error === 'accountExpired' && (
            <button type="button" onClick={onSignIn} className={`${PRIMARY_BUTTON} w-full justify-center`}>
              <MicrosoftLogo />
              {t('accounts.signInAgain')}
            </button>
          )}
        </div>
      ) : (
        <div className="mt-3 space-y-3">
          {/* Model */}
          <div role="radiogroup" aria-label={t('accounts.skin.model')} className="grid grid-cols-2 gap-1 rounded-lg bg-white/[0.03] p-1">
            {['classic', 'slim'].map((v) => (
              <button
                key={v}
                type="button"
                role="radio"
                aria-checked={variant === v}
                disabled={!canChangeVariant || Boolean(busy)}
                title={!canChangeVariant ? t('accounts.skin.variantHint') : undefined}
                onClick={() => changeVariant(v)}
                className={`rounded-md px-2 py-1.5 text-[11px] font-semibold transition-colors disabled:cursor-not-allowed ${
                  variant === v ? 'bg-cyan-400/15 text-cyan-200' : 'text-zinc-400 hover:text-zinc-200 disabled:hover:text-zinc-400'
                }`}
              >
                {t(`accounts.skin.variants.${v}`)}
              </button>
            ))}
          </div>

          {/* Skin dosyası */}
          {pending ? (
            <div className="space-y-2">
              <p className="truncate text-[11px] text-zinc-400" title={pending.name}>
                {pending.name}
              </p>
              <div className="flex gap-2">
                <button type="button" onClick={upload} disabled={Boolean(busy)} className={`${PRIMARY_BUTTON} flex-1 justify-center`}>
                  {busy === 'upload' ? <Loader2 className="size-3.5 animate-spin" /> : <ImageUp className="size-3.5" />}
                  {t('accounts.skin.upload')}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPending(null);
                    setVariant(data?.skin?.variant ?? 'classic');
                  }}
                  disabled={Boolean(busy)}
                  className={SECONDARY_BUTTON}
                >
                  {t('common.cancel')}
                </button>
              </div>
            </div>
          ) : (
            <div className="flex gap-2">
              <button type="button" onClick={chooseFile} disabled={Boolean(busy) || !data} className={`${SECONDARY_BUTTON} flex-1 justify-center`}>
                <ImageUp className="size-3.5" />
                {t('accounts.skin.choose')}
              </button>
              <button
                type="button"
                onClick={() => act('reset', () => (microsoft ? skinApi().reset(accountId) : skinApi().setOffline(null, variant)))}
                disabled={Boolean(busy) || !data || (!microsoft && !data.custom)}
                aria-label={t('accounts.skin.reset')}
                title={t('accounts.skin.reset')}
                className={SECONDARY_BUTTON.replace('px-4', 'px-2.5')}
              >
                <RotateCcw className="size-3.5" />
              </button>
            </div>
          )}

          {!microsoft && <p className="text-[10px] leading-relaxed text-zinc-500">{t('accounts.skin.offlineNote')}</p>}

          {/* Pelerinler (yalnızca Microsoft) */}
          {microsoft && data?.capes && (
            <div>
              <p className="mb-1.5 text-[10px] font-semibold tracking-wider text-zinc-500 uppercase">{t('accounts.capes.title')}</p>
              {data.capes.length === 0 ? (
                <p className="text-[11px] text-zinc-500">{t('accounts.capes.none')}</p>
              ) : (
                <div className="flex flex-wrap gap-1.5" onMouseLeave={() => setHoverCape(undefined)}>
                  {[null, ...data.capes].map((cape) => {
                    const selected = cape ? cape.active : !activeCape;
                    return (
                      <button
                        key={cape?.id ?? 'none'}
                        type="button"
                        aria-pressed={selected}
                        disabled={Boolean(busy)}
                        onMouseEnter={() => setHoverCape(cape)}
                        onFocus={() => setHoverCape(cape)}
                        onClick={() => !selected && act('cape', () => skinApi().setCape(accountId, cape?.id ?? null))}
                        className={`rounded-md border px-2 py-1 text-[11px] font-medium transition-colors ${
                          selected
                            ? 'border-cyan-400/50 bg-cyan-400/10 text-cyan-200'
                            : 'border-white/10 text-zinc-400 hover:border-cyan-400/30 hover:text-zinc-200'
                        }`}
                      >
                        {cape ? cape.alias.replace(/_/g, ' ') : t('accounts.capes.hide')}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {error && (
            <p role="alert" className="text-[11px] leading-relaxed text-red-300">
              {accountErrorText(t, error)}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
