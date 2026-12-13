import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, Download, Heart, Loader2, Plus, Search, Sparkles, Trash2 } from 'lucide-react';
import { useLanguage } from '../i18n/LanguageContext.jsx';
import { playNav, playSuccess } from '../audio/sfx.js';
import { LoaderBadge, PRIMARY_BUTTON, SECONDARY_BUTTON } from './ui.jsx';
import { errorText } from './CreateProfileDialog.jsx';

const MOD_LOADERS = ['fabric', 'forge', 'neoforge', 'quilt'];
const EXTRA_TYPES = ['shader', 'resourcepack'];
const COMPATIBLE_LOADERS = {
  fabric: new Set(['fabric']),
  quilt: new Set(['quilt', 'fabric']),
  forge: new Set(['forge']),
  neoforge: new Set(['neoforge']),
};
const defaultTabFor = (loader) => (MOD_LOADERS.includes(loader) ? loader : 'fabric');
const SORTS = ['relevance', 'downloads', 'follows', 'updated', 'newest'];
const PAGE = 20;
// Shader'lar Fabric/Quilt/NeoForge'da Iris moduyla çalışır
const IRIS_LOADERS = new Set(['fabric', 'quilt', 'neoforge']);

const api = () => window.haku?.modrinth;

// Kategori listesi oturum boyunca değişmez
let categoriesCache = null;
async function loadCategories() {
  if (!categoriesCache) {
    const res = await api()?.categories();
    if (res?.categories) categoriesCache = res.categories;
  }
  return categoriesCache ?? [];
}

/**
 * Modrinth mağazası: profilin Minecraft sürümü ve loader'ı ile uyumlu içerik.
 * installed: profilde kurulu içerik listesi (Kurulu/Kaldır durumu ve Iris kontrolü için)
 */
export default function ModStore({
  profile,
  installed,
  allProfiles,
  onChanged,
  onSelectProfile,
  onCreateProfile,
  disabled,
}) {
  const { t } = useLanguage();
  const [tab, setTab] = useState(() => defaultTabFor(profile.loader));
  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');
  const [sort, setSort] = useState('relevance');
  const [category, setCategory] = useState(null);
  const [categories, setCategories] = useState([]);
  const [result, setResult] = useState({ hits: [], total: 0, needsLoader: false });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [ops, setOps] = useState({}); // projectId → { busy, error }
  const requestId = useRef(0);

  const isModTab = MOD_LOADERS.includes(tab);
  const type = isModTab ? 'mod' : tab;
  const modLoader = isModTab ? tab : null;
  const canInstallMod = !isModTab || Boolean(COMPATIBLE_LOADERS[profile.loader]?.has(tab));

  useEffect(() => {
    setTab(defaultTabFor(profile.loader));
  }, [profile.id, profile.loader]);

  const matchingProfile = useMemo(() => {
    if (!isModTab || canInstallMod || !Array.isArray(allProfiles)) return null;
    return (
      allProfiles.find((p) => p.id !== profile.id && p.mcVersion === profile.mcVersion && p.loader === tab) ??
      allProfiles.find((p) => p.id !== profile.id && p.mcVersion === profile.mcVersion && COMPATIBLE_LOADERS[p.loader]?.has(tab)) ??
      null
    );
  }, [allProfiles, canInstallMod, isModTab, profile.id, profile.mcVersion, tab]);

  const compact = useMemo(() => new Intl.NumberFormat(t('meta.dateLocale'), { notation: 'compact' }), [t]);

  useEffect(() => {
    loadCategories().then(setCategories);
  }, []);

  useEffect(() => {
    const id = setTimeout(() => setDebounced(query.trim()), 350);
    return () => clearTimeout(id);
  }, [query]);

  // Tür değişince kategori sıfırlanır (her türün kendi kategorileri var)
  useEffect(() => setCategory(null), [type]);

  const search = useCallback(
    async (offset) => {
      const modrinth = api();
      if (!modrinth) return;
      const id = ++requestId.current;
      setLoading(true);
      setError(null);
      if (offset === 0) setResult({ hits: [], total: 0, needsLoader: false });
      const res = await modrinth.search(profile.id, {
        query: debounced,
        type,
        loader: modLoader ?? undefined,
        sort,
        categories: category ? [category] : [],
        offset,
        limit: PAGE,
      });
      if (id !== requestId.current) return;
      setLoading(false);
      if (res?.error) {
        setError(res);
        return;
      }
      setResult((prev) => ({
        hits: offset ? [...prev.hits, ...res.hits] : res.hits,
        total: res.total,
        needsLoader: Boolean(res.needsLoader),
      }));
    },
    [profile.id, debounced, type, modLoader, sort, category],
  );

  useEffect(() => {
    search(0);
  }, [search]);

  // Kurulu/Kaldır durumu her zaman profildeki gerçek kayda göre
  const installedIds = useMemo(() => new Set(installed.map((i) => i.projectId)), [installed]);
  const hasIris = installed.some((i) => i.slug === 'iris');

  const run = async (projectId, call) => {
    setOps((o) => ({ ...o, [projectId]: { busy: true } }));
    const res = await call(api());
    setOps((o) => ({ ...o, [projectId]: res?.error ? { error: res } : {} }));
    onChanged();
  };
  const install = (projectId) =>
    run(projectId, async (m) => {
      const res = await m.install(profile.id, projectId);
      if (res && !res.error) playSuccess();
      return res;
    });
  const uninstall = (projectId) => run(projectId, (m) => m.uninstall(profile.id, projectId));

  const typeCategories = categories.filter((c) => c.type === type && c.header === 'categories');
  const searchPlaceholder = isModTab
    ? t('store.searchModsPlaceholder', { loader: t(`profiles.loaders.${tab}`) })
    : t('store.searchPlaceholder');

  const selectTab = (next) => {
    if (next === tab) return;
    playNav();
    setTab(next);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div
        role="tablist"
        aria-label={t('store.tabsLabel')}
        className="flex flex-wrap items-center gap-1 self-start rounded-xl bg-white/5 p-1"
      >
        {MOD_LOADERS.map((id) => {
          const active = tab === id;
          const isProfileLoader = profile.loader === id;
          return (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => selectTab(id)}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                active ? 'bg-cyan-400 text-zinc-950' : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {isProfileLoader && (
                <span
                  title={t('store.activeProfileLoader', { loader: t(`profiles.loaders.${id}`) })}
                  className={`size-1.5 rounded-full ${active ? 'bg-zinc-950' : 'bg-cyan-400'}`}
                />
              )}
              {t(`profiles.loaders.${id}`)}
            </button>
          );
        })}
        <span aria-hidden="true" className="mx-0.5 h-4 w-px bg-white/10" />
        {EXTRA_TYPES.map((id) => {
          const active = tab === id;
          return (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => selectTab(id)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                active ? 'bg-cyan-400 text-zinc-950' : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {t(`store.types.${id}`)}
            </button>
          );
        })}
      </div>

      <div className="mt-2.5 flex items-center gap-2">
        <label className="glass flex min-w-0 flex-1 items-center gap-2 rounded-xl px-3 py-2 focus-within:border-cyan-400/40">
          <Search className="size-4 text-zinc-500" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={searchPlaceholder}
            aria-label={searchPlaceholder}
            className="w-full bg-transparent text-sm text-zinc-200 placeholder:text-zinc-600 focus:outline-none"
          />
        </label>
        <select
          value={sort}
          onChange={(e) => setSort(e.target.value)}
          aria-label={t('store.sortLabel')}
          className="glass w-44 shrink-0 appearance-none rounded-xl px-3 py-2.5 text-xs font-medium text-zinc-200 focus:border-cyan-400/40 focus:outline-none [&>option]:bg-zinc-900"
        >
          {SORTS.map((id) => (
            <option key={id} value={id}>
              {t(`store.sort.${id}`)}
            </option>
          ))}
        </select>
      </div>

      {typeCategories.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {typeCategories.map((c) => (
            <button
              key={c.name}
              type="button"
              onClick={() => setCategory((cur) => (cur === c.name ? null : c.name))}
              aria-pressed={category === c.name}
              className={`rounded-md px-2.5 py-1 text-[11px] font-medium capitalize transition-colors ${
                category === c.name ? 'bg-cyan-400/20 text-cyan-200 ring-1 ring-cyan-400/40' : 'bg-white/5 text-zinc-500 hover:text-zinc-300'
              }`}
            >
              {c.name.replace(/-/g, ' ')}
            </button>
          ))}
        </div>
      )}

      {isModTab && !canInstallMod && (
        <div className="mt-3 flex items-center gap-3 rounded-xl border border-amber-400/20 bg-amber-400/5 px-4 py-2.5">
          <p className="flex-1 text-xs text-amber-200">
            {profile.loader === 'vanilla'
              ? t('store.vanillaLoaderHint', { loader: t(`profiles.loaders.${tab}`) })
              : t('store.mismatchLoaderHint', {
                  profileLoader: t(`profiles.loaders.${profile.loader}`),
                  loader: t(`profiles.loaders.${tab}`),
                })}
          </p>
          {matchingProfile && onSelectProfile ? (
            <button type="button" onClick={() => onSelectProfile(matchingProfile.id)} className={SECONDARY_BUTTON}>
              {t('store.switchProfile', { name: matchingProfile.name })}
            </button>
          ) : (
            onCreateProfile && (
              <button
                type="button"
                onClick={() => onCreateProfile({ mcVersion: profile.mcVersion, loader: tab })}
                className={PRIMARY_BUTTON}
              >
                <Plus className="size-3.5" />
                {t('store.createLoaderProfile', { loader: t(`profiles.loaders.${tab}`) })}
              </button>
            )
          )}
        </div>
      )}

      {type === 'shader' && IRIS_LOADERS.has(profile.loader) && !hasIris && (
        <div className="mt-3 flex items-center gap-3 rounded-xl border border-cyan-400/20 bg-cyan-400/5 px-4 py-2.5">
          <Sparkles className="size-4 shrink-0 text-cyan-300" />
          <p className="flex-1 text-xs text-cyan-100">{t('store.irisHint')}</p>
          <button type="button" onClick={() => install('iris')} disabled={disabled || ops.iris?.busy} className={PRIMARY_BUTTON}>
            {ops.iris?.busy && <Loader2 className="size-3.5 animate-spin" />}
            {t('store.installIris')}
          </button>
        </div>
      )}
      {type === 'shader' && !IRIS_LOADERS.has(profile.loader) && (
        <p className="mt-3 rounded-xl border border-amber-400/20 bg-amber-400/5 px-4 py-2.5 text-xs text-amber-200">
          {t(profile.loader === 'forge' ? 'store.shaderForge' : 'store.shaderVanilla')}
        </p>
      )}

      <ul className="mt-4 -mr-3 flex-1 space-y-2 overflow-y-auto pr-3 pb-6">
        {result.needsLoader && <li className="py-14 text-center text-sm text-zinc-500">{t('store.needsLoader')}</li>}
        {error && <li className="py-14 text-center text-sm text-red-300">{errorText(t, error)}</li>}
        {!result.needsLoader && !error && !loading && result.hits.length === 0 && (
          <li className="py-14 text-center text-sm text-zinc-600">{t('store.empty')}</li>
        )}

        {result.hits.map((hit) => {
          const isInstalled = canInstallMod && installedIds.has(hit.projectId);
          const op = ops[hit.projectId] ?? {};
          const hitLoaders = isModTab ? MOD_LOADERS.filter((l) => hit.categories?.includes(l)) : [];
          return (
            <li key={hit.projectId} className="glass flex items-start gap-4 rounded-xl px-4 py-3">
              {hit.iconUrl ? (
                <img src={hit.iconUrl} alt="" loading="lazy" draggable={false} className="size-12 shrink-0 rounded-lg bg-white/5 object-cover" />
              ) : (
                <span className="size-12 shrink-0 rounded-lg bg-white/5" />
              )}
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline gap-2">
                  <span className="truncate font-semibold text-zinc-100">{hit.title}</span>
                  <span className="shrink-0 text-xs text-zinc-500">{t('store.by', { author: hit.author })}</span>
                </div>
                <p className="mt-0.5 line-clamp-2 text-xs leading-relaxed text-zinc-400">{hit.description}</p>
                <div className="mt-1.5 flex flex-wrap items-center gap-3 text-[11px] text-zinc-500">
                  <span className="flex items-center gap-1">
                    <Download className="size-3" />
                    {compact.format(hit.downloads)}
                  </span>
                  <span className="flex items-center gap-1">
                    <Heart className="size-3" />
                    {compact.format(hit.follows)}
                  </span>
                  {hitLoaders.length > 0 && (
                    <span className="flex flex-wrap items-center gap-1">
                      {hitLoaders.map((l) => (
                        <LoaderBadge key={l} loader={l}>
                          {t(`profiles.loaders.${l}`)}
                        </LoaderBadge>
                      ))}
                    </span>
                  )}
                </div>
                {op.error && <p className="mt-1.5 text-xs text-red-300">{errorText(t, op.error)}</p>}
              </div>

              <div className="flex shrink-0 flex-col items-end gap-1.5">
                {!canInstallMod ? (
                  <span
                    title={t('store.requiresLoaderHint', { loader: t(`profiles.loaders.${tab}`) })}
                    className="rounded-lg border border-white/10 bg-white/[0.03] px-3 py-1.5 text-xs font-semibold text-zinc-500"
                  >
                    {t('store.requiresLoader', { loader: t(`profiles.loaders.${tab}`) })}
                  </span>
                ) : isInstalled ? (
                  <>
                    <span className="flex items-center gap-1 text-xs font-semibold text-emerald-300">
                      <Check className="size-3.5" strokeWidth={3} />
                      {t('store.installed')}
                    </span>
                    <button
                      type="button"
                      onClick={() => uninstall(hit.projectId)}
                      disabled={disabled || op.busy}
                      className="flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-xs font-semibold text-zinc-400 transition-colors hover:border-red-400/40 hover:text-red-300 disabled:opacity-40"
                    >
                      {op.busy ? <Loader2 className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />}
                      {t('store.remove')}
                    </button>
                  </>
                ) : (
                  <button type="button" onClick={() => install(hit.projectId)} disabled={disabled || op.busy} className={PRIMARY_BUTTON}>
                    {op.busy ? <Loader2 className="size-3.5 animate-spin" /> : <Download className="size-3.5" />}
                    {t(op.busy ? 'store.installing' : 'store.install')}
                  </button>
                )}
              </div>
            </li>
          );
        })}

        {loading && (
          <li className="flex items-center justify-center gap-2 py-6 text-sm text-zinc-500">
            <Loader2 className="size-4 animate-spin" />
            {t('store.loading')}
          </li>
        )}
        {!loading && result.hits.length < result.total && (
          <li className="pt-2 text-center">
            <button
              type="button"
              onClick={() => search(result.hits.length)}
              className="rounded-lg border border-white/10 px-4 py-2 text-xs font-semibold text-zinc-400 transition-colors hover:border-cyan-400/40 hover:text-cyan-200"
            >
              {t('store.loadMore')}
            </button>
          </li>
        )}
      </ul>
      <p className="pt-2 text-[10px] text-zinc-600">{t('store.attribution', { version: profile.mcVersion })}</p>
    </div>
  );
}
