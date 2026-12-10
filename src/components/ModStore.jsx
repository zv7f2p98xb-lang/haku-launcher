import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, Download, Heart, Loader2, Search, Sparkles, Trash2 } from 'lucide-react';
import { useLanguage } from '../i18n/LanguageContext.jsx';
import { playSuccess } from '../audio/sfx.js';
import { PRIMARY_BUTTON } from './ui.jsx';
import { errorText } from './CreateProfileDialog.jsx';

const TYPES = ['mod', 'shader', 'resourcepack'];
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
export default function ModStore({ profile, installed, onChanged, disabled }) {
  const { t } = useLanguage();
  const [type, setType] = useState('mod');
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
      const res = await modrinth.search(profile.id, {
        query: debounced,
        type,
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
    [profile.id, debounced, type, sort, category],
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

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-2">
        <div className="flex gap-1 rounded-xl bg-white/5 p-1">
          {TYPES.map((id) => (
            <button
              key={id}
              type="button"
              onClick={() => setType(id)}
              aria-pressed={type === id}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                type === id ? 'bg-cyan-400 text-zinc-950' : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {t(`store.types.${id}`)}
            </button>
          ))}
        </div>

        <label className="glass ml-auto flex min-w-0 flex-1 items-center gap-2 rounded-xl px-3 py-2 focus-within:border-cyan-400/40">
          <Search className="size-4 text-zinc-500" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('store.searchPlaceholder')}
            aria-label={t('store.searchPlaceholder')}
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
          const isInstalled = installedIds.has(hit.projectId);
          const op = ops[hit.projectId] ?? {};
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
                <div className="mt-1.5 flex items-center gap-3 text-[11px] text-zinc-500">
                  <span className="flex items-center gap-1">
                    <Download className="size-3" />
                    {compact.format(hit.downloads)}
                  </span>
                  <span className="flex items-center gap-1">
                    <Heart className="size-3" />
                    {compact.format(hit.follows)}
                  </span>
                </div>
                {op.error && <p className="mt-1.5 text-xs text-red-300">{errorText(t, op.error)}</p>}
              </div>

              <div className="flex shrink-0 flex-col items-end gap-1.5">
                {isInstalled ? (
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
      <p className="pt-2 text-[10px] text-zinc-600">{t('store.attribution')}</p>
    </div>
  );
}
