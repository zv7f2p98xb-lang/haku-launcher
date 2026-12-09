import { useEffect, useRef, useState } from 'react';
import { Check, ChevronUp } from 'lucide-react';
import { VERSIONS } from '../data/versions.js';
import iceBlock from '../assets/ice-block.png';
import { useLanguage } from '../i18n/LanguageContext.jsx';

/** Yukarı doğru açılan özel sürüm seçici. */
export default function VersionSelect({ value, onChange, disabled }) {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const current = VERSIONS.find((v) => v.id === value) ?? VERSIONS[0];

  // Dışarı tıklayınca veya Esc ile kapat
  useEffect(() => {
    if (!open) return;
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

  return (
    <div ref={rootRef} className="relative w-64">
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        className="glass flex w-full items-center gap-3 rounded-xl px-4 py-3 text-left transition-colors hover:border-cyan-400/30 disabled:cursor-not-allowed disabled:opacity-50"
      >
        <span className="flex size-9 items-center justify-center rounded-lg bg-cyan-400/10">
          <img
            src={iceBlock}
            alt=""
            draggable={false}
            className="size-7 drop-shadow-[0_0_6px_rgb(125_211_252/0.45)]"
          />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[10px] font-semibold tracking-widest text-zinc-500 uppercase">
            {t('home.versionSelectLabel')}
          </span>
          <span className="block truncate text-sm font-semibold text-zinc-100">
            {t('common.minecraftVersion', { version: current.id })}
          </span>
        </span>
        <ChevronUp
          className={`size-4 text-zinc-500 transition-transform duration-200 ${open ? '' : 'rotate-180'}`}
        />
      </button>

      {open && (
        <ul
          role="listbox"
          className="glass animate-fade-in absolute bottom-full left-0 mb-2 max-h-72 w-full overflow-y-auto rounded-xl p-1.5 shadow-2xl shadow-black/60"
        >
          {VERSIONS.map((v) => {
            const selected = v.id === current.id;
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
                  className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm transition-colors ${
                    selected ? 'bg-cyan-400/10 text-cyan-200' : 'text-zinc-300 hover:bg-white/5'
                  }`}
                >
                  <span className="flex-1 font-medium">{v.id}</span>
                  <span
                    className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                      v.type === 'snapshot' ? 'bg-amber-400/10 text-amber-300' : 'bg-white/5 text-zinc-400'
                    }`}
                  >
                    {t(`common.versionTypes.${v.type}`)}
                  </span>
                  {selected ? (
                    <Check className="size-4 text-cyan-300" />
                  ) : (
                    <span className="size-4" />
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
