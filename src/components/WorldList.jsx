import { useCallback, useEffect, useState } from 'react';
import { Archive, Check, FolderArchive, FolderOpen, Globe2, Loader2 } from 'lucide-react';
import { useLanguage } from '../i18n/LanguageContext.jsx';
import { playSuccess } from '../audio/sfx.js';
import ProgressBar from './ProgressBar.jsx';
import { accountErrorText } from './AccountsCard.jsx';
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from './ui.jsx';

const api = () => window.haku?.worlds;
const dateTime = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short' });
export function formatSize(bytes) {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** saves klasöründeki dünyalar + tek tıkla .zip yedek */
export default function WorldList({ scope }) {
  const { t } = useLanguage();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [progress, setProgress] = useState({}); // folder → { processed, total }
  const [results, setResults] = useState({}); // folder → { ok, name } | { error }

  const load = useCallback(async () => {
    const res = await api()?.list(scope);
    if (res?.error) setError(res);
    else setData(res);
  }, [scope]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(
    () =>
      api()?.onProgress((p) => {
        if (p.scope !== scope) return;
        setProgress((s) => ({ ...s, [p.folder]: p }));
      }),
    [scope],
  );

  const backup = async (folder) => {
    setResults((r) => ({ ...r, [folder]: null }));
    setProgress((s) => ({ ...s, [folder]: { processed: 0, total: 0 } }));
    const res = await api().backup(scope, folder);
    setProgress((s) => {
      const next = { ...s };
      delete next[folder];
      return next;
    });
    if (res?.error) {
      setResults((r) => ({ ...r, [folder]: { error: res } }));
    } else {
      setResults((r) => ({ ...r, [folder]: { ok: true, name: res.backup.name } }));
      playSuccess();
      setData((d) => ({ ...d, backups: res.backups }));
    }
  };

  const openBackups = async () => {
    const res = await api()?.openBackups(scope);
    if (res?.error) setError(res);
  };

  if (error && !data) return <p className="text-sm text-red-300">{accountErrorText(t, error)}</p>;
  if (!data) {
    return (
      <p className="flex items-center gap-2 py-16 text-sm text-zinc-500">
        <Loader2 className="size-4 animate-spin" />
        {t('library.loading')}
      </p>
    );
  }

  const latest = data.backups[0];

  return (
    <div>
      <div className="mb-4 flex items-center justify-between gap-4">
        <p className="text-xs text-zinc-500">
          {t('library.worlds.count', { count: data.worlds.length })}
          {data.backups.length > 0 && (
            <>
              {' · '}
              {t('library.worlds.backupCount', { count: data.backups.length })}
              {latest && ` · ${t('library.worlds.lastBackup', { date: dateTime.format(new Date(latest.createdAt)) })}`}
            </>
          )}
        </p>
        <button type="button" onClick={openBackups} className={SECONDARY_BUTTON}>
          <FolderArchive className="size-3.5" />
          {t('library.worlds.openBackups')}
        </button>
      </div>

      {data.worlds.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed border-white/10 py-16 text-center">
          <Globe2 className="size-8 text-zinc-600" />
          <p className="text-sm font-semibold text-zinc-300">{t('library.worlds.emptyTitle')}</p>
          <p className="max-w-sm text-xs text-zinc-500">{t('library.worlds.emptyHint')}</p>
        </div>
      ) : (
        <ul className="space-y-2">
          {data.worlds.map((w) => {
            const p = progress[w.folder];
            const result = results[w.folder];
            const percent = p?.total ? Math.min(100, Math.round((p.processed / p.total) * 100)) : null;
            return (
              <li key={w.folder} className="rounded-xl border border-white/5 bg-[#11161F] p-3">
                <div className="flex items-center gap-3">
                  {w.icon ? (
                    <img src={w.icon} alt="" className="size-12 shrink-0 rounded-lg [image-rendering:pixelated]" />
                  ) : (
                    <span className="flex size-12 shrink-0 items-center justify-center rounded-lg bg-white/5 text-zinc-500">
                      <Globe2 className="size-5" />
                    </span>
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-zinc-100">
                      {w.name}
                      {w.name !== w.folder && <span className="ml-2 text-[11px] font-normal text-zinc-600">{w.folder}</span>}
                    </p>
                    <p className="mt-0.5 truncate text-[11px] text-zinc-500">
                      {[
                        w.gameMode && t(`library.worlds.modes.${w.gameMode}`),
                        w.version && t('common.minecraftVersion', { version: w.version }),
                        t('library.worlds.lastPlayed', { date: dateTime.format(new Date(w.lastPlayed)) }),
                        formatSize(w.size),
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => api().openFolder(scope, w.folder)}
                    aria-label={t('library.worlds.openWorld', { name: w.name })}
                    title={t('library.worlds.openWorld', { name: w.name })}
                    className="rounded-lg p-2 text-zinc-500 transition-colors hover:bg-white/5 hover:text-zinc-200"
                  >
                    <FolderOpen className="size-4" />
                  </button>
                  <button type="button" onClick={() => backup(w.folder)} disabled={Boolean(p)} className={PRIMARY_BUTTON}>
                    {p ? <Loader2 className="size-3.5 animate-spin" /> : <Archive className="size-3.5" />}
                    {p ? t('library.worlds.backingUp') : t('library.worlds.backup')}
                  </button>
                </div>

                {p && (
                  <div className="mt-3">
                    <ProgressBar value={percent} label={t('library.worlds.compressing')} detail={p.total ? `${formatSize(p.processed)} / ${formatSize(p.total)}` : null} />
                  </div>
                )}
                {result?.ok && (
                  <p className="mt-2 flex items-center gap-1.5 text-[11px] text-emerald-300/90">
                    <Check className="size-3.5" />
                    {t('library.worlds.saved', { name: result.name })}
                    <button type="button" onClick={openBackups} className="ml-1 font-semibold text-cyan-300 hover:underline">
                      {t('library.worlds.openBackups')}
                    </button>
                  </p>
                )}
                {result?.error && <p className="mt-2 text-[11px] text-red-300">{accountErrorText(t, result.error)}</p>}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
