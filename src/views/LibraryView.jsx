import { useCallback, useEffect, useState } from 'react';
import { CalendarDays, ChevronDown, FolderOpen, Globe2, Images, RefreshCw } from 'lucide-react';
import { useLanguage } from '../i18n/LanguageContext.jsx';
import ScreenshotGallery from '../components/ScreenshotGallery.jsx';
import WorldList from '../components/WorldList.jsx';
import PlaytimeHeatmap from '../components/PlaytimeHeatmap.jsx';

/**
 * Kütüphane: seçilen oyun klasörünün ekran görüntüleri ve dünyaları.
 * Varsayılan klasör, ana sayfada seçili profil (ya da vanilla için ortak klasör).
 */
export default function LibraryView({ defaultScope, profiles, playtime }) {
  const { t } = useLanguage();
  const [scopes, setScopes] = useState([{ scope: 'root', kind: 'root' }]);
  const [scope, setScope] = useState(defaultScope ?? 'root');
  const [tab, setTab] = useState('screenshots');
  const [reloadKey, setReloadKey] = useState(0);

  const loadScopes = useCallback(async () => {
    const res = await window.haku?.instances.list();
    if (!res?.scopes) return;
    setScopes(res.scopes);
    // Seçili klasör artık yoksa (profil silindi) ortak klasöre dön
    setScope((s) => (res.scopes.some((x) => x.scope === s) ? s : 'root'));
  }, []);

  useEffect(() => {
    loadScopes();
  }, [loadScopes, profiles]);

  const label = (s) => {
    if (s.kind === 'root') return t('library.scopes.root');
    if (s.kind === 'profile') return t('library.scopes.profile', { name: s.name, version: s.mcVersion, loader: t(`profiles.loaders.${s.loader}`) });
    return t('library.scopes.version', { version: s.name });
  };

  const TABS = [
    { id: 'screenshots', icon: Images },
    { id: 'worlds', icon: Globe2 },
    { id: 'playtime', icon: CalendarDays },
  ];

  return (
    <section className="animate-fade-in flex h-full flex-col bg-gradient-to-b from-slate-900/60 to-zinc-950 px-10 pt-10">
      <header className="flex flex-wrap items-end justify-between gap-6">
        <div>
          <h2 className="text-2xl font-bold text-zinc-100">{t('library.title')}</h2>
          <p className="mt-1 text-sm text-zinc-500">{t('library.subtitle')}</p>
        </div>

        {/* Oyun klasörü seçici (oynama süresi tüm klasörleri kapsar) */}
        <label className={`glass relative ${tab === 'playtime' ? 'invisible' : ''} flex w-80 items-center gap-2 rounded-xl px-3 py-2`}>
          <FolderOpen className="size-4 shrink-0 text-cyan-300" />
          <span className="sr-only">{t('library.scopeLabel')}</span>
          <select
            value={scope}
            onChange={(e) => setScope(e.target.value)}
            className="w-full min-w-0 appearance-none truncate bg-transparent pr-6 text-xs font-semibold text-zinc-200 focus:outline-none [&>option]:bg-zinc-900"
          >
            {scopes.map((s) => (
              <option key={s.scope} value={s.scope}>
                {label(s)}
              </option>
            ))}
          </select>
          <ChevronDown className="pointer-events-none absolute right-3 size-3.5 text-zinc-500" />
        </label>
      </header>

      <div className="mt-6 flex items-center gap-1 border-b border-white/5">
        {TABS.map(({ id, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            aria-current={tab === id ? 'page' : undefined}
            className={`-mb-px flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-semibold transition-colors ${
              tab === id ? 'border-cyan-400 text-cyan-300' : 'border-transparent text-zinc-500 hover:text-zinc-200'
            }`}
          >
            <Icon className="size-4" />
            {t(`library.tabs.${id}`)}
          </button>
        ))}
        <button
          type="button"
          onClick={() => setReloadKey((k) => k + 1)}
          aria-label={t('library.refresh')}
          title={t('library.refresh')}
          className="ml-auto rounded-lg p-2 text-zinc-500 transition-colors hover:bg-white/5 hover:text-zinc-200"
        >
          <RefreshCw className="size-4" />
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto pt-5 pb-10">
        {tab === 'playtime' ? (
          <PlaytimeHeatmap playtime={playtime} profiles={profiles} />
        ) : tab === 'screenshots' ? (
          <ScreenshotGallery key={`${scope}-${reloadKey}`} scope={scope} />
        ) : (
          <WorldList key={`${scope}-${reloadKey}`} scope={scope} />
        )}
      </div>
    </section>
  );
}
