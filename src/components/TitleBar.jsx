import { useEffect, useState } from 'react';
import { Maximize, Minimize, Minus, Snowflake, X } from 'lucide-react';
import { useLanguage } from '../i18n/LanguageContext.jsx';

// window.haku, electron/preload.js içinde contextBridge ile tanımlanır.
// Tarayıcıda (Electron dışında) açılırsa çökmemesi için opsiyonel zincir kullanılır.
const api = window.haku?.window;

/** Tam ekran durumu ana süreçten gelir; F11 / Esc ile değişse de ikon doğru kalır. */
function useFullscreen() {
  const [fullscreen, setFullscreen] = useState(false);

  useEffect(() => {
    let alive = true;
    api?.isFullscreen?.().then((value) => alive && setFullscreen(Boolean(value)));
    const off = api?.onStateChange?.((s) => setFullscreen(Boolean(s?.fullscreen)));
    return () => {
      alive = false;
      off?.();
    };
  }, []);

  return fullscreen;
}

const buttonClass =
  'flex h-full w-11 items-center justify-center text-zinc-400 transition-colors hover:bg-white/10 hover:text-white';

export default function TitleBar() {
  const { t } = useLanguage();
  const fullscreen = useFullscreen();
  const fullscreenLabel = fullscreen ? t('titleBar.exitFullscreen') : t('titleBar.fullscreen');

  return (
    <header className="drag relative z-20 flex h-9 shrink-0 items-center justify-between border-b border-white/5 bg-zinc-950/80 pl-4 backdrop-blur-md">
      <div className="flex items-center gap-2">
        <Snowflake className="size-3.5 text-cyan-400" strokeWidth={2.5} />
        <span className="text-[11px] font-semibold tracking-[0.25em] text-zinc-400">{t('app.titleBar')}</span>
      </div>

      <div className="no-drag flex h-full">
        <button
          type="button"
          aria-label={t('titleBar.minimize')}
          title={t('titleBar.minimize')}
          onClick={() => api?.minimize()}
          className={buttonClass}
        >
          <Minus className="size-4" />
        </button>
        <button
          type="button"
          aria-label={fullscreenLabel}
          aria-pressed={fullscreen}
          title={`${fullscreenLabel} (F11)`}
          onClick={() => api?.toggleFullscreen?.()}
          className={buttonClass}
        >
          {fullscreen ? <Minimize className="size-3.5" /> : <Maximize className="size-3.5" />}
        </button>
        <button
          type="button"
          aria-label={t('titleBar.close')}
          title={t('titleBar.close')}
          onClick={() => api?.close()}
          className="flex h-full w-11 items-center justify-center text-zinc-400 transition-colors hover:bg-red-500 hover:text-white"
        >
          <X className="size-4" />
        </button>
      </div>
    </header>
  );
}
