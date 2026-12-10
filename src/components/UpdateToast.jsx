import { useState } from 'react';
import { Download, RotateCw, X } from 'lucide-react';
import { useLanguage } from '../i18n/LanguageContext.jsx';

/** Güncelleme indirildiğinde sağ altta çıkan kart: hemen yeniden başlat ya da kapat (çıkışta kurulur). */
export default function UpdateToast({ updates, gameBusy }) {
  const { t } = useLanguage();
  const [dismissed, setDismissed] = useState(null);
  const s = updates.status;
  if (s?.state !== 'downloaded' || dismissed === s.newVersion) return null;

  return (
    <div role="status" className="glass fixed right-6 bottom-6 z-40 flex w-80 items-start gap-3 rounded-2xl p-4 shadow-xl">
      <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-sky-400/10 text-sky-300">
        <Download className="size-4" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-zinc-100">{t('updates.toast.title', { version: s.newVersion })}</p>
        <p className="mt-0.5 text-xs text-zinc-400">{t(gameBusy ? 'updates.toast.bodyBusy' : 'updates.toast.body')}</p>
        <button
          type="button"
          onClick={updates.install}
          disabled={gameBusy}
          className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-sky-400/15 px-3 py-1.5 text-xs font-semibold text-sky-200 transition-colors hover:bg-sky-400/25 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <RotateCw className="size-3.5" />
          {t('updates.restart')}
        </button>
      </div>
      <button
        type="button"
        onClick={() => setDismissed(s.newVersion)}
        aria-label={t('updates.toast.later')}
        className="rounded-md p-1 text-zinc-500 transition-colors hover:bg-white/5 hover:text-zinc-200"
      >
        <X className="size-4" />
      </button>
    </div>
  );
}
