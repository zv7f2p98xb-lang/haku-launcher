import { useMemo, useState } from 'react';
import { Loader2, Package } from 'lucide-react';
import { useLanguage } from '../i18n/LanguageContext.jsx';
import ProgressBar from './ProgressBar.jsx';
import { LoaderBadge, Modal, PRIMARY_BUTTON, SECONDARY_BUTTON } from './ui.jsx';
import { contentProgressLabel, contentProgressPercent, errorText } from './CreateProfileDialog.jsx';

/**
 * .mrpack / .zip modpaketi: önce paket bilgisi gösterilir, onaylanınca yeni bir profil olarak kurulur.
 * pack: { path, info } (okunmuş paket) ya da { error } (okunamadı)
 */
export default function ImportModpackDialog({ pack, profiles, onClose, onImported }) {
  const { t } = useLanguage();
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState(pack.error ? pack : null);
  const info = pack.info;

  const known = useMemo(() => new Set(profiles.profiles.map((p) => p.id)), [profiles.profiles]);
  const live = Object.values(profiles.progress).find((p) => !known.has(p.profileId));

  const start = async () => {
    setImporting(true);
    setError(null);
    const res = await profiles.importModpack(pack.path);
    setImporting(false);
    if (res?.error) setError(res);
    else onImported(res);
  };

  return (
    <Modal title={t('profiles.import.title')} onClose={onClose} closable={!importing}>
      {info && (
        <div className="flex items-start gap-4 rounded-xl border border-white/5 bg-white/[0.02] p-4">
          <span className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-cyan-400/10 text-cyan-300">
            <Package className="size-6" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate font-semibold text-zinc-100">{info.name}</p>
            {info.version && <p className="text-xs text-zinc-500">{t('profiles.import.packVersion', { version: info.version })}</p>}
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <LoaderBadge loader="vanilla">{t('common.minecraftVersion', { version: info.mcVersion })}</LoaderBadge>
              {info.loader !== 'vanilla' && (
                <LoaderBadge loader={info.loader}>
                  {t(`profiles.loaders.${info.loader}`)} {info.loaderVersion}
                </LoaderBadge>
              )}
              <span className="text-xs text-zinc-500">{t('profiles.import.fileCount', { count: info.fileCount })}</span>
            </div>
            {info.summary && <p className="mt-2 text-xs leading-relaxed text-zinc-400">{info.summary}</p>}
          </div>
        </div>
      )}

      {info && !importing && !error && <p className="mt-4 text-xs text-zinc-500">{t('profiles.import.explain')}</p>}

      {importing && (
        <div className="mt-5">
          <ProgressBar value={contentProgressPercent(live)} label={contentProgressLabel(t, live, info?.loader)} />
        </div>
      )}

      {error && (
        <p role="alert" className="mt-4 rounded-xl border border-red-400/20 bg-red-950/30 px-4 py-2.5 text-xs text-red-200">
          {errorText(t, error)}
        </p>
      )}

      <div className="mt-6 flex justify-end gap-2">
        <button type="button" onClick={onClose} disabled={importing} className={SECONDARY_BUTTON}>
          {t(info ? 'common.cancel' : 'common.close')}
        </button>
        {info && (
          <button type="button" onClick={start} disabled={importing} className={PRIMARY_BUTTON}>
            {importing && <Loader2 className="size-3.5 animate-spin" />}
            {t(importing ? 'profiles.import.importing' : 'profiles.import.submit')}
          </button>
        )}
      </div>
    </Modal>
  );
}
