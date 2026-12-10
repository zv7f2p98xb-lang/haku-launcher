import { CircleAlert, CircleCheck, Loader2, RefreshCw, RotateCw } from 'lucide-react';
import { useLanguage } from '../i18n/LanguageContext.jsx';
import ProgressBar from './ProgressBar.jsx';
import { PRIMARY_BUTTON, SECONDARY_BUTTON, SectionTitle } from './ui.jsx';

/** Ayarlar → Updates: sürüm, durum, elle kontrol ve "yeniden başlat ve güncelle". */
export default function UpdatesCard({ updates, gameBusy }) {
  const { t } = useLanguage();
  const s = updates.status ?? { state: 'unsupported' };
  const busy = s.state === 'checking' || s.state === 'downloading';

  let line;
  let tone = 'text-zinc-400';
  let Icon = null;
  if (s.state === 'error') {
    line = t(`updates.errors.${s.error ?? 'unknown'}`);
    tone = 'text-amber-200';
    Icon = CircleAlert;
  } else {
    line = t(`updates.states.${s.state}`, { version: s.newVersion, percent: s.percent ?? 0 });
    if (s.state === 'upToDate' || s.state === 'downloaded') {
      tone = 'text-sky-200';
      Icon = CircleCheck;
    } else if (busy) {
      Icon = Loader2;
    }
  }

  return (
    <div className="glass rounded-2xl p-6">
      <div className="flex items-start justify-between gap-4">
        <SectionTitle icon={RefreshCw} title={t('updates.title')} subtitle={t('updates.subtitle')} />
        {s.version && (
          <span className="shrink-0 rounded-md bg-white/5 px-2 py-1 text-xs font-semibold tabular-nums text-zinc-300">
            {t('updates.current', { version: s.version })}
          </span>
        )}
      </div>

      <p className={`mt-5 flex items-start gap-2 text-sm ${tone}`} aria-live="polite">
        {Icon && <Icon className={`mt-0.5 size-4 shrink-0 ${Icon === Loader2 ? 'animate-spin' : ''}`} />}
        {line}
      </p>
      {s.state === 'downloading' && (
        <div className="mt-3">
          <ProgressBar value={s.percent ?? 0} />
        </div>
      )}

      {s.state !== 'unsupported' && (
        <div className="mt-5 flex flex-wrap items-center gap-3">
          {s.state === 'downloaded' ? (
            <button type="button" onClick={updates.install} disabled={gameBusy} className={PRIMARY_BUTTON}>
              <RotateCw className="size-4" />
              {t('updates.restart')}
            </button>
          ) : (
            <button type="button" onClick={updates.check} disabled={busy} className={SECONDARY_BUTTON}>
              <RefreshCw className={`size-4 ${s.state === 'checking' ? 'animate-spin' : ''}`} />
              {t('updates.check')}
            </button>
          )}
          {s.state === 'downloaded' && gameBusy && <span className="text-xs text-zinc-500">{t('updates.busyHint')}</span>}
        </div>
      )}
    </div>
  );
}
