import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CircleAlert,
  CircleCheck,
  Coffee,
  Download,
  Film,
  FolderOpen,
  Feather,
  Gamepad2,
  Gauge,
  Package,
  Layers,
  Loader2,
  MemoryStick,
  MonitorCog,
  RefreshCw,
  RotateCcw,
  Play,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Users,
  Volume2,
  Wand2,
} from 'lucide-react';
import { hasTranslation, useLanguage } from '../i18n/LanguageContext.jsx';
import ProgressBar from '../components/ProgressBar.jsx';
import AccountsCard from '../components/AccountsCard.jsx';
import WallpaperGallery from '../components/WallpaperGallery.jsx';
import { INPUT_CLASS, PRIMARY_BUTTON, SECONDARY_BUTTON, SectionTitle, ToggleRow } from '../components/ui.jsx';
import { BG_BLUR, BG_DIM } from '../hooks/useBackgroundEffects.js';
import { configureSfx, playLaunch, playNav } from '../audio/sfx.js';
import UpdatesCard from '../components/UpdatesCard.jsx';
import { useJavaInstall } from '../hooks/useJavaInstall.js';

export const RAM_MIN = 2;
// Bilgisayarın belleği bilinmiyorsa (tarayıcıda) kullanılan üst sınır
export const RAM_MAX = 16;

// Varsayılan video dosyasının adı (çevrilmez, dosya adıdır)
const DEFAULT_BG_FILENAME = 'default-bg.mp4';

// Minecraft kullanıcı adı kuralları: 3–16 karakter, harf, rakam ve alt çizgi
const USERNAME_RE = /^[A-Za-z0-9_]{3,16}$/;

/** Geçersizse hata çeviri anahtarını, geçerliyse null döndürür. */
export function validateUsername(name) {
  if (!name) return 'settings.username.errors.empty';
  if (name.length < 3) return 'settings.username.errors.tooShort';
  if (name.length > 16) return 'settings.username.errors.tooLong';
  if (!USERNAME_RE.test(name)) return 'settings.username.errors.invalidChars';
  return null;
}

function ramHintKey(gb) {
  if (gb <= 3) return 'settings.ram.hints.low';
  if (gb <= 6) return 'settings.ram.hints.recommended';
  if (gb <= 10) return 'settings.ram.hints.modded';
  return 'settings.ram.hints.high';
}

// Sağdaki "On this page" menüsünün sırası; başlıklar kartların kendi başlık çevirileridir
const SECTIONS = [
  { id: 'accounts', icon: Users, title: 'accounts.title' },
  { id: 'ram', icon: MemoryStick, title: 'settings.ram.title' },
  { id: 'java', icon: Coffee, title: 'settings.java.title' },
  { id: 'game', icon: Gamepad2, title: 'settings.game.title' },
  { id: 'versionList', icon: Layers, title: 'settings.versionList.title' },
  { id: 'launcher', icon: MonitorCog, title: 'settings.launcher.title' },
  { id: 'repair', icon: ShieldCheck, title: 'settings.repair.title' },
  { id: 'background', icon: Film, title: 'settings.background.title' },
  { id: 'updates', icon: RefreshCw, title: 'updates.title' },
];

// Bir bölüm, üst kenarı kaydırma alanının bu kadar px altına geldiğinde "aktif" sayılır
const SPY_OFFSET = 120;

/**
 * Kaydırma konumuna göre aktif bölümü izler; tıklamayla yumuşak kaydırır.
 * Tıklama sonrası kaydırma sürerken izleme durur, böylece vurgu ara bölümlerde titremez.
 */
function useSectionSpy(containerRef) {
  const [active, setActive] = useState(SECTIONS[0].id);
  const lockRef = useRef(null);
  const measureRef = useRef(() => {});

  // Kilidi (yeniden) kur; süre dolunca konumu bir kez ölç ki vurgu son duruma otursun
  const lock = useCallback((ms) => {
    clearTimeout(lockRef.current);
    lockRef.current = setTimeout(() => {
      lockRef.current = null;
      measureRef.current();
    }, ms);
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return undefined;
    let frame = 0;

    const measure = () => {
      frame = 0;
      if (lockRef.current) return;
      const top = container.getBoundingClientRect().top;
      let current = SECTIONS[0].id;
      for (const el of container.querySelectorAll('[data-section]')) {
        if (el.getBoundingClientRect().top - top <= SPY_OFFSET) current = el.dataset.section;
      }
      // En alta inildiyse son kısa bölümler de seçilebilsin
      if (container.scrollTop + container.clientHeight >= container.scrollHeight - 4) {
        current = SECTIONS[SECTIONS.length - 1].id;
      }
      setActive(current);
    };
    measureRef.current = measure;
    const onScroll = () => {
      // Tıklamayla başlayan kaydırma sürerken kilidi uzat
      if (lockRef.current) lock(150);
      else if (!frame) frame = requestAnimationFrame(measure);
    };

    measure();
    container.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      container.removeEventListener('scroll', onScroll);
      cancelAnimationFrame(frame);
      clearTimeout(lockRef.current);
      lockRef.current = null;
      measureRef.current = () => {};
    };
  }, [containerRef, lock]);

  const scrollTo = useCallback(
    (id) => {
      const el = containerRef.current?.querySelector(`[data-section="${id}"]`);
      if (!el) return;
      setActive(id);
      lock(700);
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    },
    [containerRef, lock],
  );

  return { active, scrollTo };
}

export default function SettingsView({ gameSettings, accounts, version, game, background, backgroundEffects, updates, focus }) {
  const { t } = useLanguage();
  const { settings, update } = gameSettings;
  const username = settings.username;
  const onUsernameChange = (value) => update({ username: value });
  // Üst sınır bu bilgisayarın belleğine göre ana süreçten gelir (Windows'a pay bırakılmış hâliyle)
  const { memory, ramAdjusted } = gameSettings;
  const ramMax = memory ? Math.max(RAM_MIN, Math.floor(memory.maxMb / 1024)) : RAM_MAX;
  const ram = Math.min(ramMax, Math.max(RAM_MIN, Math.round(settings.ramMb / 1024)));
  const onRamChange = (gb) => update({ ramMb: gb * 1024 });
  const fill = ramMax > RAM_MIN ? ((ram - RAM_MIN) / (ramMax - RAM_MIN)) * 100 : 100;
  const errorKey = validateUsername(username);
  // 2 GB aralıklı işaretler; üst sınır tek sayıysa en sona o da eklenir
  const ticks = Array.from({ length: Math.floor((ramMax - RAM_MIN) / 2) + 1 }, (_, i) => RAM_MIN + i * 2);
  if (ticks[ticks.length - 1] !== ramMax) ticks.push(ramMax);
  const gb = (mb) => Math.round((mb / 1024) * 10) / 10;

  const scrollRef = useRef(null);
  const { active, scrollTo } = useSectionSpy(scrollRef);
  const [flash, setFlash] = useState(null);

  // Başka bir sayfadan belirli bir bölüm istendiyse (ör. çökme kartı → Java) oraya git ve kartı kısaca parlat
  useEffect(() => {
    // Yalnızca az önce yapılmış istek: sayfa sonradan normal açılınca eski istek tekrar kaydırmasın
    if (!focus?.section || Date.now() - focus.nonce > 2000) return undefined;
    const frame = requestAnimationFrame(() => scrollTo(focus.section));
    setFlash(focus.section);
    const timer = setTimeout(() => setFlash(null), 1600);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, [focus, scrollTo]);

  const section = (id, children) => (
    <div
      data-section={id}
      className={`scroll-mt-6 rounded-2xl transition-shadow duration-500 ${
        flash === id ? 'shadow-[0_0_0_1px_rgb(56_189_248/0.6),0_0_32px_rgb(56_189_248/0.25)]' : ''
      }`}
    >
      {children}
    </div>
  );

  return (
    <section
      ref={scrollRef}
      className="animate-fade-in h-full overflow-y-auto bg-gradient-to-b from-slate-900/60 to-zinc-950 px-10 pt-10 pb-10"
    >
      <div className="mx-auto max-w-5xl">
        <header>
          <h2 className="text-2xl font-bold text-zinc-100">{t('settings.title')}</h2>
          <p className="mt-1 text-sm text-zinc-500">{t('settings.subtitle')}</p>
        </header>

        <div className="mt-8 grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,1fr)_13rem]">
          <div className="min-w-0 space-y-5">
            {/* Hesaplar: offline kullanıcı adı + Microsoft hesapları, 3D skin */}
            {section(
              'accounts',
              <AccountsCard accounts={accounts} username={username} onUsernameChange={onUsernameChange} usernameError={errorKey} />,
            )}

            {/* RAM */}
            {section(
              'ram',
              <div className="glass rounded-2xl p-6">
                <div className="flex items-start justify-between gap-4">
                  <SectionTitle icon={MemoryStick} title={t('settings.ram.title')} subtitle={t('settings.ram.subtitle')} />
                  <div className="text-right">
                    <span className="text-3xl font-black tabular-nums text-cyan-300">{ram}</span>
                    <span className="ml-1 text-sm font-semibold text-zinc-500">{t('settings.ram.unit')}</span>
                  </div>
                </div>

                <div className="mt-6">
                  <input
                    type="range"
                    min={RAM_MIN}
                    max={ramMax}
                    step={1}
                    value={ram}
                    onChange={(e) => onRamChange(Number(e.target.value))}
                    aria-label={t('settings.ram.ariaLabel')}
                    className="haku-range"
                    style={{ '--fill': `${fill}%` }}
                  />
                  <div className="mt-2 flex justify-between px-0.5 text-[10px] font-medium tabular-nums text-zinc-600">
                    {ticks.map((tick) => (
                      <button
                        key={tick}
                        type="button"
                        onClick={() => onRamChange(tick)}
                        className={`w-6 text-center transition-colors hover:text-cyan-300 ${tick === ram ? 'text-cyan-300' : ''}`}
                      >
                        {tick}
                      </button>
                    ))}
                  </div>
                </div>

                <p className="mt-4 rounded-lg bg-white/[0.03] px-3 py-2 text-xs text-zinc-400">{t(ramHintKey(ram))}</p>
                {memory && (
                  <p className="mt-2 px-1 text-[11px] text-zinc-500">
                    {t('settings.ram.system', { total: gb(memory.totalMb), max: ramMax })}
                  </p>
                )}
                {ramAdjusted && (
                  <p className="mt-3 flex items-start gap-2 rounded-lg border border-amber-400/20 bg-amber-400/[0.07] px-3 py-2 text-xs text-amber-200">
                    <CircleAlert className="mt-px size-3.5 shrink-0" />
                    {t('settings.ram.adjusted', { from: gb(ramAdjusted.fromMb), to: gb(ramAdjusted.toMb) })}
                  </p>
                )}
              </div>,
            )}

            {/* Java */}
            {section('java', <JavaCard gameSettings={gameSettings} />)}

            {/* Oyun: çözünürlük, JVM argümanları, izolasyon */}
            {section('game', <GameCard gameSettings={gameSettings} />)}

            {/* Sürüm listesi filtreleri */}
            {section(
              'versionList',
              <div className="glass rounded-2xl p-6">
                <SectionTitle icon={Layers} title={t('settings.versionList.title')} subtitle={t('settings.versionList.subtitle')} />
                <div className="mt-5 space-y-4">
                  <ToggleRow
                    label={t('settings.versionList.snapshots')}
                    hint={t('settings.versionList.snapshotsHint')}
                    checked={settings.showSnapshots}
                    onChange={(v) => update({ showSnapshots: v })}
                  />
                  <ToggleRow
                    label={t('settings.versionList.old')}
                    hint={t('settings.versionList.oldHint')}
                    checked={settings.showOldVersions}
                    onChange={(v) => update({ showOldVersions: v })}
                  />
                </div>
              </div>,
            )}

            {/* Launcher davranışı, konsol, düşük güç */}
            {section('launcher', <LauncherCard gameSettings={gameSettings} />)}

            {/* Dosyaları doğrula / onar */}
            {section('repair', <RepairCard version={version} game={game} />)}

            {/* Canlı arka plan */}
            {section('background', <BackgroundCard background={background} effects={backgroundEffects} />)}

            {/* Otomatik güncelleme */}
            {section('updates', <UpdatesCard updates={updates} gameBusy={game.busy} />)}
          </div>

          {/* Hızlı geçiş: yalnızca geniş pencerede, kartlarla birlikte kaymaz */}
          <aside className="hidden lg:block">
            <nav aria-label={t('settings.nav.aria')} className="sticky top-6">
              <p className="mb-3 px-3 text-[10px] font-semibold tracking-widest text-zinc-500 uppercase">{t('settings.nav.title')}</p>
              <ul className="space-y-0.5 border-l border-white/5">
                {SECTIONS.map(({ id, icon: Icon, title }) => {
                  const isActive = active === id;
                  return (
                    <li key={id} className="relative">
                      <span
                        aria-hidden="true"
                        className={`absolute top-1/2 -left-px h-5 w-0.5 -translate-y-1/2 rounded-full bg-sky-400 shadow-[0_0_10px_rgb(56_189_248)] transition-opacity duration-200 ${
                          isActive ? 'opacity-100' : 'opacity-0'
                        }`}
                      />
                      <button
                        type="button"
                        onClick={() => scrollTo(id)}
                        aria-current={isActive ? 'location' : undefined}
                        className={`flex w-full items-center gap-2.5 rounded-r-lg px-3 py-1.5 text-left text-xs transition-colors ${
                          isActive ? 'bg-sky-400/[0.07] font-semibold text-sky-400' : 'text-zinc-500 hover:bg-white/[0.03] hover:text-zinc-200'
                        }`}
                      >
                        <Icon className="size-3.5 shrink-0" strokeWidth={isActive ? 2.25 : 1.75} />
                        <span className="truncate">{t(title)}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </nav>
          </aside>
        </div>
      </div>
    </section>
  );
}

// Önizleme kutusu ana sayfadan ~5 kat küçük; aynı px bulanıklık orada çok daha
// güçlü görüneceği için önizlemede orantılı küçültülür.
const PREVIEW_BLUR_RATIO = 0.25;

function BackgroundCard({ background, effects }) {
  const { t } = useLanguage();
  const { src, custom, available, busy, error, choose, reset } = background;
  const previewBlur = effects.blur * PREVIEW_BLUR_RATIO;

  const onChoose = () =>
    choose({
      title: t('settings.background.dialog.title'),
      button: t('settings.background.dialog.button'),
      filter: t('settings.background.dialog.filter'),
    });

  return (
    <div className="glass rounded-2xl p-6">
      <SectionTitle icon={Film} title={t('settings.background.title')} subtitle={t('settings.background.subtitle')} />

      <div className="mt-5 flex items-center gap-5">
        {/* Önizleme: yalnızca ilk kare, oynatılmaz */}
        <div className="relative aspect-video w-48 shrink-0 overflow-hidden rounded-xl border border-white/10 bg-zinc-900">
          <video
            key={src}
            src={`${src}#t=0.1`}
            muted
            playsInline
            preload="metadata"
            style={previewBlur > 0 ? { filter: `blur(${previewBlur}px)` } : undefined}
            className="size-full scale-105 object-cover"
          />
          {/* Ana sayfadaki karartmanın canlı önizlemesi */}
          <div
            className="absolute inset-0 transition-colors duration-150"
            style={{ backgroundColor: `rgba(9, 12, 16, ${effects.dim / 100})` }}
          />
          <span className="absolute bottom-1.5 left-1.5 rounded bg-black/60 px-1.5 py-0.5 text-[10px] font-semibold text-zinc-200 backdrop-blur">
            {custom?.kind === 'gallery' ? t('settings.background.badgeGallery') : custom ? t('settings.background.badgeCustom') : t('settings.background.badgeDefault')}
          </span>
        </div>

        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-zinc-200" title={custom?.name}>
            {custom ? custom.name : DEFAULT_BG_FILENAME}
          </p>
          <p className="mt-0.5 text-xs text-zinc-500">
            {custom?.kind === 'gallery' ? t('settings.background.galleryDescription') : custom ? t('settings.background.customDescription') : t('settings.background.defaultDescription')}
          </p>

          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={onChoose}
              disabled={!available || busy}
              className="flex items-center gap-2 rounded-lg bg-cyan-400 px-4 py-2 text-xs font-bold text-zinc-950 transition-colors hover:bg-cyan-300 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busy ? <Loader2 className="size-3.5 animate-spin" /> : <FolderOpen className="size-3.5" />}
              {t('settings.background.choose')}
            </button>
            <button
              type="button"
              onClick={reset}
              disabled={!available || busy || !custom}
              className="flex items-center gap-2 rounded-lg border border-white/10 px-4 py-2 text-xs font-semibold text-zinc-300 transition-colors hover:border-cyan-400/40 hover:text-cyan-200 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:border-white/10 disabled:hover:text-zinc-300"
            >
              <RotateCcw className="size-3.5" />
              {t('settings.background.reset')}
            </button>
          </div>

          {error && (
            <p className="mt-3 flex items-center gap-1.5 text-xs text-red-300">
              <CircleAlert className="size-3.5" />
              {t(`settings.background.errors.${error}`)}
            </p>
          )}
          {!available && <p className="mt-3 text-xs text-zinc-500">{t('settings.background.desktopOnly')}</p>}
        </div>
      </div>

      <WallpaperGallery background={background} />

      <BackgroundEffects effects={effects} />
    </div>
  );
}

function BackgroundEffects({ effects }) {
  const { t } = useLanguage();
  const { blur, dim, setBlur, setDim, reset, isDefault } = effects;

  return (
    <div className="mt-6 border-t border-white/5 pt-5">
      <div className="flex items-center justify-between gap-4">
        <h4 className="flex items-center gap-2 text-xs font-semibold tracking-widest text-zinc-400 uppercase">
          <SlidersHorizontal className="size-3.5 text-sky-400" />
          {t('settings.background.effects.title')}
        </h4>
        <button
          type="button"
          onClick={reset}
          disabled={isDefault}
          className="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-zinc-400 transition-colors hover:bg-sky-400/10 hover:text-sky-300 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-zinc-400"
        >
          <RotateCcw className="size-3.5" />
          {t('settings.background.effects.reset')}
        </button>
      </div>

      <div className="mt-4 space-y-5">
        <EffectSlider
          id="bg-blur"
          label={t('settings.background.effects.blur')}
          valueText={t('settings.background.effects.blurValue', { value: blur })}
          range={BG_BLUR}
          value={blur}
          onChange={setBlur}
        />
        <EffectSlider
          id="bg-dim"
          label={t('settings.background.effects.dim')}
          valueText={t('settings.background.effects.dimValue', { value: dim })}
          range={BG_DIM}
          value={dim}
          onChange={setDim}
        />
      </div>
    </div>
  );
}

function EffectSlider({ id, label, valueText, range, value, onChange, disabled = false, onRelease }) {
  const fill = ((value - range.min) / (range.max - range.min)) * 100;

  return (
    <div className={disabled ? 'opacity-50' : undefined}>
      <div className="mb-2.5 flex items-baseline justify-between">
        <label htmlFor={id} className="text-sm font-medium text-zinc-200">
          {label}
        </label>
        <output htmlFor={id} className="rounded-md bg-sky-400/10 px-2 py-0.5 text-xs font-bold tabular-nums text-sky-300">
          {valueText}
        </output>
      </div>
      <input
        id={id}
        type="range"
        min={range.min}
        max={range.max}
        step={range.step}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value))}
        // Bırakınca (fare ya da klavye okları) tek bir önizleme tetiklenir, sürüklerken değil
        onPointerUp={onRelease}
        onKeyUp={onRelease && ((e) => e.key.startsWith('Arrow') || e.key === 'Home' || e.key === 'End' ? onRelease() : undefined)}
        aria-valuetext={valueText}
        className="haku-range haku-range-sky disabled:cursor-not-allowed"
        style={{ '--fill': `${fill}%` }}
      />
    </div>
  );
}

const gameApi = () => window.haku?.game;

function JavaCard({ gameSettings }) {
  const { t } = useLanguage();
  const { settings, update, replace } = gameSettings;
  const [installs, setInstalls] = useState(null);
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState(null);
  const available = Boolean(gameApi());

  const scan = useCallback(async () => {
    if (!gameApi()) return;
    setScanning(true);
    const res = await gameApi().findJava();
    setInstalls(res?.installations ?? []);
    setScanning(false);
  }, []);

  useEffect(() => {
    scan();
  }, [scan]);

  const choose = async () => {
    setError(null);
    const res = await gameApi().chooseJava({
      title: t('settings.java.dialog.title'),
      button: t('settings.java.dialog.button'),
    });
    if (res?.error) setError(res.error);
    else if (res?.settings) {
      replace(res.settings);
      scan();
    }
  };

  const auto = !settings.javaPath;

  return (
    <div className="glass rounded-2xl p-6">
      <SectionTitle icon={Coffee} title={t('settings.java.title')} subtitle={t('settings.java.subtitle')} />

      <div className="mt-5 rounded-xl border border-white/10 bg-zinc-950/60 px-4 py-3">
        <p className="text-[10px] font-semibold tracking-widest text-zinc-500 uppercase">{t('settings.java.current')}</p>
        <p className="mt-1 truncate font-mono text-xs text-zinc-200" title={settings.javaPath || undefined}>
          {auto ? t('settings.java.auto') : settings.javaPath}
        </p>
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" onClick={choose} disabled={!available} className={PRIMARY_BUTTON}>
          <FolderOpen className="size-3.5" />
          {t('settings.java.browse')}
        </button>
        <button type="button" onClick={() => update({ javaPath: '' })} disabled={auto} className={SECONDARY_BUTTON}>
          <Wand2 className="size-3.5" />
          {t('settings.java.useAuto')}
        </button>
      </div>

      {error && (
        <p className="mt-3 flex items-center gap-1.5 text-xs text-red-300">
          <CircleAlert className="size-3.5" />
          {t(`settings.java.errors.${error}`)}
        </p>
      )}

      <div className="mt-5">
        <ToggleRow
          label={t('settings.java.autoDownload')}
          hint={t('settings.java.autoDownloadHint')}
          checked={settings.autoJava !== false}
          onChange={(v) => update({ autoJava: v })}
        />
      </div>

      <ManagedJava available={available} onChanged={scan} />

      <div className="mt-6 border-t border-white/5 pt-5">
        <div className="flex items-center justify-between gap-4">
          <h4 className="text-xs font-semibold tracking-widest text-zinc-400 uppercase">{t('settings.java.detected')}</h4>
          <button
            type="button"
            onClick={scan}
            disabled={scanning || !available}
            aria-label={t('settings.java.rescan')}
            title={t('settings.java.rescan')}
            className="rounded-lg p-1.5 text-zinc-400 transition-colors hover:bg-white/5 hover:text-cyan-300 disabled:opacity-40"
          >
            <RefreshCw className={`size-3.5 ${scanning ? 'animate-spin' : ''}`} />
          </button>
        </div>

        {installs?.length === 0 && <p className="mt-3 text-xs text-zinc-500">{t('settings.java.noneFound')}</p>}
        {installs?.length > 0 && (
          <ul className="mt-3 space-y-1.5">
            {installs.map((j) => {
              const selected = settings.javaPath.toLowerCase() === j.path.toLowerCase();
              return (
                <li key={j.path}>
                  <button
                    type="button"
                    onClick={() => update({ javaPath: j.path })}
                    className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left transition-colors ${
                      selected ? 'bg-cyan-400/10 ring-1 ring-cyan-400/30' : 'bg-white/[0.03] hover:bg-white/[0.06]'
                    }`}
                  >
                    <span className="shrink-0 rounded bg-cyan-400/10 px-1.5 py-0.5 text-[10px] font-bold text-cyan-300">
                      Java {j.major}
                    </span>
                    <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-zinc-400" title={j.path}>
                      {j.path}
                    </span>
                    {j.managed && (
                      <span className="shrink-0 rounded bg-sky-400/10 px-1.5 py-0.5 text-[10px] font-bold text-sky-300">{t('settings.java.managedBadge')}</span>
                    )}
                    {!j.is64Bit && <span className="text-[10px] text-amber-300">32-bit</span>}
                    {selected && <CircleCheck className="size-4 shrink-0 text-cyan-300" />}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}

const MANAGED_MAJORS = [8, 17, 21, 25];

/** Haku'nun indirdiği taşınabilir Java'lar: kur / kaldır */
function ManagedJava({ available, onChanged }) {
  const { t } = useLanguage();
  const javaInstall = useJavaInstall();
  const [runtimes, setRuntimes] = useState([]);
  const [removeError, setRemoveError] = useState(false);

  const load = useCallback(async () => {
    const res = await gameApi()?.listRuntimes?.();
    setRuntimes(res?.runtimes ?? []);
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const install = async (major) => {
    setRemoveError(false);
    const res = await javaInstall.install(major);
    if (res?.ok) {
      await load();
      onChanged();
    }
  };
  const remove = async (major) => {
    setRemoveError(false);
    const res = await gameApi()?.removeJava(major);
    if (res?.error) setRemoveError(true);
    await load();
    onChanged();
  };

  return (
    <div className="mt-6 border-t border-white/5 pt-5">
      <h4 className="text-xs font-semibold tracking-widest text-zinc-400 uppercase">{t('settings.java.managed')}</h4>
      <p className="mt-1 text-[11px] leading-relaxed text-zinc-500">{t('settings.java.managedHint')}</p>
      <ul className="mt-3 grid grid-cols-2 gap-2">
        {MANAGED_MAJORS.map((major) => {
          const installed = runtimes.find((r) => r.major === major);
          const busy = javaInstall.installing === major;
          return (
            <li key={major} className="flex items-center gap-2 rounded-lg bg-white/[0.03] px-3 py-2">
              <span className="min-w-0 flex-1">
                <span className="block text-xs font-bold text-zinc-200">{t('settings.java.installVersion', { major })}</span>
                <span className="block truncate text-[10px] text-zinc-500" title={installed?.version}>
                  {installed ? `${t('settings.java.installed')} · ${installed.version}` : busy && javaInstall.percent != null ? `${javaInstall.percent}%` : ''}
                </span>
              </span>
              {installed ? (
                <button
                  type="button"
                  onClick={() => remove(major)}
                  aria-label={t('settings.java.removeVersion', { major })}
                  title={t('settings.java.removeVersion', { major })}
                  className="rounded-md p-1.5 text-zinc-500 transition-colors hover:bg-red-500/10 hover:text-red-300"
                >
                  <Trash2 className="size-3.5" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => install(major)}
                  disabled={!available || javaInstall.installing != null}
                  aria-label={t('settings.java.installVersionAria', { major })}
                  title={t('settings.java.installVersionAria', { major })}
                  className="rounded-md p-1.5 text-cyan-300 transition-colors hover:bg-cyan-400/10 disabled:opacity-40"
                >
                  {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Download className="size-3.5" />}
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {javaInstall.error && <p className="mt-2 text-[11px] text-red-300">{t('settings.java.installFailed')}</p>}
      {removeError && <p className="mt-2 text-[11px] text-red-300">{t('settings.java.removeFailed')}</p>}
    </div>
  );
}

const JVM_PRESET_ICONS = { none: SlidersHorizontal, lowLatency: Gauge, largeModpack: Package, light: Feather };

/** Tek tıkla JVM performans profili; bayraklar başlatmada Java sürümüne ve RAM'e göre üretilir */
/** Oyun İşlem Önceliği Artırıcı: yalnızca Windows'ta gösterilir */
function PriorityBoostToggle({ settings, update }) {
  const { t } = useLanguage();
  const [supported, setSupported] = useState(false);
  useEffect(() => {
    window.haku?.game.prioritySupported?.().then((res) => setSupported(Boolean(res?.supported)));
  }, []);
  if (!supported) return null;
  return (
    <ToggleRow
      label={t('settings.game.priorityBoost')}
      hint={t('settings.game.priorityBoostHint')}
      checked={settings.priorityBoost === true}
      onChange={(v) => update({ priorityBoost: v })}
    />
  );
}

function JvmPresetPicker({ settings, update }) {
  const { t } = useLanguage();
  const [info, setInfo] = useState(null);
  const selected = settings.jvmPreset ?? 'none';

  // RAM, Java ya da argümanlar değişince önizleme yenilenir (kayıttan kısa süre sonra)
  useEffect(() => {
    if (!gameApi()?.jvmPresets) return undefined;
    let alive = true;
    const timer = setTimeout(async () => {
      const res = await gameApi().jvmPresets();
      if (alive && !res?.error) setInfo(res);
    }, 300);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [settings.ramMb, settings.javaPath, settings.jvmArgs, selected]);

  const current = info?.presets.find((p) => p.id === selected);
  const options = ['none', 'lowLatency', 'largeModpack', 'light'];

  return (
    <div>
      <p className="mb-1.5 text-xs font-medium text-zinc-400">{t('settings.game.jvmPreset.title')}</p>
      <div role="radiogroup" aria-label={t('settings.game.jvmPreset.title')} className="grid grid-cols-2 gap-2 xl:grid-cols-4">
        {options.map((id) => {
          const Icon = JVM_PRESET_ICONS[id];
          const active = selected === id;
          const recommended = info?.recommended === id;
          return (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => update({ jvmPreset: id })}
              className={`relative flex flex-col items-start gap-1 rounded-xl border px-3 py-2.5 text-left transition-colors ${
                active ? 'border-cyan-400/50 bg-cyan-400/10' : 'border-white/10 bg-white/[0.03] hover:border-cyan-400/30'
              }`}
            >
              <span className="flex w-full items-center gap-1.5">
                <Icon className={`size-3.5 shrink-0 ${active ? 'text-cyan-300' : 'text-zinc-400'}`} />
                <span className={`truncate text-xs font-bold ${active ? 'text-cyan-100' : 'text-zinc-200'}`}>{t(`settings.game.jvmPreset.${id}.name`)}</span>
              </span>
              <span className="text-[10px] leading-snug text-zinc-500">{t(`settings.game.jvmPreset.${id}.hint`)}</span>
              {recommended && (
                <span className="mt-0.5 rounded bg-emerald-400/10 px-1.5 py-0.5 text-[9px] font-bold tracking-wider text-emerald-300 uppercase">
                  {t('settings.game.jvmPreset.recommended')}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {info && selected !== 'none' && current && (
        <div className="mt-2 rounded-lg border border-white/5 bg-zinc-950/60 px-3 py-2">
          <p className="text-[10px] text-zinc-500">
            {t(info.javaAuto ? 'settings.game.jvmPreset.previewAuto' : 'settings.game.jvmPreset.preview', {
              java: info.javaMajor,
              ram: Math.round(info.ramMb / 1024),
              gc: current.gc,
            })}
          </p>
          <p className="mt-1 font-mono text-[10px] leading-relaxed break-all text-zinc-400">{current.args.join(' ')}</p>
          {current.notes.map((n) => (
            <p key={n} className="mt-1 text-[10px] text-amber-200/80">
              {t(`settings.game.jvmPreset.notes.${n}`)}
            </p>
          ))}
        </div>
      )}
      {info?.customGc && selected !== 'none' && (
        <p className="mt-1.5 text-[10px] text-amber-200/80">{t('settings.game.jvmPreset.customGc')}</p>
      )}
    </div>
  );
}

/** Odaktan çıkınca sınırlara oturtulan sayı kutusu */
function NumberField({ id, label, value, min, max, onCommit }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);

  const commit = () => {
    const n = Math.round(Number(text));
    const next = Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : value;
    setText(String(next));
    if (next !== value) onCommit(next);
  };

  return (
    <label htmlFor={id} className="block flex-1">
      <span className="mb-1.5 block text-xs font-medium text-zinc-400">{label}</span>
      <input
        id={id}
        inputMode="numeric"
        value={text}
        onChange={(e) => setText(e.target.value.replace(/\D/g, '').slice(0, 4))}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        className={`${INPUT_CLASS} tabular-nums`}
      />
    </label>
  );
}

function GameCard({ gameSettings }) {
  const { t } = useLanguage();
  const { settings, update, gameDir } = gameSettings;
  const { resolution } = settings;

  return (
    <div className="glass rounded-2xl p-6">
      <SectionTitle icon={Gamepad2} title={t('settings.game.title')} subtitle={t('settings.game.subtitle')} />

      <div className="mt-5 space-y-5">
        <div>
          <div className="flex items-end gap-3">
            <NumberField
              id="res-width"
              label={t('settings.game.width')}
              value={resolution.width}
              min={320}
              max={7680}
              onCommit={(width) => update({ resolution: { width } })}
            />
            <span className="pb-3 text-zinc-600">×</span>
            <NumberField
              id="res-height"
              label={t('settings.game.height')}
              value={resolution.height}
              min={240}
              max={4320}
              onCommit={(height) => update({ resolution: { height } })}
            />
          </div>
          <div className="mt-4">
            <ToggleRow
              label={t('settings.game.fullscreen')}
              checked={resolution.fullscreen}
              onChange={(fullscreen) => update({ resolution: { fullscreen } })}
            />
          </div>
        </div>

        <JvmPresetPicker settings={settings} update={update} />

        <PriorityBoostToggle settings={settings} update={update} />

        <label htmlFor="jvm-args" className="block">
          <span className="mb-1.5 block text-xs font-medium text-zinc-400">{t('settings.game.jvmArgs')}</span>
          <input
            id="jvm-args"
            value={settings.jvmArgs}
            onChange={(e) => update({ jvmArgs: e.target.value })}
            spellCheck={false}
            autoComplete="off"
            placeholder="-Dfile.encoding=UTF-8"
            className={`${INPUT_CLASS} font-mono text-xs`}
          />
          <span className="mt-1.5 block text-xs text-zinc-500">{t('settings.game.jvmArgsHint')}</span>
        </label>

        <ToggleRow
          label={t('settings.game.isolate')}
          hint={t('settings.game.isolateHint')}
          checked={settings.isolateVersions}
          onChange={(v) => update({ isolateVersions: v })}
        />

        <div className="flex items-center justify-between gap-4 border-t border-white/5 pt-5">
          <div className="min-w-0">
            <p className="text-sm font-medium text-zinc-200">{t('settings.game.folder')}</p>
            <p className="truncate font-mono text-[11px] text-zinc-500" title={gameDir}>
              {gameDir || '—'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => gameApi()?.openGameFolder()}
            disabled={!gameApi()}
            className={SECONDARY_BUTTON}
          >
            <FolderOpen className="size-3.5" />
            {t('settings.game.openFolder')}
          </button>
        </div>
      </div>
    </div>
  );
}

const BEHAVIORS = ['keep', 'minimize', 'hide', 'close'];

function LauncherCard({ gameSettings }) {
  const { t } = useLanguage();
  const { settings, update } = gameSettings;

  return (
    <div className="glass rounded-2xl p-6">
      <SectionTitle icon={MonitorCog} title={t('settings.launcher.title')} subtitle={t('settings.launcher.subtitle')} />

      <div className="mt-5">
        <p className="mb-2 text-xs font-medium text-zinc-400">{t('settings.launcher.onGameStart')}</p>
        <div role="radiogroup" aria-label={t('settings.launcher.onGameStart')} className="grid grid-cols-4 gap-1.5 rounded-xl border border-white/10 bg-zinc-950/60 p-1">
          {BEHAVIORS.map((b) => {
            const active = settings.launcherBehavior === b;
            return (
              <button
                key={b}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => update({ launcherBehavior: b })}
                className={`rounded-lg px-2 py-2 text-xs font-semibold transition-colors ${
                  active ? 'bg-cyan-400 text-zinc-950' : 'text-zinc-400 hover:bg-white/5 hover:text-zinc-100'
                }`}
              >
                {t(`settings.launcher.behaviors.${b}`)}
              </button>
            );
          })}
        </div>
        <p className="mt-2 text-xs text-zinc-500">{t(`settings.launcher.behaviorHints.${settings.launcherBehavior}`)}</p>
      </div>

      <div className="mt-5 space-y-4 border-t border-white/5 pt-5">
        <ToggleRow
          label={t('settings.launcher.console')}
          hint={t('settings.launcher.consoleHint')}
          checked={settings.showConsole}
          onChange={(v) => update({ showConsole: v })}
        />
        <ToggleRow
          label={t('settings.launcher.lowPower')}
          hint={t('settings.launcher.lowPowerHint')}
          checked={settings.lowPowerMode}
          onChange={(v) => update({ lowPowerMode: v })}
        />
      </div>

      <SoundSettings settings={settings} update={update} />
    </div>
  );
}

const SOUND_VOLUME = { min: 0, max: 100, step: 1 };

/** Arayüz sesleri: aç/kapa, seviye (bırakınca önizleme) ve deneme butonu */
function SoundSettings({ settings, update }) {
  const { t } = useLanguage();
  const on = settings.uiSounds;
  const volume = settings.uiSoundVolume;

  return (
    <div className="mt-5 space-y-4 border-t border-white/5 pt-5">
      <h4 className="flex items-center gap-2 text-xs font-semibold tracking-widest text-zinc-400 uppercase">
        <Volume2 className="size-3.5 text-sky-400" />
        {t('settings.launcher.sounds.title')}
      </h4>
      <ToggleRow
        label={t('settings.launcher.sounds.toggle')}
        hint={t('settings.launcher.sounds.toggleHint')}
        checked={on}
        onChange={(v) => {
          // Motoru hemen güncelle: kapatırken anahtar sesi çıkmasın, açarken çalsın
          configureSfx({ enabled: v, volume });
          update({ uiSounds: v });
        }}
      />
      <div className="flex items-end gap-3">
        <div className="min-w-0 flex-1">
          <EffectSlider
            id="ui-sound-volume"
            label={t('settings.launcher.sounds.volume')}
            valueText={t('settings.launcher.sounds.volumeValue', { value: volume })}
            range={SOUND_VOLUME}
            value={volume}
            disabled={!on}
            onChange={(v) => {
              configureSfx({ volume: v });
              update({ uiSoundVolume: v });
            }}
            onRelease={playNav}
          />
        </div>
        <button type="button" onClick={playLaunch} disabled={!on || volume <= 0} className={`${SECONDARY_BUTTON} shrink-0`}>
          <Play className="size-3.5" />
          {t('settings.launcher.sounds.test')}
        </button>
      </div>
    </div>
  );
}

function RepairCard({ version, game }) {
  const { t } = useLanguage();
  const { busy, action, phase, progress, repair, repairResult } = game;
  const repairing = busy && action === 'repair';

  let message = null;
  if (repairResult && !repairing) {
    if (repairResult.ok) {
      message = {
        ok: true,
        text: repairResult.fixed
          ? t('settings.repair.fixed', { checked: repairResult.checked, fixed: repairResult.fixed })
          : t('settings.repair.allGood', { checked: repairResult.checked }),
      };
    } else {
      const key = `game.errors.${repairResult.error}`;
      message = {
        ok: false,
        text:
          repairResult.error === 'repairIncomplete'
            ? t('settings.repair.incomplete', { remaining: repairResult.remaining })
            : t(hasTranslation(key) ? key : 'game.errors.unknown'),
      };
    }
  }

  return (
    <div className="glass rounded-2xl p-6">
      <div className="flex items-start justify-between gap-4">
        <SectionTitle
          icon={ShieldCheck}
          title={t('settings.repair.title')}
          subtitle={t('settings.repair.subtitle', { version: version || '—' })}
        />
        <button
          type="button"
          onClick={() => repair(version)}
          disabled={!version || busy}
          className={`${SECONDARY_BUTTON} shrink-0`}
        >
          {repairing ? <Loader2 className="size-3.5 animate-spin" /> : <ShieldCheck className="size-3.5" />}
          {t('settings.repair.button')}
        </button>
      </div>

      {repairing && phase !== 'idle' && (
        <div className="mt-5">
          <ProgressBar
            value={progress?.percent ?? null}
            label={t(`home.stages.${progress?.stage ?? 'versionJson'}`)}
            detail={progress?.total > 0 && progress.stage !== 'jar' ? t('home.fileCount', { done: progress.current, total: progress.total }) : null}
          />
        </div>
      )}

      {message && (
        <p className={`mt-4 flex items-center gap-1.5 text-xs ${message.ok ? 'text-emerald-300/90' : 'text-red-300'}`}>
          {message.ok ? <CircleCheck className="size-3.5" /> : <CircleAlert className="size-3.5" />}
          {message.text}
        </p>
      )}
    </div>
  );
}
