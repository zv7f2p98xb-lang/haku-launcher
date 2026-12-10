// Ayarlar, Profiller ve Mağaza ekranlarında ortak kullanılan küçük arayüz parçaları
import { useEffect } from 'react';
import { X } from 'lucide-react';
import { useLanguage } from '../i18n/LanguageContext.jsx';
import { playToggle } from '../audio/sfx.js';

export const INPUT_CLASS =
  'w-full rounded-xl border border-white/10 bg-zinc-950/60 px-4 py-2.5 text-sm font-medium text-zinc-100 placeholder:text-zinc-600 focus:border-cyan-400/50 focus:ring-2 focus:ring-cyan-400/15 focus:outline-none';
export const SECONDARY_BUTTON =
  'flex items-center gap-2 rounded-lg border border-white/10 px-4 py-2 text-xs font-semibold text-zinc-300 transition-colors hover:border-cyan-400/40 hover:text-cyan-200 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:border-white/10 disabled:hover:text-zinc-300';
export const PRIMARY_BUTTON =
  'flex items-center gap-2 rounded-lg bg-cyan-400 px-4 py-2 text-xs font-bold text-zinc-950 transition-colors hover:bg-cyan-300 disabled:cursor-not-allowed disabled:opacity-50';

export function ToggleRow({ label, hint, checked, onChange }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <div className="min-w-0">
        <p className="text-sm font-medium text-zinc-200">{label}</p>
        {hint && <p className="mt-0.5 text-xs text-zinc-500">{hint}</p>}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        onClick={() => {
          const next = !checked;
          onChange(next);
          playToggle(next);
        }}
        className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${
          checked ? 'bg-cyan-400 shadow-[0_0_14px_rgb(34_211_238/0.4)]' : 'bg-white/10'
        }`}
      >
        <span
          className={`absolute top-0.5 left-0.5 size-5 rounded-full bg-zinc-50 shadow transition-transform duration-200 ${
            checked ? 'translate-x-5' : ''
          }`}
        />
      </button>
    </div>
  );
}

export function SectionTitle({ icon: Icon, title, subtitle }) {
  return (
    <div className="flex items-center gap-3">
      <span className="flex size-10 items-center justify-center rounded-xl bg-cyan-400/10 text-cyan-300">
        <Icon className="size-5" />
      </span>
      <div>
        <h3 className="text-sm font-semibold text-zinc-100">{title}</h3>
        <p className="text-xs text-zinc-500">{subtitle}</p>
      </div>
    </div>
  );
}

/** Ekranı karartan pencere. Esc ve dışarı tıklama kapatır (kapatılamaz durumda değilse). */
export function Modal({ title, onClose, closable = true, children, width = 'max-w-lg' }) {
  const { t } = useLanguage();
  useEffect(() => {
    if (!closable) return undefined;
    const onKey = (e) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [closable, onClose]);

  return (
    <div
      className="animate-fade-in absolute inset-0 z-40 flex items-center justify-center bg-black/60 p-8 backdrop-blur-sm"
      onMouseDown={(e) => closable && e.target === e.currentTarget && onClose()}
    >
      <div role="dialog" aria-modal="true" aria-label={title} className={`glass w-full ${width} rounded-2xl p-6 shadow-2xl shadow-black/60`}>
        <div className="mb-5 flex items-center justify-between gap-4">
          <h3 className="text-lg font-bold text-zinc-100">{title}</h3>
          {closable && (
            <button type="button" onClick={onClose} aria-label={t('common.close')} className="rounded-lg p-1 text-zinc-500 transition-colors hover:bg-white/5 hover:text-zinc-200">
              <X className="size-4" />
            </button>
          )}
        </div>
        {children}
      </div>
    </div>
  );
}

const LOADER_STYLES = {
  vanilla: 'bg-emerald-400/10 text-emerald-300',
  fabric: 'bg-amber-300/10 text-amber-200',
  quilt: 'bg-fuchsia-400/10 text-fuchsia-300',
  forge: 'bg-orange-400/10 text-orange-300',
  neoforge: 'bg-rose-400/10 text-rose-300',
};

/** Profil loader'ı için küçük renkli etiket (metni çağıran verir) */
export function LoaderBadge({ loader, children }) {
  return (
    <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${LOADER_STYLES[loader] ?? LOADER_STYLES.vanilla}`}>
      {children}
    </span>
  );
}
