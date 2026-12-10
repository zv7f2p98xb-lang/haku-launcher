import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Loader2, Plus, RefreshCw, Server, Trash2, Wifi, WifiOff, X } from 'lucide-react';
import { useLanguage } from '../i18n/LanguageContext.jsx';
import { accountErrorText } from './AccountsCard.jsx';
import { INPUT_CLASS, PRIMARY_BUTTON } from './ui.jsx';

/**
 * Ana sayfanın sağ üstünde açılır "Hızlı Sunucu Girişi" paneli.
 * Karta tıklamak oyunu seçili sürüm/profille başlatıp doğrudan o sunucuya bağlar.
 */
export default function QuickJoin({ servers, onJoin, disabled, targetLabel }) {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const panelRef = useRef(null);
  const { pingAll } = servers;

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
        </div>
      )}
    </div>
  );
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
