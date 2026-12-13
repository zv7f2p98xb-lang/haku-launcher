import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Check, ChevronDown, Copy, Globe, Loader2, Plus, RefreshCw, Server, Trash2, Users, Wifi, WifiOff, X } from 'lucide-react';
import { useLanguage } from '../i18n/LanguageContext.jsx';
import { accountErrorText } from './AccountsCard.jsx';
import { INPUT_CLASS, PRIMARY_BUTTON } from './ui.jsx';
import Avatar from './Avatar.jsx';
import { useFriendWorlds } from '../hooks/useFriendWorlds.js';

const LOADER_NAMES = { vanilla: 'Vanilla', fabric: 'Fabric', quilt: 'Quilt', forge: 'Forge', neoforge: 'NeoForge' };

/** Arkadaşın dünyasına hangi profille girilecek: önce ondan gelen paket, sonra seçili profil, sonra son oynanan */
export function profileForWorld(profiles, world, activeProfile) {
  const matches = profiles.filter((p) => p.mcVersion === world.mcVersion && p.loader === world.loader);
  const fromHost = matches.find((p) => p.source?.type === 'share' && p.source.from?.toLowerCase() === world.username.toLowerCase());
  if (fromHost) return fromHost;
  if (activeProfile && matches.some((p) => p.id === activeProfile.id)) return activeProfile;
  return [...matches].sort((a, b) => (b.lastPlayed ?? 0) - (a.lastPlayed ?? 0))[0] ?? null;
}

/**
 * Ana sayfanın sağ üstünde açılır "Hızlı Sunucu Girişi" paneli.
 * Karta tıklamak oyunu seçili sürüm/profille başlatıp doğrudan o sunucuya bağlar.
 */
export default function QuickJoin({ servers, onJoin, disabled, targetLabel, signedIn, profiles = [], activeProfile, onJoinFriend, gameBusy, offlineAccount }) {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const panelRef = useRef(null);
  const { pingAll } = servers;
  const friendWorlds = useFriendWorlds(signedIn, open);
  const friendJoin = useFriendJoin(async (world, onStage) => {
    const res = await onJoinFriend?.(world, onStage);
    // Eksik mod uyarısı varsa panel açık kalsın ki görülsün (oyun yine de açılır)
    if (res?.ok && !res.missing?.length && !(res.unsynced > 0)) setOpen(false);
    return res;
  });

  // Panel açılınca sunucuların durumunu sorgula
  useEffect(() => {
    if (open) pingAll();
  }, [open, pingAll]);

  // Dışarı tıklayınca / Esc ile kapanır
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => !panelRef.current?.contains(e.target) && setOpen(false);
    const onKey = (e) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={panelRef} className="absolute top-8 right-8 z-30 flex w-80 flex-col items-end">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className={`glass flex items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-bold text-zinc-200 shadow-lg shadow-black/30 transition-colors hover:border-cyan-400/40 hover:text-cyan-200 ${
          open ? 'border-cyan-400/40 text-cyan-200' : ''
        }`}
      >
        <Server className="size-4" />
        {t('quickJoin.title')}
        {servers.servers.length > 0 && (
          <span className="rounded-md bg-cyan-400/15 px-1.5 text-[10px] text-cyan-300 tabular-nums">{servers.servers.length}</span>
        )}
        {friendWorlds.worlds.length > 0 && (
          <span className="flex items-center gap-1 rounded-md bg-emerald-400/15 px-1.5 text-[10px] text-emerald-300 tabular-nums" title={t('quickJoin.friends.title')}>
            <Users className="size-3" />
            {friendWorlds.worlds.length}
          </span>
        )}
        <ChevronDown className={`size-3.5 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div className="glass animate-fade-in mt-2 flex max-h-[calc(100vh-20rem)] min-h-0 w-full flex-col rounded-2xl p-3 shadow-2xl shadow-black/50">
          <div className="mb-2 flex items-center justify-between px-1">
            <p className="truncate text-[11px] text-zinc-500" title={targetLabel}>
              {t('quickJoin.launchesWith', { target: targetLabel })}
            </p>
            {servers.servers.length > 0 && (
              <button
                type="button"
                onClick={() => pingAll(true)}
                aria-label={t('quickJoin.refresh')}
                title={t('quickJoin.refresh')}
                className="rounded-md p-1 text-zinc-500 transition-colors hover:bg-white/5 hover:text-zinc-200"
              >
                <RefreshCw className="size-3.5" />
              </button>
            )}
          </div>

          <ul className="min-h-0 space-y-1.5 overflow-y-auto">
            {servers.servers.map((server) => (
              <ServerCard
                key={server.id}
                server={server}
                status={servers.status[server.address]}
                disabled={disabled}
                onJoin={() => {
                  setOpen(false);
                  onJoin(server);
                }}
                onRemove={() => servers.remove(server.id)}
              />
            ))}
          </ul>

          {servers.servers.length === 0 && !adding && (
            <p className="px-2 py-4 text-center text-xs leading-relaxed text-zinc-500">{t('quickJoin.empty')}</p>
          )}

          {adding ? (
            <AddServerForm servers={servers} onDone={() => setAdding(false)} />
          ) : (
            <button
              type="button"
              onClick={() => setAdding(true)}
              className="mt-2 flex items-center justify-center gap-2 rounded-xl border border-dashed border-white/15 px-3 py-2.5 text-xs font-semibold text-zinc-400 transition-colors hover:border-cyan-400/40 hover:text-cyan-200"
            >
              <Plus className="size-3.5" />
              {t('quickJoin.add')}
            </button>
          )}

          <FriendWorlds
            signedIn={signedIn}
            state={friendWorlds}
            profiles={profiles}
            activeProfile={activeProfile}
            disabled={gameBusy}
            join={friendJoin}
            offlineAccount={offlineAccount}
          />
        </div>
      )}
    </div>
  );
}

/** Katılma durumu: panel kapanıp açılınca ilerleme ve iptal kaybolmasın diye QuickJoin'de tutulur */
function useFriendJoin(onJoin) {
  const { t } = useLanguage();
  const [joiningHostId, setJoiningHostId] = useState(null);
  const [joinProgress, setJoinProgress] = useState(null);
  const [joinResult, setJoinResult] = useState(null); // { hostId, error? , notice? }
  const [cancelling, setCancelling] = useState(false);

  // Hazırlık ilerlemesi (bekleme, loader kurulumu, indirmeler) yalnızca katılınan arkadaşın kartında
  useEffect(() => {
    if (!joiningHostId) return undefined;
    return window.haku?.profiles?.onFriendJoinProgress?.((p) => {
      if (p?.hostId === joiningHostId) setJoinProgress(p);
    });
  }, [joiningHostId]);

  const handleJoin = async (world) => {
    setJoiningHostId(world.hostId);
    setJoinProgress(null);
    setJoinResult(null);
    setCancelling(false);
    try {
      const res = await onJoin(world, (p) => setJoinProgress(p));
      if (res?.error) {
        if (res.error !== 'joinCancelled') setJoinResult({ hostId: world.hostId, error: res.error });
      } else {
        const missing = Array.isArray(res?.missing) ? res.missing : [];
        const parts = [];
        if (missing.length) parts.push(t('quickJoin.friends.missingMods', { count: missing.length, names: missing.slice(0, 3).join(', ') }));
        if (res?.unsynced > 0) parts.push(t('quickJoin.friends.unsyncedMods', { username: world.username, count: res.unsynced }));
        if (parts.length) setJoinResult({ hostId: world.hostId, notice: parts.join(' ') });
      }
    } finally {
      setJoiningHostId(null);
      setJoinProgress(null);
      setCancelling(false);
    }
  };

  const cancelJoin = () => {
    setCancelling(true);
    window.haku?.profiles?.cancelFriendJoin?.();
  };

  return { joiningHostId, joinProgress, joinResult, cancelling, handleJoin, cancelJoin };
}

function FriendWorlds({ signedIn, state, activeProfile, disabled, join, offlineAccount }) {
  const { t } = useLanguage();
  const [copied, setCopied] = useState(false);
  const { joiningHostId, joinProgress, joinResult, cancelling, handleJoin, cancelJoin } = join;
  const copyTimer = useRef(null);

  useEffect(() => () => clearTimeout(copyTimer.current), []);

  const copyAddress = () => {
    const addr = state.hosting?.address;
    if (!addr || !navigator.clipboard?.writeText) return;
    navigator.clipboard
      .writeText(addr)
      .then(() => {
        setCopied(true);
        clearTimeout(copyTimer.current);
        copyTimer.current = setTimeout(() => setCopied(false), 1800);
      })
      .catch(() => {});
  };

  let body;
  if (!signedIn) {
    body = <p className="px-2 py-2 text-[11px] leading-relaxed text-zinc-500">{t('quickJoin.friends.signedOut')}</p>;
  } else if (state.error && !state.worlds.length) {
    body = (
      <p className="px-2 py-2 text-[11px] text-red-300">
        {state.error === 'worldsNotSetUp' ? t('quickJoin.friends.notSetUp') : t('quickJoin.friends.error')}
      </p>
    );
  } else if (!state.worlds.length) {
    body = <p className="px-2 py-2 text-[11px] leading-relaxed text-zinc-500">{t('quickJoin.friends.empty')}</p>;
  } else {
    body = (
      <ul className="space-y-1.5">
        {state.worlds.map((world) => (
          <FriendWorldCard
            key={world.hostId}
            world={world}
            disabled={disabled}
            joining={joiningHostId === world.hostId}
            busy={Boolean(joiningHostId)}
            progress={joiningHostId === world.hostId ? joinProgress : null}
            errorCode={joinResult?.hostId === world.hostId ? joinResult.error : null}
            notice={joinResult?.hostId === world.hostId ? joinResult.notice : null}
            onJoin={handleJoin}
            onCancel={cancelJoin}
            cancelling={cancelling}
            offlineAccount={offlineAccount}
          />
        ))}
      </ul>
    );
  }

  return (
    <section className="mt-3 border-t border-white/5 pt-3" aria-label={t('quickJoin.friends.title')}>
      <div className="mb-2 flex items-center justify-between px-1">
        <p className="flex items-center gap-1.5 text-[11px] font-bold tracking-wider text-zinc-400 uppercase">
          <Users className="size-3.5" />
          {t('quickJoin.friends.title')}
        </p>
        {signedIn && (
          <button
            type="button"
            onClick={state.refresh}
            aria-label={t('quickJoin.refresh')}
            title={t('quickJoin.refresh')}
            className="rounded-md p-1 text-zinc-500 transition-colors hover:bg-white/5 hover:text-zinc-200"
          >
            <RefreshCw className={`size-3.5 ${state.loading ? 'animate-spin' : ''}`} />
          </button>
        )}
      </div>
      {(state.hostingStatus === 'hosted' || (state.hosting && state.hostingStatus !== 'failed' && state.hostingStatus !== 'announcing')) && (
        <div className="mb-2 flex items-center justify-between gap-2 rounded-lg bg-emerald-400/10 px-2 py-1.5 text-[11px] font-semibold text-emerald-300">
          <span className="flex min-w-0 items-center gap-1.5" title={state.hosting?.address}>
            <Globe className="size-3.5 shrink-0" />
            <span className="truncate">{t('quickJoin.friends.hosting')}</span>
          </span>
          {state.hosting?.address && (
            <button
              type="button"
              onClick={copyAddress}
              aria-label={t('quickJoin.friends.copyAddress')}
              title={state.hosting.address}
              className="flex shrink-0 items-center gap-1 rounded-md bg-emerald-400/20 px-2 py-0.5 text-[10px] font-bold text-emerald-100 transition-colors hover:bg-emerald-400/30"
            >
              {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
              {copied ? t('quickJoin.friends.addressCopied') : t('quickJoin.friends.copyAddress')}
            </button>
          )}
        </div>
      )}
      {state.upload && (
        <p role="status" className="mt-2 px-2 text-[10px] leading-relaxed text-zinc-400 tabular-nums">
          {t('quickJoin.friends.uploadingFiles', { done: Math.min(state.upload.done + 1, state.upload.count), count: state.upload.count })}
        </p>
      )}
      {state.hostingStatus === 'announcing' && (
        <p className="mb-2 flex items-center gap-1.5 rounded-lg bg-cyan-400/10 px-2 py-1.5 text-[11px] font-semibold text-cyan-200">
          <Loader2 className="size-3.5 shrink-0 animate-spin" />
          <span className="truncate">{t('quickJoin.friends.announcing')}</span>
        </p>
      )}
      {state.hostingStatus === 'failed' && (
        <div className="mb-2 flex items-center justify-between gap-2 rounded-lg border border-amber-400/20 bg-amber-400/10 px-2 py-1.5 text-[11px] text-amber-200">
          <span className="flex min-w-0 items-center gap-1.5 font-semibold">
            <AlertTriangle className="size-3.5 shrink-0" />
            <span className="truncate">
              {state.hostingError === 'worldsNotSetUp' ? t('quickJoin.friends.announceNotSetUp') : t('quickJoin.friends.announceFailed')}
            </span>
          </span>
          <button
            type="button"
            onClick={state.retryAnnounce}
            disabled={state.retrying}
            className="shrink-0 rounded-md bg-amber-400/20 px-2 py-0.5 text-[10px] font-bold text-amber-100 transition-colors hover:bg-amber-400/30 disabled:cursor-wait disabled:opacity-60"
          >
            {t('quickJoin.friends.retry')}
          </button>
        </div>
      )}
      {body}
      {signedIn && state.hostingStatus === 'idle' && (!activeProfile || activeProfile.loader === 'vanilla') && (
        <p className="mt-2 px-2 text-[10px] leading-relaxed text-zinc-500">{t('quickJoin.friends.vanillaHint')}</p>
      )}
    </section>
  );
}

function FriendWorldCard({ world, disabled, joining, busy, progress, errorCode, notice, onJoin, onCancel, cancelling, offlineAccount }) {
  const { t } = useLanguage();
  const loader = LOADER_NAMES[world.loader] ?? world.loader;
  const canJoin = !disabled && !busy;
  let status;
  if (joining) {
    let text = t('quickJoin.friends.preparing');
    if (progress?.kind === 'loader') text = t('quickJoin.friends.installingLoader', { loader });
    else if (progress?.kind === 'mod' && progress.count) {
      text = t('quickJoin.friends.syncingMods', { done: Math.min((progress.done ?? 0) + 1, progress.count), count: progress.count });
    } else if (progress?.kind === 'file' && progress.count) {
      text = t('quickJoin.friends.syncingFiles', { done: Math.min((progress.done ?? 0) + 1, progress.count), count: progress.count });
    } else if (progress?.kind === 'waiting') text = t('quickJoin.friends.waitingUpload', { username: world.username });
    else if (progress?.kind === 'launch') text = t('quickJoin.friends.launching');
    if (cancelling) text = t('quickJoin.friends.cancelling');
    status = (
      <span className="mt-0.5 flex items-center gap-1 text-[11px] font-medium text-cyan-300">
        <Loader2 className="size-3 shrink-0 animate-spin" />
        <span className="truncate">{text}</span>
      </span>
    );
  } else {
    status = <span className="mt-0.5 block truncate text-[11px] font-medium text-emerald-300/90">{t('quickJoin.friends.oneClick')}</span>;
  }
  return (
    <li>
      <button
        type="button"
        onClick={() => onJoin(world)}
        disabled={!canJoin}
        aria-label={t('quickJoin.friends.join', { username: world.username })}
        title={t('quickJoin.friends.oneClick')}
        className="flex w-full items-center gap-3 rounded-xl border border-emerald-400/15 bg-emerald-400/[0.04] p-2.5 text-left transition-colors hover:border-emerald-300/50 hover:bg-emerald-400/[0.09] disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:border-emerald-400/15 disabled:hover:bg-emerald-400/[0.04]"
      >
        <span className="relative shrink-0">
          <Avatar name={world.username} url={world.avatarUrl} />
          <span className="absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full bg-emerald-400 ring-2 ring-zinc-900" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold text-zinc-100">@{world.username}</span>
          <span className="block truncate text-[11px] text-zinc-400">
            {world.profileName ? `${world.profileName} · ` : ''}
            {world.mcVersion} · {loader}
          </span>
          {status}
          {offlineAccount && !joining && <span className="mt-0.5 block text-[11px] leading-snug text-amber-200/90">{t('quickJoin.friends.offlineAccount')}</span>}
          {errorCode && <span className="mt-0.5 block text-[11px] text-red-300">{joinErrorText(t, errorCode, world, loader)}</span>}
          {notice && <span className="mt-0.5 block text-[11px] leading-snug text-amber-200">{notice}</span>}
        </span>
      </button>
      {joining && progress?.kind !== 'launch' && (
        <button
          type="button"
          onClick={onCancel}
          disabled={cancelling}
          className="mt-1 flex w-full items-center justify-center gap-1 rounded-lg border border-white/10 py-1 text-[11px] font-semibold text-zinc-400 transition-colors hover:border-red-400/40 hover:text-red-300 disabled:opacity-50"
        >
          <X className="size-3" />
          {t('quickJoin.friends.cancel')}
        </button>
      )}
    </li>
  );
}

function joinErrorText(t, code, world, loader) {
  if (code === 'noLoaderForVersion') return t('quickJoin.friends.noLoaderForVersion', { loader, version: world.mcVersion });
  if (code === 'hostUploading') return t('quickJoin.friends.hostUploading', { username: world.username });
  if (code === 'worldChanged') return t('quickJoin.friends.worldChanged');
  if (code === 'worldClosed') return t('quickJoin.friends.worldClosed');
  if (code === 'joinInProgress') return t('quickJoin.friends.joinInProgress');
  if (code === 'profileRunning' || code === 'busy') return t('quickJoin.friends.gameRunning');
  if (code === 'offline' || code === 'network') return t('quickJoin.friends.offline');
  return t('quickJoin.friends.joinFailed');
}

function ServerCard({ server, status, disabled, onJoin, onRemove }) {
  const { t } = useLanguage();
  const showAddress = server.name !== server.address;
  let state;
  if (!status || status.loading) {
    state = (
      <span className="flex items-center gap-1 text-zinc-500">
        <Loader2 className="size-3 animate-spin" />
        {t('quickJoin.pinging')}
      </span>
    );
  } else if (status.online) {
    state = (
      <span className="flex items-center gap-1 text-emerald-300/90 tabular-nums">
        <Wifi className="size-3" />
        {t('quickJoin.players', { online: status.players.online.toLocaleString(), max: status.players.max.toLocaleString() })}
        <span className="text-zinc-500">· {t('quickJoin.ping', { ms: status.latency })}</span>
      </span>
    );
  } else {
    state = (
      <span className="flex items-center gap-1 text-zinc-500">
        <WifiOff className="size-3" />
        {t('quickJoin.offline')}
      </span>
    );
  }

  return (
    <li className="group relative">
      <button
        type="button"
        onClick={onJoin}
        disabled={disabled}
        title={status?.motd || server.address}
        className="flex w-full items-center gap-3 rounded-xl border border-white/5 bg-white/[0.03] p-2.5 pr-9 text-left transition-colors hover:border-cyan-400/40 hover:bg-cyan-400/[0.06] disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:border-white/5 disabled:hover:bg-white/[0.03]"
      >
        {status?.favicon ? (
          <img src={status.favicon} alt="" className="size-10 shrink-0 rounded-lg [image-rendering:pixelated]" />
        ) : (
          <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-white/5 text-zinc-400">
            <Server className="size-5" />
          </span>
        )}
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold text-zinc-100">{server.name}</span>
          {showAddress && <span className="block truncate text-[11px] text-zinc-500">{server.address}</span>}
          <span className="mt-0.5 block text-[11px]">{state}</span>
        </span>
      </button>
      <button
        type="button"
        onClick={onRemove}
        aria-label={t('quickJoin.remove', { name: server.name })}
        title={t('quickJoin.remove', { name: server.name })}
        className="absolute top-2 right-2 rounded-md p-1 text-zinc-600 opacity-0 transition hover:bg-red-500/10 hover:text-red-300 group-hover:opacity-100 focus-visible:opacity-100"
      >
        <Trash2 className="size-3.5" />
      </button>
    </li>
  );
}

function AddServerForm({ servers, onDone }) {
  const { t } = useLanguage();
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    if (!address.trim()) return;
    setSaving(true);
    const res = await servers.add({ name, address });
    setSaving(false);
    if (res?.error) setError(res);
    else onDone();
  };

  return (
    <form onSubmit={submit} className="mt-2 space-y-2 rounded-xl border border-white/10 bg-zinc-950/40 p-3">
      <div className="flex items-center justify-between">
        <p className="text-xs font-semibold text-zinc-200">{t('quickJoin.add')}</p>
        <button type="button" onClick={onDone} aria-label={t('common.cancel')} className="rounded-md p-0.5 text-zinc-500 hover:text-zinc-200">
          <X className="size-3.5" />
        </button>
      </div>
      <input
        value={name}
        onChange={(e) => setName(e.target.value)}
        maxLength={32}
        placeholder={t('quickJoin.namePlaceholder')}
        aria-label={t('quickJoin.name')}
        className={`${INPUT_CLASS} py-2 text-xs`}
        autoFocus
      />
      <input
        value={address}
        onChange={(e) => {
          setAddress(e.target.value);
          setError(null);
        }}
        maxLength={260}
        spellCheck={false}
        placeholder={t('quickJoin.addressPlaceholder')}
        aria-label={t('quickJoin.address')}
        aria-invalid={Boolean(error)}
        className={`${INPUT_CLASS} py-2 font-mono text-xs`}
      />
      {error && <p className="text-[11px] text-red-300">{accountErrorText(t, error)}</p>}
      <button type="submit" disabled={saving || !address.trim()} className={`${PRIMARY_BUTTON} w-full justify-center`}>
        {saving ? <Loader2 className="size-3.5 animate-spin" /> : <Plus className="size-3.5" />}
        {t('quickJoin.save')}
      </button>
    </form>
  );
}
