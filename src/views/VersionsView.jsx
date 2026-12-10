import { useEffect, useMemo, useState } from 'react';
import { Check, CloudOff, Download, HardDrive, Loader2, Plus, RefreshCw, Search } from 'lucide-react';
import { useLanguage } from '../i18n/LanguageContext.jsx';
import { playNav } from '../audio/sfx.js';
import { formatPlaytime } from '../hooks/usePlaytime.js';
import VersionTypeBadge from '../components/VersionTypeBadge.jsx';

// Liste 900+ sürüm içerebiliyor; cam efektli satırları parça parça göster
const PAGE_SIZE = 120;
const OLD_TYPES = new Set(['old_alpha', 'old_beta']);

export default function VersionsView({ version, onVersionChange, onPlay, versions, filters, busy, onCreateProfile, playtime }) {
  const { t } = useLanguage();
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(PAGE_SIZE);

  // Etiketler çeviri dosyalarındadır: versions.filters.<id>
  const filterIds = useMemo(
    () => [
      'all',
      'release',
      ...(filters.showSnapshots ? ['snapshot'] : []),
      ...(filters.showOldVersions ? ['old'] : []),
      'installed',
    ],
    [filters.showSnapshots, filters.showOldVersions],
  );
  const activeFilter = filterIds.includes(filter) ? filter : 'all';

  const dateFormat = useMemo(
    () => new Intl.DateTimeFormat(t('meta.dateLocale'), { day: 'numeric', month: 'long', year: 'numeric' }),
    [t],
  );

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    return versions.versions.filter((v) => {
      if (activeFilter === 'installed' && !v.installed) return false;
      if (activeFilter === 'old' && !OLD_TYPES.has(v.type)) return false;
      if ((activeFilter === 'release' || activeFilter === 'snapshot') && v.type !== activeFilter) return false;
      return !q || v.id.toLowerCase().includes(q);
    });
  }, [versions.versions, activeFilter, query]);

  // Filtre/arama değişince baştan başla
  useEffect(() => setLimit(PAGE_SIZE), [activeFilter, query]);

  const offline = versions.source === 'cache' || versions.source === 'local';

  return (
    <section className="animate-fade-in flex h-full flex-col bg-gradient-to-b from-slate-900/60 to-zinc-950 px-10 pt-10">
      <header className="flex items-end justify-between gap-6">
        <div>
          <h2 className="text-2xl font-bold text-zinc-100">{t('versions.title')}</h2>
          <p className="mt-1 text-sm text-zinc-500">{t('versions.subtitle')}</p>
        </div>

        <div className="flex items-center gap-2">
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
          <button
            type="button"
            onClick={() => versions.reload(true)}
            disabled={versions.loading}
            aria-label={t('versions.refresh')}
            title={t('versions.refresh')}
            className="glass flex size-10 items-center justify-center rounded-xl text-zinc-400 transition-colors hover:border-cyan-400/40 hover:text-cyan-200 disabled:opacity-50"
          >
            <RefreshCw className={`size-4 ${versions.loading ? 'animate-spin' : ''}`} />
          </button>
          {/* Fabric / Forge vb. ile oynamak için seçili sürümden profil oluştur */}
          <button
            type="button"
            onClick={onCreateProfile}
            disabled={versions.versions.length === 0}
            className="flex h-10 items-center gap-2 rounded-xl bg-cyan-400 px-4 text-xs font-bold text-zinc-950 transition-colors hover:bg-cyan-300 disabled:opacity-50"
          >
            <Plus className="size-3.5" strokeWidth={3} />
            {t('versions.createProfile')}
          </button>
        </div>
      </header>

      <div className="mt-6 flex items-center gap-2">
        {filterIds.map((id) => (
          <button
            key={id}
            type="button"
            onClick={() => setFilter(id)}
            className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors ${
              activeFilter === id
                ? 'bg-cyan-400 text-zinc-950'
                : 'bg-white/5 text-zinc-400 hover:bg-white/10 hover:text-zinc-200'
            }`}
          >
            {t(`versions.filters.${id}`)}
          </button>
        ))}

        {offline && (
          <span className="ml-auto flex items-center gap-1.5 rounded-lg bg-amber-400/10 px-3 py-1.5 text-xs font-medium text-amber-300">
            <CloudOff className="size-3.5" />
            {t(`versions.source.${versions.source}`)}
          </span>
        )}
      </div>

      <ul className="mt-5 -mr-4 flex-1 space-y-2 overflow-y-auto pr-4 pb-10">
        {versions.loading && versions.versions.length === 0 && (
          <li className="flex items-center justify-center gap-2 py-16 text-sm text-zinc-500">
            <Loader2 className="size-4 animate-spin" />
            {t('versions.loading')}
          </li>
        )}
        {!versions.loading && list.length === 0 && (
          <li className="py-16 text-center text-sm text-zinc-600">
            {versions.error ? t(`versions.errors.${versions.error === 'desktopOnly' ? 'desktopOnly' : 'unknown'}`) : t('versions.empty')}
          </li>
        )}
        {list.slice(0, limit).map((v) => {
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
                  <span className="font-semibold text-zinc-100">{t('common.minecraftVersion', { version: v.id })}</span>
                  <VersionTypeBadge type={v.type} />
                  {v.id === versions.latest?.release && (
                    <span className="rounded bg-cyan-400/10 px-1.5 py-0.5 text-[10px] font-semibold text-cyan-300">
                      {t('versions.latest')}
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-xs text-zinc-500">
                  {v.releaseTime && dateFormat.format(new Date(v.releaseTime))}
                  {v.releaseTime && ' · '}
                  {v.installed ? t('versions.installed') : t('versions.notInstalled')}
                  {formatPlaytime(t, playtime?.versions[v.id]?.ms) && (
                    <span className="text-cyan-300/70"> · {t('playtime.played', { time: formatPlaytime(t, playtime.versions[v.id].ms) })}</span>
                  )}
                </p>
              </div>

              {selected ? (
                <button
                  type="button"
                  onClick={() => onPlay(v.id)}
                  disabled={busy}
                  className="flex items-center gap-1.5 rounded-lg bg-cyan-400 px-4 py-2 text-xs font-bold text-zinc-950 transition-colors hover:bg-cyan-300 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Check className="size-3.5" strokeWidth={3} />
                  {t('versions.selectedPlay')}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    playNav();
                    onVersionChange(v.id);
                  }}
                  disabled={busy}
                  className="rounded-lg border border-white/10 px-4 py-2 text-xs font-semibold text-zinc-300 transition-colors hover:border-cyan-400/40 hover:text-cyan-200 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {t('versions.select')}
                </button>
              )}
            </li>
          );
        })}
        {list.length > limit && (
          <li className="pt-2 text-center">
            <button
              type="button"
              onClick={() => setLimit((l) => l + PAGE_SIZE)}
              className="rounded-lg border border-white/10 px-4 py-2 text-xs font-semibold text-zinc-400 transition-colors hover:border-cyan-400/40 hover:text-cyan-200"
            >
              {t('versions.showMore', { count: list.length - limit })}
            </button>
          </li>
        )}
      </ul>
    </section>
  );
}
