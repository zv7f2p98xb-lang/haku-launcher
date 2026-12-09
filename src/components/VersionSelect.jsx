import { useEffect, useRef, useState } from 'react';
import { Check, ChevronUp, HardDrive, Loader2 } from 'lucide-react';
import iceBlock from '../assets/ice-block.png';
import { useLanguage } from '../i18n/LanguageContext.jsx';
import VersionTypeBadge from './VersionTypeBadge.jsx';

/**
 * Yukarı doğru açılan özel sürüm seçici.
 * versions: Mojang'dan gelen (ayarlara göre filtrelenmiş) liste.
 */
export default function VersionSelect({ value, onChange, versions, loading, disabled }) {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const listRef = useRef(null);
  const current = versions.find((v) => v.id === value);

  // Dışarı tıklayınca veya Esc ile kapat
  useEffect(() => {
    if (!open) return undefined;
    const onPointer = (e) => {
      if (!rootRef.current?.contains(e.target)) setOpen(false);
    };
    const onKey = (e) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  // Açılınca seçili sürüm görünür olsun (liste yüzlerce sürüm içerebilir)
  useEffect(() => {
    if (open) listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'center' });
  }, [open]);

  return (
    <div ref={rootRef} className="relative w-64 shrink-0">
      <button
        type="button"
        disabled={disabled || versions.length === 0}
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        className="glass flex w-full items-center gap-3 rounded-xl px-4 py-3 text-left transition-colors hover:border-cyan-400/30 disabled:cursor-not-allowed disabled:opacity-50"
      >
        <span className="flex size-9 items-center justify-center rounded-lg bg-cyan-400/10">
          <img src={iceBlock} alt="" draggable={false} className="size-7 drop-shadow-[0_0_6px_rgb(125_211_252/0.45)]" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[10px] font-semibold tracking-widest text-zinc-500 uppercase">
            {t('home.versionSelectLabel')}
          </span>
          <span className="flex items-center gap-1.5 truncate text-sm font-semibold text-zinc-100">
            {value ? t('common.minecraftVersion', { version: value }) : t('home.noVersion')}
            {current?.installed && <HardDrive className="size-3 shrink-0 text-cyan-300" aria-label={t('versions.installed')} />}
          </span>
        </span>
        {loading ? (
          <Loader2 className="size-4 animate-spin text-zinc-500" />
        ) : (
          <ChevronUp className={`size-4 text-zinc-500 transition-transform duration-200 ${open ? '' : 'rotate-180'}`} />
        )}
      </button>

      {open && (
        <ul
          ref={listRef}
          role="listbox"
          className="glass animate-fade-in absolute bottom-full left-0 mb-2 max-h-72 w-full overflow-y-auto rounded-xl p-1.5 shadow-2xl shadow-black/60"
        >
          {versions.map((v) => {
            const selected = v.id === value;
            return (
              <li key={v.id}>
                <button
                  type="button"
                  role="option"
                  aria-selected={selected}
                  onClick={() => {
                    onChange(v.id);
                    setOpen(false);
                  }}
                  className={`flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm transition-colors ${
                    selected ? 'bg-cyan-400/10 text-cyan-200' : 'text-zinc-300 hover:bg-white/5'
                  }`}
                >
                  <span className="min-w-0 flex-1 truncate font-medium">{v.id}</span>
                  {v.installed && <HardDrive className="size-3.5 shrink-0 text-cyan-300/80" aria-label={t('versions.installed')} />}
                  <VersionTypeBadge type={v.type} />
                  {selected ? <Check className="size-4 shrink-0 text-cyan-300" /> : <span className="size-4 shrink-0" />}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
