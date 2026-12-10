import { useCallback, useEffect, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, Copy, FolderOpen, ImageOff, Loader2, Trash2, X } from 'lucide-react';
import { useLanguage } from '../i18n/LanguageContext.jsx';
import { accountErrorText } from './AccountsCard.jsx';
import { SECONDARY_BUTTON } from './ui.jsx';

const api = () => window.haku?.screenshots;
const dateTime = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short' });
const formatSize = (bytes) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

/** Oyun klasöründeki screenshots: küçük resim ızgarası + büyük önizleme */
export default function ScreenshotGallery({ scope }) {
  const { t } = useLanguage();
  const [items, setItems] = useState(null);
  const [error, setError] = useState(null);
  const [openIndex, setOpenIndex] = useState(null);

  const load = useCallback(async () => {
    const res = await api()?.list(scope);
    if (res?.error) setError(res);
    else setItems(res?.screenshots ?? []);
  }, [scope]);

  useEffect(() => {
    load();
  }, [load]);

  const openFolder = async () => {
    const res = await api()?.openFolder(scope);
    if (res?.error) setError(res);
  };

  if (error) return <p className="text-sm text-red-300">{accountErrorText(t, error)}</p>;
  if (!items) {
    return (
      <p className="flex items-center gap-2 py-16 text-sm text-zinc-500">
        <Loader2 className="size-4 animate-spin" />
        {t('library.loading')}
      </p>
    );
  }

  return (
    <div>
      <div className="mb-4 flex items-center justify-between gap-4">
        <p className="text-xs text-zinc-500">{t('library.screenshots.count', { count: items.length })}</p>
        <button type="button" onClick={openFolder} className={SECONDARY_BUTTON}>
          <FolderOpen className="size-3.5" />
          {t('library.screenshots.openFolder')}
        </button>
      </div>

      {items.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed border-white/10 py-16 text-center">
          <ImageOff className="size-8 text-zinc-600" />
          <p className="text-sm font-semibold text-zinc-300">{t('library.screenshots.emptyTitle')}</p>
          <p className="max-w-sm text-xs text-zinc-500">{t('library.screenshots.emptyHint')}</p>
        </div>
      ) : (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(210px,1fr))] gap-3">
          {items.map((item, i) => (
            <li key={item.name}>
              <button
                type="button"
                onClick={() => setOpenIndex(i)}
                className="group block w-full overflow-hidden rounded-xl border border-white/5 bg-[#11161F] text-left transition hover:border-cyan-400/40 hover:shadow-[0_0_24px_rgb(34_211_238/0.12)]"
              >
                <span className="block aspect-video overflow-hidden bg-zinc-950">
                  <img
                    src={item.thumbUrl}
                    alt={item.name}
                    loading="lazy"
                    decoding="async"
                    draggable={false}
                    className="size-full object-cover transition-transform duration-300 group-hover:scale-[1.04]"
                  />
                </span>
                <span className="block truncate px-2.5 py-1.5 text-[11px] text-zinc-500">{dateTime.format(new Date(item.mtime))}</span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {openIndex !== null && items[openIndex] && (
        <Lightbox
          scope={scope}
          items={items}
          index={openIndex}
          onIndex={setOpenIndex}
          onClose={() => setOpenIndex(null)}
          onDeleted={(list) => {
            setItems(list);
            if (list.length === 0) setOpenIndex(null);
            else setOpenIndex((i) => Math.min(i, list.length - 1));
          }}
        />
      )}
    </div>
  );
}

function Lightbox({ scope, items, index, onIndex, onClose, onDeleted }) {
  const { t } = useLanguage();
  const item = items[index];
  const [copied, setCopied] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState(null);

  const go = useCallback((delta) => onIndex((i) => (i + delta + items.length) % items.length), [items.length, onIndex]);

  useEffect(() => {
    setConfirmDelete(false);
    setCopied(false);
    setError(null);
  }, [index]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowLeft') go(-1);
      else if (e.key === 'ArrowRight') go(1);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [go, onClose]);

  const run = async (fn) => {
    setError(null);
    const res = await fn();
    if (res?.error) setError(res);
    return res;
  };

  const copy = async () => {
    const res = await run(() => api().copy(scope, item.name));
    if (res?.ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }
  };

  const remove = async () => {
    if (!confirmDelete) return setConfirmDelete(true);
    const res = await run(() => api().remove(scope, item.name));
    if (res?.screenshots) onDeleted(res.screenshots);
  };

  const navButton = 'absolute top-1/2 z-10 flex size-11 -translate-y-1/2 items-center justify-center rounded-full bg-zinc-950/70 text-zinc-200 backdrop-blur transition hover:bg-cyan-400 hover:text-zinc-950';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={item.name}
      className="animate-fade-in absolute inset-0 z-40 flex flex-col bg-[#090C10]/95 backdrop-blur-md"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="flex items-center gap-3 border-b border-white/5 px-6 py-3">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-zinc-100">{item.name}</p>
          <p className="text-[11px] text-zinc-500">
            {dateTime.format(new Date(item.mtime))} · {formatSize(item.size)} · {index + 1}/{items.length}
          </p>
        </div>
        {error && <p className="text-xs text-red-300">{accountErrorText(t, error)}</p>}
        <button type="button" onClick={copy} className={SECONDARY_BUTTON}>
          {copied ? <Check className="size-3.5 text-emerald-300" /> : <Copy className="size-3.5" />}
          {copied ? t('library.screenshots.copied') : t('library.screenshots.copy')}
        </button>
        <button type="button" onClick={() => run(() => api().reveal(scope, item.name))} className={SECONDARY_BUTTON}>
          <FolderOpen className="size-3.5" />
          {t('library.screenshots.reveal')}
        </button>
        <button
          type="button"
          onClick={remove}
          onBlur={() => setConfirmDelete(false)}
          className={
            confirmDelete
              ? 'flex items-center gap-2 rounded-lg bg-red-500 px-4 py-2 text-xs font-bold text-white transition-colors hover:bg-red-400'
              : `${SECONDARY_BUTTON} hover:border-red-400/40 hover:text-red-300`
          }
        >
          <Trash2 className="size-3.5" />
          {confirmDelete ? t('library.screenshots.confirmDelete') : t('library.screenshots.delete')}
        </button>
        <button type="button" onClick={onClose} aria-label={t('common.close')} className="ml-1 rounded-lg p-2 text-zinc-400 transition-colors hover:bg-white/5 hover:text-zinc-100">
          <X className="size-5" />
        </button>
      </div>

      <div className="relative flex min-h-0 flex-1 items-center justify-center p-6" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
        {items.length > 1 && (
          <button type="button" onClick={() => go(-1)} aria-label={t('library.screenshots.previous')} className={`${navButton} left-6`}>
            <ChevronLeft className="size-5" />
          </button>
        )}
        <img key={item.url} src={item.url} alt={item.name} draggable={false} className="max-h-full max-w-full rounded-lg object-contain shadow-2xl shadow-black/60" />
        {items.length > 1 && (
          <button type="button" onClick={() => go(1)} aria-label={t('library.screenshots.next')} className={`${navButton} right-6`}>
            <ChevronRight className="size-5" />
          </button>
        )}
      </div>
    </div>
  );
}
