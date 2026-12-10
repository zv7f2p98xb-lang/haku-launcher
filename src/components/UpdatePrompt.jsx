import { useEffect, useState } from 'react';
import { Download, Loader2, RotateCw } from 'lucide-react';
import { useLanguage } from '../i18n/LanguageContext.jsx';
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from './ui.jsx';

/**
 * Güncelleme indirildiğinde kurulumu SORAN pencere. Haku kendiliğinden kurmaz:
 * "Update now" → kurar ve yeniden açılır; "Later" → bu oturumda bir daha sormaz (bir sonraki açılışta sorar;
 * Ayarlar → Updates'ten istendiği an kurulabilir). Minecraft açıkken sorulmaz, oyun kapanınca sorulur.
 */
export default function UpdatePrompt({ updates, gameBusy }) {
  const { t } = useLanguage();
  const [dismissed, setDismissed] = useState(null);
  const [installing, setInstalling] = useState(false);
  const s = updates.status;
  const open = s?.state === 'downloaded' && dismissed !== s.newVersion && !gameBusy;

  useEffect(() => {
    if (!open || installing) return undefined;
    const onKey = (e) => e.key === 'Escape' && setDismissed(s.newVersion);
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, installing, s?.newVersion]);

  if (!open) return null;

  const install = async () => {
    setInstalling(true);
    const res = await updates.install();
    if (res?.error) setInstalling(false);
  };

  return (
    <div className="animate-fade-in fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-8 backdrop-blur-sm">
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="update-prompt-title"
        aria-describedby="update-prompt-body"
        className="glass w-full max-w-md rounded-2xl p-6 shadow-2xl shadow-black/60"
      >
        <div className="flex items-start gap-4">
          <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-sky-400/10 text-sky-300">
            <Download className="size-5" />
          </span>
          <div className="min-w-0">
            <h3 id="update-prompt-title" className="text-lg font-bold text-zinc-100">
              {t('updates.prompt.title')}
            </h3>
            <p className="text-xs text-zinc-500">{t('updates.prompt.current', { version: s.version })}</p>
          </div>
        </div>

        <p id="update-prompt-body" className="mt-4 text-sm text-zinc-300">
          {t('updates.prompt.body', { version: s.newVersion })}
        </p>

        {s.notes && (
          <div className="mt-4 rounded-xl border border-white/5 bg-zinc-950/50 px-4 py-3">
            <p className="mb-1.5 text-[10px] font-semibold tracking-widest text-zinc-500 uppercase">{t('updates.prompt.notes')}</p>
            <p className="max-h-40 overflow-y-auto text-xs whitespace-pre-line text-zinc-400">{s.notes}</p>
          </div>
        )}

        <div className="mt-6 flex justify-end gap-3">
          <button type="button" onClick={() => setDismissed(s.newVersion)} disabled={installing} className={SECONDARY_BUTTON}>
            {t('updates.prompt.later')}
          </button>
          <button type="button" onClick={install} disabled={installing} autoFocus className={PRIMARY_BUTTON}>
            {installing ? <Loader2 className="size-4 animate-spin" /> : <RotateCw className="size-4" />}
            {installing ? t('updates.prompt.installing') : t('updates.prompt.now')}
          </button>
        </div>
      </div>
    </div>
  );
}
