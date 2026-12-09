import { useMemo, useState } from 'react';
import { Check, Download, HardDrive, Search } from 'lucide-react';
import { VERSIONS } from '../data/versions.js';
import { useLanguage } from '../i18n/LanguageContext.jsx';

// Etiketler çeviri dosyalarındadır: versions.filters.<id>
const FILTERS = ['all', 'release', 'snapshot', 'installed'];

export default function VersionsView({ version, onVersionChange, onPlay }) {
  const { t } = useLanguage();
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');

  const dateFormat = useMemo(
    () => new Intl.DateTimeFormat(t('meta.dateLocale'), { day: 'numeric', month: 'long', year: 'numeric' }),
    [t],
  );

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    return VERSIONS.filter((v) => {
      if (filter === 'installed' && !v.installed) return false;
      if ((filter === 'release' || filter === 'snapshot') && v.type !== filter) return false;
      return !q || v.id.toLowerCase().includes(q);
    });
  }, [filter, query]);

  return (
    <section className="animate-fade-in flex h-full flex-col bg-gradient-to-b from-slate-900/60 to-zinc-950 px-10 pt-10">
      <header className="flex items-end justify-between gap-6">
        <div>
          <h2 className="text-2xl font-bold text-zinc-100">{t('versions.title')}</h2>
          <p className="mt-1 text-sm text-zinc-500">{t('versions.subtitle')}</p>
        </div>

        <label className="glass flex w-64 items-center gap-2 rounded-xl px-3 py-2 focus-within:border-cyan-400/40">
          <Search className="size-4 text-zinc-500" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('versions.searchPlaceholder')}
            aria-label={t('versions.searchPlaceholder')}
            className="w-full bg-transparent text-sm text-zinc-200 placeholder:text-zinc-600 focus:outline-none"
          />
        </label>
      </header>

      <div className="mt-6 flex gap-2">
        {FILTERS.map((id) => (
          <button
            key={id}
            type="button"
            onClick={() => setFilter(id)}
            className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors ${
              filter === id
                ? 'bg-cyan-400 text-zinc-950'
                : 'bg-white/5 text-zinc-400 hover:bg-white/10 hover:text-zinc-200'
            }`}
          >
            {t(`versions.filters.${id}`)}
          </button>
        ))}
      </div>

      <ul className="mt-5 -mr-4 flex-1 space-y-2 overflow-y-auto pr-4 pb-10">
        {list.length === 0 && <li className="py-16 text-center text-sm text-zinc-600">{t('versions.empty')}</li>}
        {list.map((v) => {
          const selected = v.id === version;
          return (
            <li
              key={v.id}
              className={`glass flex items-center gap-4 rounded-xl px-4 py-3 transition-colors ${
                selected ? 'border-cyan-400/40 bg-cyan-400/[0.07]' : 'hover:border-white/15'
              }`}
            >
              <span
                className={`flex size-10 items-center justify-center rounded-lg ${
                  v.installed ? 'bg-cyan-400/10 text-cyan-300' : 'bg-white/5 text-zinc-500'
                }`}
              >
                {v.installed ? <HardDrive className="size-4.5" /> : <Download className="size-4.5" />}
              </span>

              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-zinc-100">
                    {t('common.minecraftVersion', { version: v.id })}
                  </span>
                  <span
                    className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                      v.type === 'snapshot' ? 'bg-amber-400/10 text-amber-300' : 'bg-white/5 text-zinc-400'
                    }`}
                  >
                    {t(`common.versionTypes.${v.type}`)}
                  </span>
                </div>
                <p className="mt-0.5 text-xs text-zinc-500">
                  {dateFormat.format(new Date(v.date))}
                  {' · '}
                  {v.installed ? t('versions.installed') : t('versions.notInstalled')}
                </p>
              </div>

              {selected ? (
                <button
                  type="button"
                  onClick={onPlay}
                  className="flex items-center gap-1.5 rounded-lg bg-cyan-400 px-4 py-2 text-xs font-bold text-zinc-950 transition-colors hover:bg-cyan-300"
                >
                  <Check className="size-3.5" strokeWidth={3} />
                  {t('versions.selectedPlay')}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => onVersionChange(v.id)}
                  className="rounded-lg border border-white/10 px-4 py-2 text-xs font-semibold text-zinc-300 transition-colors hover:border-cyan-400/40 hover:text-cyan-200"
                >
                  {t('versions.select')}
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
