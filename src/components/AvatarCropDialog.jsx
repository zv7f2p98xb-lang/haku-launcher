import { useCallback, useEffect, useRef, useState } from 'react';
import { CircleAlert, Loader2, ZoomIn, ZoomOut } from 'lucide-react';
import { Modal, PRIMARY_BUTTON, SECONDARY_BUTTON } from './ui.jsx';
import { useLanguage } from '../i18n/LanguageContext.jsx';

const VIEW = 288; // kırpma alanı (px)
const MIN_CROP = 16; // kaynakta en küçük kare (ana süreçteki sınırla aynı)
const MAX_ZOOM = 8;
const PREVIEW_SIZES = [64, 32];

/**
 * Profil fotoğrafı kırpma penceresi. image: { preview, width, height } (width/height kaynak piksel).
 * Kırpma kutusu kaynak piksel cinsinden { x, y, size } olarak onSave'e verilir.
 */
export default function AvatarCropDialog({ image, busy, error, onSave, onCancel }) {
  const { t } = useLanguage();
  const { width: w, height: h } = image;
  const minSide = Math.min(w, h);
  const maxZoom = Math.max(1, Math.min(MAX_ZOOM, minSide / Math.min(MIN_CROP, minSide)));

  // Görünüm: yakınlaştırma ve kaynak pikselde kırpma merkezi
  const [view, setView] = useState({ zoom: 1, cx: w / 2, cy: h / 2 });
  const size = minSide / view.zoom;
  const clampCenter = useCallback(
    (cx, cy, zoom) => {
      const half = minSide / zoom / 2;
      return { zoom, cx: Math.min(Math.max(cx, half), w - half), cy: Math.min(Math.max(cy, half), h - half) };
    },
    [minSide, w, h],
  );
  const x = view.cx - size / 2;
  const y = view.cy - size / 2;
  const scale = VIEW / size; // kaynak piksel → ekran pikseli

  // zoom: hedef değer ya da (mevcut) => hedef; anchor: kırpma alanında sabit kalacak nokta
  const setZoom = useCallback(
    (zoom, anchor) =>
      setView((v) => {
        const z = Math.min(Math.max(typeof zoom === 'function' ? zoom(v.zoom) : zoom, 1), maxZoom);
        if (!anchor) return clampCenter(v.cx, v.cy, z);
        // İmlecin altındaki nokta yerinde kalsın
        const oldSize = minSide / v.zoom;
        const newSize = minSide / z;
        const px = v.cx - oldSize / 2 + (anchor.x / VIEW) * oldSize;
        const py = v.cy - oldSize / 2 + (anchor.y / VIEW) * oldSize;
        return clampCenter(px - (anchor.x / VIEW) * newSize + newSize / 2, py - (anchor.y / VIEW) * newSize + newSize / 2, z);
      }),
    [clampCenter, maxZoom, minSide],
  );
  const pan = useCallback(
    (dx, dy) =>
      setView((v) => {
        const s = VIEW / (minSide / v.zoom);
        return clampCenter(v.cx - dx / s, v.cy - dy / s, v.zoom);
      }),
    [clampCenter, minSide],
  );

  // Sürükleyerek kaydırma
  const drag = useRef(null);
  const onPointerDown = (e) => {
    if (busy) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY };
  };
  const onPointerMove = (e) => {
    if (!drag.current) return;
    pan(e.clientX - drag.current.x, e.clientY - drag.current.y);
    drag.current = { x: e.clientX, y: e.clientY };
  };
  const endDrag = () => {
    drag.current = null;
  };

  // Tekerlekle yakınlaştırma (pasif olmayan dinleyici: sayfa kaymasın)
  const areaRef = useRef(null);
  useEffect(() => {
    const el = areaRef.current;
    if (!el) return undefined;
    const onWheel = (e) => {
      e.preventDefault();
      if (busy) return;
      const rect = el.getBoundingClientRect();
      const factor = Math.exp(-e.deltaY * 0.0015);
      setZoom((z) => z * factor, { x: e.clientX - rect.left, y: e.clientY - rect.top });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [busy, setZoom]);

  const save = () => !busy && onSave({ x: Math.round(x), y: Math.round(y), size: Math.round(size) });

  const onKeyDown = (e) => {
    if (busy) return;
    const step = e.shiftKey ? 40 : 10;
    const keys = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] };
    if (keys[e.key]) {
      e.preventDefault();
      pan(...keys[e.key]);
    } else if (e.key === '+' || e.key === '=') {
      e.preventDefault();
      setZoom((z) => z * 1.15);
    } else if (e.key === '-') {
      e.preventDefault();
      setZoom((z) => z / 1.15);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      save();
    }
  };

  const imgStyle = (box) => {
    const s = box / size;
    return { width: w * s, height: h * s, transform: `translate(${-x * s}px, ${-y * s}px)`, maxWidth: 'none' };
  };

  return (
    <Modal title={t('friends.avatar.cropTitle')} onClose={onCancel} closable={!busy} width="max-w-md">
      <p className="-mt-3 mb-4 text-xs text-zinc-500">{t('friends.avatar.cropHint')}</p>
      <div className="flex items-start gap-5">
        <div
          ref={areaRef}
          tabIndex={0}
          role="application"
          aria-label={t('friends.avatar.cropArea')}
          onKeyDown={onKeyDown}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          className="relative shrink-0 cursor-grab touch-none overflow-hidden rounded-xl bg-zinc-950 select-none focus-visible:ring-2 focus-visible:ring-cyan-400/60 focus-visible:outline-none active:cursor-grabbing"
          style={{ width: VIEW, height: VIEW }}
        >
          <img src={image.preview} alt="" draggable={false} className="pointer-events-none absolute top-0 left-0 origin-top-left" style={imgStyle(VIEW)} />
          {/* Daire dışı karartılır: yuvarlak avatarda görünecek alan */}
          <div className="pointer-events-none absolute inset-0 rounded-full shadow-[0_0_0_9999px_rgba(9,12,16,0.62)] ring-2 ring-cyan-300/70" />
        </div>
        <div className="flex flex-col items-center gap-3 pt-2">
          {PREVIEW_SIZES.map((box) => (
            <div key={box} className="relative overflow-hidden rounded-full bg-zinc-950 ring-1 ring-white/10" style={{ width: box, height: box }}>
              <img src={image.preview} alt="" draggable={false} className="absolute top-0 left-0 origin-top-left" style={imgStyle(box)} />
            </div>
          ))}
          <span className="text-[10px] text-zinc-600">{t('friends.avatar.preview')}</span>
        </div>
      </div>

      <div className="mt-4 flex items-center gap-3" style={{ width: VIEW }}>
        <button type="button" onClick={() => setZoom((z) => z / 1.25)} disabled={busy || view.zoom <= 1} aria-label={t('friends.avatar.zoomOut')} className="rounded-lg p-1 text-zinc-400 hover:text-zinc-100 disabled:opacity-40">
          <ZoomOut className="size-4" />
        </button>
        <input
          type="range"
          min={0}
          max={1000}
          value={maxZoom > 1 ? Math.round((Math.log(view.zoom) / Math.log(maxZoom)) * 1000) : 0}
          disabled={busy || maxZoom <= 1}
          onChange={(e) => setZoom(Math.exp((Number(e.target.value) / 1000) * Math.log(maxZoom)))}
          aria-label={t('friends.avatar.zoom')}
          className="h-1 flex-1 cursor-pointer accent-cyan-400"
        />
        <button type="button" onClick={() => setZoom((z) => z * 1.25)} disabled={busy || view.zoom >= maxZoom} aria-label={t('friends.avatar.zoomIn')} className="rounded-lg p-1 text-zinc-400 hover:text-zinc-100 disabled:opacity-40">
          <ZoomIn className="size-4" />
        </button>
      </div>

      {error && (
        <p role="alert" className="mt-4 flex items-start gap-2 text-xs text-rose-300">
          <CircleAlert className="mt-px size-3.5 shrink-0" />
          {error}
        </p>
      )}

      <div className="mt-6 flex justify-end gap-2">
        <button type="button" onClick={onCancel} disabled={busy} className={SECONDARY_BUTTON}>
          {t('common.cancel')}
        </button>
        <button type="button" onClick={save} disabled={busy} className={PRIMARY_BUTTON}>
          {busy && <Loader2 className="size-3.5 animate-spin" />}
          {t('friends.avatar.save')}
        </button>
      </div>
    </Modal>
  );
}
