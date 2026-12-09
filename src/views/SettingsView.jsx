import {
  CircleAlert,
  CircleCheck,
  Film,
  FolderOpen,
  Languages,
  Loader2,
  MemoryStick,
  RotateCcw,
  SlidersHorizontal,
  User,
} from 'lucide-react';
import { LANGUAGES, useLanguage } from '../i18n/LanguageContext.jsx';
import { BG_BLUR, BG_DIM } from '../hooks/useBackgroundEffects.js';

export const RAM_MIN = 2;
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

export default function SettingsView({
  ram,
  onRamChange,
  username,
  onUsernameChange,
  background,
  backgroundEffects,
}) {
  const { t } = useLanguage();
  const fill = ((ram - RAM_MIN) / (RAM_MAX - RAM_MIN)) * 100;
  const errorKey = validateUsername(username);
  const ticks = Array.from({ length: (RAM_MAX - RAM_MIN) / 2 + 1 }, (_, i) => RAM_MIN + i * 2);

  return (
    <section className="animate-fade-in h-full overflow-y-auto bg-gradient-to-b from-slate-900/60 to-zinc-950 px-10 pt-10 pb-10">
      <header>
        <h2 className="text-2xl font-bold text-zinc-100">{t('settings.title')}</h2>
        <p className="mt-1 text-sm text-zinc-500">{t('settings.subtitle')}</p>
      </header>

      <div className="mt-8 max-w-2xl space-y-5">
        {/* Dil */}
        <LanguageCard />

        {/* Kullanıcı adı */}
        <div className="glass rounded-2xl p-6">
          <SectionTitle icon={User} title={t('settings.username.title')} subtitle={t('settings.username.subtitle')} />

          <div className="mt-5">
            <div
              className={`flex items-center rounded-xl border bg-zinc-950/60 transition-colors focus-within:ring-2 ${
                errorKey
                  ? 'border-red-400/40 focus-within:ring-red-400/20'
                  : 'border-white/10 focus-within:border-cyan-400/50 focus-within:ring-cyan-400/15'
              }`}
            >
              <input
                id="username"
                value={username}
                onChange={(e) => onUsernameChange(e.target.value.replace(/\s/g, ''))}
                maxLength={16}
                spellCheck={false}
                autoComplete="off"
                placeholder={t('settings.username.placeholder')}
                aria-label={t('settings.username.title')}
                aria-invalid={Boolean(errorKey)}
                aria-describedby="username-help"
                className="w-full bg-transparent px-4 py-3 text-sm font-medium text-zinc-100 placeholder:text-zinc-600 focus:outline-none"
              />
              <span className="pr-4 text-xs tabular-nums text-zinc-600">{username.length}/16</span>
            </div>
            <p
              id="username-help"
              className={`mt-2 flex items-center gap-1.5 text-xs ${errorKey ? 'text-red-300' : 'text-emerald-300/80'}`}
            >
              {errorKey ? <CircleAlert className="size-3.5" /> : <CircleCheck className="size-3.5" />}
              {t(errorKey ?? 'settings.username.valid')}
            </p>
          </div>
        </div>

        {/* RAM */}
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
              max={RAM_MAX}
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
        </div>

        {/* Canlı arka plan */}
        <BackgroundCard background={background} effects={backgroundEffects} />
      </div>
    </section>
  );
}

function LanguageCard() {
  const { t, language, setLanguage } = useLanguage();
  const activeIndex = Math.max(0, LANGUAGES.findIndex((l) => l.code === language));

  return (
    <div className="glass flex items-center justify-between gap-4 rounded-2xl p-6">
      <SectionTitle icon={Languages} title={t('settings.language.title')} subtitle={t('settings.language.subtitle')} />

      {/* TR | EN kayan anahtar */}
      <div
        role="radiogroup"
        aria-label={t('settings.language.title')}
        className="relative grid shrink-0 grid-cols-2 rounded-xl border border-white/10 bg-zinc-950/60 p-1"
      >
        <span
          aria-hidden="true"
          className="absolute inset-y-1 left-1 w-[calc(50%-0.25rem)] rounded-lg bg-cyan-400 shadow-[0_0_18px_rgb(34_211_238/0.45)] transition-transform duration-300 ease-out"
          style={{ transform: `translateX(${activeIndex * 100}%)` }}
        />
        {LANGUAGES.map((lang) => {
          const active = lang.code === language;
          return (
            <button
              key={lang.code}
              type="button"
              role="radio"
              aria-checked={active}
              title={lang.name}
              onClick={() => setLanguage(lang.code)}
              className={`relative z-10 w-16 rounded-lg py-2 text-xs font-bold tracking-widest transition-colors ${
                active ? 'text-zinc-950' : 'text-zinc-400 hover:text-zinc-100'
              }`}
            >
              {lang.label}
            </button>
          );
        })}
      </div>
    </div>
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
            {custom ? t('settings.background.badgeCustom') : t('settings.background.badgeDefault')}
          </span>
        </div>

        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-zinc-200" title={custom?.name}>
            {custom ? custom.name : DEFAULT_BG_FILENAME}
          </p>
          <p className="mt-0.5 text-xs text-zinc-500">
            {custom ? t('settings.background.customDescription') : t('settings.background.defaultDescription')}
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

function EffectSlider({ id, label, valueText, range, value, onChange }) {
  const fill = ((value - range.min) / (range.max - range.min)) * 100;

  return (
    <div>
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
        onChange={(e) => onChange(Number(e.target.value))}
        aria-valuetext={valueText}
        className="haku-range haku-range-sky"
        style={{ '--fill': `${fill}%` }}
      />
    </div>
  );
}

function SectionTitle({ icon: Icon, title, subtitle }) {
  return (
    <div className="flex items-center gap-3">
      <span className="flex size-10 items-center justify-center rounded-xl bg-cyan-400/10 text-cyan-300">
        <Icon className="size-5" />
      </span>
      <div>
        <h3 className="text-sm font-semibold text-zinc-100">{title}</h3>
        <p className="text-xs text-zinc-500">{subtitle}</p>
      </div>
    </div>
  );
}
