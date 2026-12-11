import { useCallback, useEffect, useState } from 'react';
import { Check, CircleAlert, Download, ImageOff, Loader2, RefreshCw, Sparkles, Trash2, X } from 'lucide-react';
import { useLanguage } from '../i18n/LanguageContext.jsx';
import { playError, playSuccess } from '../audio/sfx.js';

const api = () => window.haku?.gallery;

const formatSize = (bytes) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(0.1, bytes / 1e6).toFixed(1)} MB`);

/**
 * Haku Galerisi: küratörlü canlı duvar kağıtları. İndir → doğrula → uygula.
 * background: useLiveBackground() dönüşü (uygulanınca ana sayfa arka planı hemen değişir).
 */
export default function WallpaperGallery({ background }) {
  const { t } = useLanguage();
  const [state, setState] = useState({ loading: true, items: [], stale: false, error: null });
  const [progress, setProgress] = useState({}); // id → { received, total } | { error }
  const [busy, setBusy] = useState(null); // uygulanan / silinen id
  const { setBackground, custom } = background;

  const load = useCallback(async () => {
    if (!api()) {
      setState({ loading: false, items: [], stale: false, error: 'desktopOnly' });
      return;
    }
    setState((s) => ({ ...s, loading: true }));
    const res = await api().list();
    setState({ loading: false, items: res?.items ?? [], stale: Boolean(res?.stale), error: res?.error ?? null });
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(
    () =>
      api()?.onProgress((p) => {
        if (p.done) return;
        setProgress((s) => ({ ...s, [p.id]: p.error ? { error: p.error } : { received: p.received, total: p.total } }));
      }),
    [],
  );

  // Etkin öğe, ana sayfadaki seçimle eşleşsin (kendi videonu seçince galeri rozeti kalkar)
  const activeId = custom?.kind === 'gallery' ? custom.galleryId : null;

  const download = async (item) => {
    setProgress((s) => ({ ...s, [item.id]: { received: 0, total: item.size } }));
    const res = await api().download(item.id);
    if (res?.ok) {
      setProgress((s) => {
        const { [item.id]: _, ...rest } = s;
        return rest;
      });
      setState((s) => ({ ...s, items: s.items.map((i) => (i.id === item.id ? { ...i, installed: true, updateAvailable: false } : i)) }));
      await apply(item);
    } else if (res?.error === 'canceled') {
      setProgress((s) => {
        const { [item.id]: _, ...rest } = s;
        return rest;
      });
    } else {
      playError();
      setProgress((s) => ({ ...s, [item.id]: { error: res?.error ?? 'unknown' } }));
    }
  };

  const apply = async (item) => {
    setBusy(item.id);
    const res = await api().apply(item.id);
    setBusy(null);
    if (res?.background) {
      setBackground(res.background);
      playSuccess();
    } else {
      playError();
      setProgress((s) => ({ ...s, [item.id]: { error: res?.error ?? 'unknown' } }));
    }
  };

  const remove = async (item) => {
    setBusy(item.id);
    const res = await api().remove(item.id);
    setBusy(null);
    if (res?.ok) {
      if ('background' in res) setBackground(res.background);
      setState((s) => ({
        ...s,
        items: s.items.filter((i) => !(i.id === item.id && i.retired)).map((i) => (i.id === item.id ? { ...i, installed: false, updateAvailable: false } : i)),
      }));
    }
  };

  return (
    <section className="mt-6 border-t border-white/5 pt-5" aria-label={t('gallery.title')}>
      <div className="flex items-start justify-between gap-4">
        <div>
          <h4 className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
            <Sparkles className="size-4 text-cyan-300" />
            {t('gallery.title')}
          </h4>
          <p className="mt-0.5 text-xs text-zinc-500">{t('gallery.subtitle')}</p>
        </div>
        <button
          type="button"
          onClick={load}
          disabled={state.loading || !api()}
          aria-label={t('gallery.refresh')}
          title={t('gallery.refresh')}
          className="rounded-lg p-1.5 text-zinc-400 transition-colors hover:bg-white/5 hover:text-cyan-300 disabled:opacity-40"
        >
          <RefreshCw className={`size-3.5 ${state.loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {state.stale && <p className="mt-3 text-[11px] text-amber-200/80">{t('gallery.stale')}</p>}

      {state.loading && !state.items.length ? (
        <div className="mt-4 grid grid-cols-3 gap-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="aspect-video animate-pulse rounded-xl bg-white/[0.04]" />
          ))}
        </div>
      ) : !state.items.length ? (
        <p className="mt-4 flex items-center gap-1.5 text-xs text-zinc-500">
          <CircleAlert className="size-3.5" />
          {t(`gallery.errors.${state.error ?? 'empty'}`)}
        </p>
      ) : (
        <ul className="mt-4 grid grid-cols-3 gap-3">
          {state.items.map((item) => (
            <WallpaperCard
              key={item.id}
              item={item}
              active={item.id === activeId}
              progress={progress[item.id]}
              busy={busy === item.id}
              onDownload={() => download(item)}
              onCancel={() => api().cancel(item.id)}
              onApply={() => apply(item)}
              onRemove={() => remove(item)}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function WallpaperCard({ item, active, progress, busy, onDownload, onCancel, onApply, onRemove }) {
  const { t } = useLanguage();
  const downloading = progress && !progress.error;
  const pct = downloading && progress.total ? Math.min(100, Math.round((progress.received / progress.total) * 100)) : 0;
  const meta = [item.author, item.size ? formatSize(item.size) : null, item.duration ? t('gallery.seconds', { count: item.duration }) : null].filter(Boolean).join(' · ');

  return (
    <li className={`overflow-hidden rounded-xl border bg-zinc-950/40 transition-colors ${active ? 'border-cyan-400/60 ring-1 ring-cyan-400/30' : 'border-white/10'}`}>
      <div className="relative aspect-video bg-zinc-900">
        {item.thumbnail ? (
          <img src={item.thumbnail} alt="" draggable={false} className="size-full object-cover [image-rendering:pixelated]" />
        ) : (
          <div className="flex size-full items-center justify-center text-zinc-700">
            <ImageOff className="size-6" />
          </div>
        )}
        {active && (
          <span className="absolute top-1.5 left-1.5 flex items-center gap-1 rounded bg-cyan-400 px-1.5 py-0.5 text-[10px] font-bold text-zinc-950">
            <Check className="size-3" />
            {t('gallery.inUse')}
          </span>
        )}
        {item.installed && !active && (
          <span className="absolute top-1.5 left-1.5 rounded bg-black/60 px-1.5 py-0.5 text-[10px] font-semibold text-zinc-200 backdrop-blur">{t('gallery.downloaded')}</span>
        )}
        {downloading && (
          <div className="absolute inset-x-0 bottom-0 h-1 bg-black/50">
            <div className="h-full bg-cyan-400 transition-[width] duration-150" style={{ width: `${pct}%` }} />
          </div>
        )}
      </div>
      <div className="p-2.5">
        <p className="truncate text-sm font-semibold text-zinc-100" title={item.description ?? undefined}>
          {item.name}
        </p>
        <p className="truncate text-[11px] text-zinc-500">{meta}</p>
        {progress?.error && (
          <p role="alert" className="mt-1 text-[11px] text-rose-300">
            {t(`gallery.errors.${progress.error}`)}
          </p>
        )}
        <div className="mt-2 flex items-center gap-1.5">
          {downloading ? (
            <>
              <span className="flex flex-1 items-center gap-1.5 text-[11px] text-cyan-200 tabular-nums">
                <Loader2 className="size-3.5 animate-spin" />
                {t('gallery.downloading', { percent: pct })}
              </span>
              <button type="button" onClick={onCancel} aria-label={t('gallery.cancel')} title={t('gallery.cancel')} className="rounded-md p-1 text-zinc-400 hover:bg-white/5 hover:text-zinc-100">
                <X className="size-3.5" />
              </button>
            </>
          ) : !item.installed || item.updateAvailable ? (
            <button
              type="button"
              onClick={onDownload}
              disabled={item.retired}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-cyan-400 px-2.5 py-1.5 text-xs font-bold text-zinc-950 transition-colors hover:bg-cyan-300 disabled:opacity-40"
            >
              <Download className="size-3.5" />
              {item.updateAvailable ? t('gallery.update') : t('gallery.download')}
            </button>
          ) : (
            <button
              type="button"
              onClick={onApply}
              disabled={active || busy}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-white/10 px-2.5 py-1.5 text-xs font-semibold text-zinc-200 transition-colors hover:border-cyan-400/40 hover:text-cyan-200 disabled:opacity-50 disabled:hover:border-white/10 disabled:hover:text-zinc-200"
            >
              {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />}
              {active ? t('gallery.inUse') : t('gallery.apply')}
            </button>
          )}
          {item.installed && !downloading && (
            <button
              type="button"
              onClick={onRemove}
              disabled={busy}
              aria-label={t('gallery.remove', { name: item.name })}
              title={t('gallery.remove', { name: item.name })}
              className="rounded-lg p-1.5 text-zinc-500 transition-colors hover:bg-rose-400/10 hover:text-rose-300 disabled:opacity-40"
            >
              <Trash2 className="size-3.5" />
            </button>
          )}
        </div>
      </div>
    </li>
  );
}
