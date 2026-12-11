import { Boxes, House, Images, Layers, MessagesSquare, Settings, TerminalSquare, Users } from 'lucide-react';
import { useLanguage } from '../i18n/LanguageContext.jsx';
import { playNav } from '../audio/sfx.js';

// Üzerine gelince çıkan etiket: opak zemin + yüksek katman, sayfa başlıklarının üstünde okunaklı kalsın
const TOOLTIP =
  'pointer-events-none absolute top-1/2 left-full z-50 ml-3 -translate-x-1 -translate-y-1/2 whitespace-nowrap rounded-md border border-sky-400/20 bg-[#0d131c] px-2.5 py-1 text-xs font-medium text-zinc-100 opacity-0 shadow-xl shadow-black/60 transition-all duration-150 group-hover:translate-x-0 group-hover:opacity-100';

// Etiketler çeviri dosyalarındadır: nav.<id>
export const TABS = [
  { id: 'home', icon: House },
  { id: 'versions', icon: Layers },
  { id: 'profiles', icon: Boxes },
  { id: 'library', icon: Images },
  { id: 'community', icon: MessagesSquare },
  { id: 'friends', icon: Users },
  { id: 'settings', icon: Settings },
];

export default function Sidebar({ active, onChange, consoleOpen, onToggleConsole, gameActive, friendRequests = 0, unreadMessages = 0 }) {
  const { t } = useLanguage();
  const consoleLabel = t('console.toggle');

  return (
    <nav className="relative z-50 flex w-[72px] shrink-0 flex-col items-center border-r border-white/5 bg-zinc-950/70 py-4 backdrop-blur-xl">
      <ul className="flex flex-col gap-2">
        {TABS.map(({ id, icon: Icon }) => {
          const isActive = active === id;
          const label = t(`nav.${id}`);
          // Bekleyen gelen arkadaşlık isteği sayısı
          const badge = id === 'friends' ? friendRequests + unreadMessages : 0;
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
                aria-label={badge ? `${label}, ${t('friends.badgeAria', { count: badge })}` : label}
                aria-current={isActive ? 'page' : undefined}
                onClick={() => {
                  if (!isActive) playNav();
                  onChange(id);
                }}
                className={`relative flex size-11 items-center justify-center rounded-xl transition-all duration-200 ${
                  isActive
                    ? 'bg-cyan-400/15 text-cyan-300 ring-1 ring-cyan-400/30'
                    : 'text-zinc-500 hover:bg-white/5 hover:text-zinc-200'
                }`}
              >
                <Icon className="size-5" strokeWidth={isActive ? 2.25 : 1.75} />
                {badge > 0 && (
                  <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-cyan-400 px-1 text-[10px] font-bold text-zinc-950 tabular-nums shadow-[0_0_10px_rgb(34_211_238/0.7)] ring-2 ring-zinc-950">
                    {badge > 9 ? '9+' : badge}
                  </span>
                )}
              </button>

              {/* Üzerine gelince etiket */}
              <span className={TOOLTIP}>
                {label}
              </span>
            </li>
          );
        })}
      </ul>

      {/* Oyun konsolu: en altta */}
      <div className="group relative mt-auto">
        <button
          type="button"
          aria-label={consoleLabel}
          aria-pressed={consoleOpen}
          onClick={() => {
            playNav();
            onToggleConsole();
          }}
          className={`relative flex size-11 items-center justify-center rounded-xl transition-all duration-200 ${
            consoleOpen
              ? 'bg-cyan-400/15 text-cyan-300 ring-1 ring-cyan-400/30'
              : 'text-zinc-500 hover:bg-white/5 hover:text-zinc-200'
          }`}
        >
          <TerminalSquare className="size-5" strokeWidth={consoleOpen ? 2.25 : 1.75} />
          {gameActive && (
            <span className="absolute top-2 right-2 size-2 rounded-full bg-emerald-400 shadow-[0_0_8px_rgb(52_211_153)]" />
          )}
        </button>
        <span className={TOOLTIP}>
          {consoleLabel}
        </span>
      </div>
    </nav>
  );
}
