import { House, Layers, Settings } from 'lucide-react';
import { useLanguage } from '../i18n/LanguageContext.jsx';

// Etiketler çeviri dosyalarındadır: nav.<id>
export const TABS = [
  { id: 'home', icon: House },
  { id: 'versions', icon: Layers },
  { id: 'settings', icon: Settings },
];

export default function Sidebar({ active, onChange }) {
  const { t } = useLanguage();

  return (
    <nav className="relative z-10 flex w-[72px] shrink-0 flex-col items-center border-r border-white/5 bg-zinc-950/70 py-4 backdrop-blur-xl">
      <ul className="flex flex-col gap-2">
        {TABS.map(({ id, icon: Icon }) => {
          const isActive = active === id;
          const label = t(`nav.${id}`);
          return (
            <li key={id} className="group relative">
              {/* Aktif sekme göstergesi */}
              <span
                className={`absolute top-1/2 -left-4 h-6 w-1 -translate-y-1/2 rounded-r-full bg-cyan-400 shadow-[0_0_12px_rgb(34_211_238)] transition-all duration-300 ${
                  isActive ? 'opacity-100' : 'h-2 opacity-0'
                }`}
              />
              <button
                type="button"
                aria-label={label}
                aria-current={isActive ? 'page' : undefined}
                onClick={() => onChange(id)}
                className={`flex size-11 items-center justify-center rounded-xl transition-all duration-200 ${
                  isActive
                    ? 'bg-cyan-400/15 text-cyan-300 ring-1 ring-cyan-400/30'
                    : 'text-zinc-500 hover:bg-white/5 hover:text-zinc-200'
                }`}
              >
                <Icon className="size-5" strokeWidth={isActive ? 2.25 : 1.75} />
              </button>

              {/* Üzerine gelince etiket */}
              <span className="pointer-events-none absolute top-1/2 left-full ml-3 -translate-x-1 -translate-y-1/2 whitespace-nowrap rounded-md border border-white/10 bg-zinc-900 px-2.5 py-1 text-xs font-medium text-zinc-200 opacity-0 shadow-xl transition-all duration-150 group-hover:translate-x-0 group-hover:opacity-100">
                {label}
              </span>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
