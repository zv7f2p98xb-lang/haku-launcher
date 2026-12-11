import { useMemo, useState } from 'react';
import { CalendarDays, Clock, Flame, Star, Trophy } from 'lucide-react';
import { useLanguage } from '../i18n/LanguageContext.jsx';
import { formatPlaytime } from '../hooks/usePlaytime.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
const MIN_ACTIVE_MS = 60 * 1000; // bir dakikadan az oynanan gün seriye sayılmaz
// Buz mavisi tonları: 0, <30dk, <1s, <2s, <4s, 4s+
const LEVELS = [
  'bg-white/[0.04]',
  'bg-cyan-900/70',
  'bg-cyan-700/80',
  'bg-cyan-500/85',
  'bg-cyan-300/90',
  'bg-sky-100',
];
const levelFor = (ms) => (ms < MIN_ACTIVE_MS ? 0 : ms < HOUR / 2 ? 1 : ms < HOUR ? 2 : ms < 2 * HOUR ? 3 : ms < 4 * HOUR ? 4 : 5);

const daysText = (t, count) => t(count === 1 ? 'stats.dayOne' : 'stats.daysCount', { count });
const pad = (n) => String(n).padStart(2, '0');
const keyOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

/** Seçilen aralığın günleri (pazar başlangıçlı haftalar) ve istatistikleri */
function buildCalendar(days, range) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const end = range === 'last' ? today : new Date(Number(range), 11, 31);
  const start = range === 'last' ? addDays(today, -364) : new Date(Number(range), 0, 1);
  const gridStart = addDays(start, -start.getDay());

  const weeks = [];
  const months = [];
  let lastMonth = -1;
  for (let d = gridStart, w = 0; d <= end; w++) {
    const week = [];
    for (let i = 0; i < 7; i++, d = addDays(d, 1)) {
      const inRange = d >= start && d <= end;
      const key = keyOf(d);
      week.push(inRange ? { key, date: d, ms: days[key]?.ms ?? 0, future: d > today } : null);
      if (inRange && d.getDate() === 1 && d.getMonth() !== lastMonth) {
        lastMonth = d.getMonth();
        months.push({ week: w, date: d });
      }
    }
    weeks.push(week);
  }
  if (!months.length || months[0].week > 1) months.unshift({ week: 0, date: start });

  // İstatistikler
  let total = 0;
  let active = 0;
  let best = null;
  let longest = { length: 0, from: null, to: null };
  let run = { length: 0, from: null };
  const byTarget = {};
  for (let d = start; d <= end && d <= today; d = addDays(d, 1)) {
    const day = days[keyOf(d)];
    const ms = day?.ms ?? 0;
    total += ms;
    for (const [id, v] of Object.entries(day?.p ?? {})) byTarget[id] = (byTarget[id] ?? 0) + v;
    if (ms >= MIN_ACTIVE_MS) {
      active += 1;
      if (!best || ms > best.ms) best = { ms, date: d };
      run = { length: run.length + 1, from: run.length ? run.from : d };
      if (run.length > longest.length) longest = { length: run.length, from: run.from, to: d };
    } else {
      run = { length: 0, from: null };
    }
  }
  // Güncel seri: bugün henüz oynanmadıysa dünden geriye sayılır
  let current = 0;
  for (let d = (days[keyOf(today)]?.ms ?? 0) >= MIN_ACTIVE_MS ? today : addDays(today, -1); (days[keyOf(d)]?.ms ?? 0) >= MIN_ACTIVE_MS; d = addDays(d, -1)) {
    current += 1;
  }
  const favorite = Object.entries(byTarget).sort((a, b) => b[1] - a[1])[0] ?? null;
  const playedToday = (days[keyOf(today)]?.ms ?? 0) >= MIN_ACTIVE_MS;
  return { weeks, months, total, active, best, longest, current, playedToday, favorite: favorite && { id: favorite[0], ms: favorite[1] } };
}

/**
 * Oynama süresi ısı haritası: GitHub katkı grafiği benzeri buz mavisi yıllık takvim,
 * en uzun seri, güncel seri ve favori profil.
 */
export default function PlaytimeHeatmap({ playtime, profiles }) {
  const { t } = useLanguage();
  const days = playtime?.days ?? {};
  const years = useMemo(() => {
    const set = new Set(Object.keys(days).map((k) => k.slice(0, 4)));
    set.add(String(new Date().getFullYear()));
    return [...set].sort().reverse();
  }, [days]);
  const [range, setRange] = useState('last');
  const [hover, setHover] = useState(null);
  const cal = useMemo(() => buildCalendar(days, range), [days, range]);

  const locale = t('meta.dateLocale');
  const fmt = useMemo(
    () => ({
      month: new Intl.DateTimeFormat(locale, { month: 'short' }),
      day: new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }),
      short: new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' }),
      weekday: new Intl.DateTimeFormat(locale, { weekday: 'short' }),
    }),
    [locale],
  );
  const targetName = (id) => {
    if (!id) return null;
    if (id.startsWith('v:')) return t('stats.version', { version: id.slice(2) });
    return profiles?.find((p) => p.id === id.slice(2))?.name ?? t('stats.deletedProfile');
  };
  const time = (ms) => formatPlaytime(t, ms) ?? t('stats.none');
  const hasData = Object.keys(days).length > 0;

  const hoverText = hover
    ? (() => {
        const day = days[hover.key];
        const top = Object.entries(day?.p ?? {}).sort((a, b) => b[1] - a[1])[0];
        const base = day?.ms >= MIN_ACTIVE_MS ? t('stats.dayPlayed', { time: time(day.ms), date: fmt.day.format(hover.date) }) : t('stats.dayNone', { date: fmt.day.format(hover.date) });
        return top && day.ms >= MIN_ACTIVE_MS ? `${base} · ${t('stats.mostly', { name: targetName(top[0]) })}` : base;
      })()
    : null;

  return (
    <div className="space-y-5">
      <div className="glass rounded-2xl p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
              <CalendarDays className="size-4 text-cyan-300" />
              {t('stats.title')}
            </h3>
            <p className="mt-0.5 text-xs text-zinc-500">
              {t(range === 'last' ? 'stats.summaryLast' : 'stats.summaryYear', { time: time(cal.total), days: cal.active, year: range })}
            </p>
          </div>
          <div role="radiogroup" aria-label={t('stats.range')} className="flex gap-1 rounded-lg bg-white/[0.03] p-1">
            {['last', ...years].map((r) => (
              <button
                key={r}
                type="button"
                role="radio"
                aria-checked={range === r}
                onClick={() => setRange(r)}
                className={`rounded-md px-3 py-1 text-[11px] font-semibold transition-colors ${range === r ? 'bg-cyan-400/15 text-cyan-200' : 'text-zinc-500 hover:text-zinc-300'}`}
              >
                {r === 'last' ? t('stats.lastYear') : r}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-5 overflow-x-auto pb-1">
          <div className="inline-flex flex-col gap-1.5">
            {/* Ay adları */}
            <div className="relative ml-8 h-3.5">
              {cal.months.map((m) => (
                <span key={`${m.week}-${m.date.getMonth()}`} className="absolute text-[10px] text-zinc-500" style={{ left: m.week * 17 }}>
                  {fmt.month.format(m.date)}
                </span>
              ))}
            </div>
            <div className="flex gap-[3px]">
              {/* Gün adları (pzt, çar, cum) */}
              <div className="mr-1 flex w-7 flex-col gap-[3px] text-[9px] text-zinc-600">
                {[0, 1, 2, 3, 4, 5, 6].map((i) => (
                  <span key={i} className="flex h-3.5 items-center">
                    {i % 2 === 1 ? fmt.weekday.format(new Date(2023, 0, 1 + i)) : ''}
                  </span>
                ))}
              </div>
              {cal.weeks.map((week, w) => (
                <div key={w} className="flex flex-col gap-[3px]">
                  {week.map((cell, i) =>
                    cell ? (
                      <span
                        key={cell.key}
                        role="img"
                        aria-label={cell.ms >= MIN_ACTIVE_MS ? t('stats.dayPlayed', { time: time(cell.ms), date: fmt.day.format(cell.date) }) : t('stats.dayNone', { date: fmt.day.format(cell.date) })}
                        onMouseEnter={() => setHover(cell)}
                        onMouseLeave={() => setHover(null)}
                        className={`size-3.5 rounded-[3px] ${cell.future ? 'bg-transparent ring-1 ring-white/[0.04] ring-inset' : LEVELS[levelFor(cell.ms)]} ${
                          hover?.key === cell.key ? 'ring-2 ring-white/70' : ''
                        }`}
                      />
                    ) : (
                      <span key={i} className="size-3.5" />
                    ),
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-[11px] text-zinc-500">
          <span className="min-h-4" aria-live="polite">
            {hoverText ?? (hasData ? t('stats.hoverHint') : t('stats.emptyHint'))}
          </span>
          <span className="flex items-center gap-1.5">
            {t('stats.less')}
            {LEVELS.map((c) => (
              <span key={c} className={`size-3 rounded-[3px] ${c}`} />
            ))}
            {t('stats.more')}
          </span>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile icon={Flame} label={t('stats.longestStreak')} value={daysText(t, cal.longest.length)}
          hint={cal.longest.length > 1 ? `${fmt.short.format(cal.longest.from)} – ${fmt.short.format(cal.longest.to)}` : null} />
        <StatTile icon={Clock} label={t('stats.currentStreak')} value={daysText(t, cal.current)}
          hint={cal.current > 0 && !cal.playedToday && range === 'last' ? t('stats.keepGoing') : null} />
        <StatTile icon={Star} label={t('stats.favorite')} value={cal.favorite ? targetName(cal.favorite.id) : '—'}
          hint={cal.favorite ? time(cal.favorite.ms) : null} />
        <StatTile icon={Trophy} label={t('stats.bestDay')} value={cal.best ? time(cal.best.ms) : '—'}
          hint={cal.best ? fmt.day.format(cal.best.date) : null} />
      </div>
    </div>
  );
}

function StatTile({ icon: Icon, label, value, hint }) {
  return (
    <div className="glass rounded-2xl p-4">
      <p className="flex items-center gap-1.5 text-[10px] font-semibold tracking-widest text-zinc-500 uppercase">
        <Icon className="size-3.5 text-cyan-300" />
        {label}
      </p>
      <p className="mt-2 truncate text-lg font-bold text-zinc-100" title={typeof value === 'string' ? value : undefined}>
        {value}
      </p>
      <p className="mt-0.5 min-h-4 truncate text-[11px] text-zinc-500">{hint}</p>
    </div>
  );
}
