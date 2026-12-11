import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Copy, Eraser, TerminalSquare, X } from 'lucide-react';
import { useLanguage } from '../i18n/LanguageContext.jsx';

// Main 5000 satır tutar; DOM'u hafif tutmak için yalnızca son satırlar çizilir
const MAX_RENDERED = 1500;

const LEVEL_STYLES = {
  info: 'text-cyan-300',
  debug: 'text-zinc-500',
  game: 'text-zinc-300',
  error: 'text-red-300',
  warn: 'text-amber-300',
};

/** Canlı oyun logları. Açıkken main'den gelen loglara abone olur; kapalıyken hiçbir şey dinlemez. */
export default function GameConsole({ onClose, phase }) {
  const { t } = useLanguage();
  const [logs, setLogs] = useState([]);
  const listRef = useRef(null);
  const stickToBottom = useRef(true);

  useEffect(() => {
    const game = window.haku?.game;
    if (!game) return undefined;
    let alive = true;
    game.getLogs().then((res) => alive && res?.logs && setLogs(res.logs));
    const off = game.onLog((batch) => setLogs((prev) => [...prev, ...batch].slice(-5000)));
    return () => {
      alive = false;
      off();
    };
  }, []);

  // Kullanıcı yukarı kaydırmadıysa en alta yapış
  useLayoutEffect(() => {
    const el = listRef.current;
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight;
  }, [logs]);

  const onScroll = () => {
    const el = listRef.current;
    stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
  };

  const copy = () => navigator.clipboard?.writeText(logs.map((l) => l.text).join('\n')).catch(() => {});
  const clear = async () => {
    await window.haku?.game?.clearLogs();
    setLogs([]);
  };

  const visible = logs.length > MAX_RENDERED ? logs.slice(-MAX_RENDERED) : logs;

  return (
    <div className="animate-fade-in absolute inset-x-4 bottom-4 z-40 flex h-[55%] flex-col overflow-hidden rounded-2xl border border-white/10 bg-zinc-950/95 shadow-2xl shadow-black/60 backdrop-blur-xl">
      <header className="flex items-center gap-3 border-b border-white/5 px-4 py-2.5">
        <TerminalSquare className="size-4 text-cyan-300" />
        <h2 className="text-xs font-semibold tracking-widest text-zinc-300 uppercase">{t('console.title')}</h2>
        <span
          className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
            phase === 'running' ? 'bg-emerald-400/10 text-emerald-300' : phase === 'idle' ? 'bg-white/5 text-zinc-500' : 'bg-cyan-400/10 text-cyan-300'
          }`}
        >
          {t(`console.phase.${phase}`)}
        </span>
        <div className="ml-auto flex items-center gap-1">
          <IconButton icon={Copy} label={t('console.copy')} onClick={copy} />
          <IconButton icon={Eraser} label={t('console.clear')} onClick={clear} />
          <IconButton icon={X} label={t('console.close')} onClick={onClose} />
        </div>
      </header>

      <div
        ref={listRef}
        onScroll={onScroll}
        className="flex-1 overflow-y-auto px-4 py-3 font-mono text-[11px] leading-relaxed select-text"
      >
        {visible.length === 0 ? (
          <p className="text-zinc-600">{t('console.empty')}</p>
        ) : (
          visible.map((l, i) => (
            <div key={`${l.time}-${i}`} className={`break-all whitespace-pre-wrap ${LEVEL_STYLES[l.level] ?? LEVEL_STYLES.game}`}>
              {l.text}
            </div>
          ))
        )}
      </div>
    </div>
  );
}

function IconButton({ icon: Icon, label, onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className="rounded-lg p-1.5 text-zinc-500 transition-colors hover:bg-white/5 hover:text-zinc-200"
    >
      <Icon className="size-4" />
    </button>
  );
}
