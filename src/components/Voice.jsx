import { useEffect, useRef, useState } from 'react';
import { Headphones, HeadphoneOff, Loader2, Mic, MicOff, PhoneCall, PhoneOff, Settings2, Volume2, X } from 'lucide-react';
import { hasTranslation, useLanguage } from '../i18n/LanguageContext.jsx';
import Avatar from './Avatar.jsx';
import { roomKey, useVoice } from '../voice/VoiceContext.jsx';

/** Hedefin görünen adı: Squad adı ya da @arkadaş */
function useTargetName(social) {
  return (target) => {
    if (!target) return '';
    if (target.type === 'squad') return social.squads?.find((s) => s.id === target.squadId)?.name ?? 'Squad';
    const f = social.friends?.find((x) => x.userId === target.friendId);
    return f?.username ? `@${f.username}` : '';
  };
}

function SpeakingAvatar({ name, url, speaking, muted, size = 'sm' }) {
  return (
    <span className={`relative inline-flex rounded-full transition-shadow duration-100 ${speaking ? 'shadow-[0_0_0_2px_rgb(52_211_153)]' : ''}`}>
      <Avatar name={name} url={url} size={size} />
      {muted && (
        <span className="absolute -right-1 -bottom-1 rounded-full bg-zinc-950 p-0.5 text-rose-300">
          <MicOff className="size-2.5" />
        </span>
      )}
    </span>
  );
}

/** Sohbet başlığındaki katıl / ayrıl düğmesi. target: { type: 'squad', squadId } | { type: 'dm', friendId } */
export function VoiceJoinButton({ target, me }) {
  const { t } = useLanguage();
  const voice = useVoice();
  if (!voice?.available) return null;
  const key = roomKey(target, me);
  const inThis = voice.room === key && voice.status !== 'idle';
  const joining = voice.status === 'joining' && roomKey(voice.target, me) === key;
  const others = (voice.rooms.find((r) => r.room === key)?.users ?? []).filter((u) => !u.me);
  const label = inThis ? t('voice.leave') : target.type === 'dm' ? t('voice.call') : t('voice.join');
  return (
    <button
      type="button"
      onClick={() => (inThis ? voice.leave() : voice.join(target))}
      disabled={joining}
      aria-label={others.length && !inThis ? `${label}, ${t('voice.inVoiceCount', { count: others.length })}` : label}
      title={label}
      className={`flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-semibold transition-colors ${
        inThis
          ? 'bg-rose-400/15 text-rose-200 hover:bg-rose-400/25'
          : others.length
            ? 'bg-emerald-400/15 text-emerald-200 hover:bg-emerald-400/25'
            : 'text-zinc-400 hover:bg-white/5 hover:text-zinc-200'
      }`}
    >
      {joining ? <Loader2 className="size-3.5 animate-spin" /> : inThis ? <PhoneOff className="size-3.5" /> : <PhoneCall className="size-3.5" />}
      {others.length > 0 && !inThis && <span className="tabular-nums">{others.length}</span>}
    </button>
  );
}

/** Listelerde küçük "sesli odada N kişi" rozeti */
export function VoiceBadge({ target, me }) {
  const { t } = useLanguage();
  const voice = useVoice();
  const key = roomKey(target, me);
  const users = (voice?.rooms.find((r) => r.room === key)?.users ?? []).filter((u) => !u.me);
  if (!users.length) return null;
  return (
    <span className="flex shrink-0 items-center gap-1 rounded-full bg-emerald-400/10 px-1.5 py-0.5 text-[10px] font-bold text-emerald-300" title={users.map((u) => u.username).join(', ')}>
      <Volume2 className="size-3" />
      {t('voice.inVoiceCount', { count: users.length })}
    </span>
  );
}

/** Sesli odadayken hep görünen alt çubuk */
export function VoiceBar({ social }) {
  const { t } = useLanguage();
  const voice = useVoice();
  const targetName = useTargetName(social);
  const [open, setOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  if (!voice || (voice.status === 'idle' && !voice.error)) return null;

  if (voice.status === 'idle' && voice.error) {
    const key = `voice.errors.${voice.error}`;
    return (
      <div role="alert" className="animate-fade-in fixed bottom-4 left-[84px] z-50 flex max-w-sm items-center gap-3 rounded-xl border border-rose-400/30 bg-zinc-900/95 px-4 py-3 text-xs text-rose-200 shadow-2xl backdrop-blur">
        <MicOff className="size-4 shrink-0" />
        <span>{hasTranslation(key) ? t(key) : t('voice.errors.unknown')}</span>
        <button type="button" onClick={voice.clearError} aria-label={t('common.close')} className="ml-auto rounded p-0.5 text-zinc-400 hover:text-zinc-100">
          <X className="size-3.5" />
        </button>
      </div>
    );
  }

  const name = targetName(voice.target);
  const connecting = voice.status === 'joining' || voice.status === 'connecting';
  const statusText = connecting ? t('voice.status.connecting') : voice.status === 'reconnecting' ? t('voice.status.reconnecting') : t('voice.status.connected');
  const me = social.user;

  return (
    <div className="animate-fade-in fixed bottom-4 left-[84px] z-50 w-80 overflow-hidden rounded-2xl border border-white/10 bg-zinc-900/95 shadow-2xl shadow-black/60 backdrop-blur-xl" role="region" aria-label={t('voice.barAria', { name })}>
      {open && (
        <ul className="max-h-72 space-y-1 overflow-y-auto border-b border-white/5 p-2">
          <li className="flex items-center gap-2.5 rounded-lg px-2 py-1.5">
            <SpeakingAvatar name={me?.username} url={me?.avatarUrl} speaking={voice.speaking.me} muted={voice.muted || voice.deafened} />
            <span className="flex-1 truncate text-sm font-medium text-zinc-200">{me?.username}</span>
            <span className="text-[10px] text-zinc-500">{t('voice.you')}</span>
          </li>
          {voice.peers.map((p) => (
            <li key={p.id} className="rounded-lg px-2 py-1.5 hover:bg-white/[0.03]">
              <div className="flex items-center gap-2.5">
                <SpeakingAvatar name={p.username} url={p.avatarUrl} speaking={voice.speaking[p.id]} muted={p.muted} />
                <span className="flex-1 truncate text-sm font-medium text-zinc-200">{p.username ?? '?'}</span>
                {p.connection !== 'connected' && (
                  <span className={`text-[10px] ${p.connection === 'failed' ? 'text-rose-300' : 'text-zinc-500'}`}>{t(`voice.peer.${p.connection}`)}</span>
                )}
              </div>
              <label className="mt-1 flex items-center gap-2 pl-9 text-[10px] text-zinc-500">
                <Volume2 className="size-3 shrink-0" />
                <input
                  type="range"
                  min={0}
                  max={200}
                  step={5}
                  value={voice.settings.volumes[p.id] ?? 100}
                  onChange={(e) => voice.setPeerVolume(p.id, Number(e.target.value))}
                  aria-label={t('voice.userVolume', { name: p.username ?? '?' })}
                  className="h-1 flex-1 accent-cyan-400"
                />
                <span className="w-8 text-right tabular-nums">{voice.settings.volumes[p.id] ?? 100}%</span>
              </label>
            </li>
          ))}
          {!voice.peers.length && <li className="px-2 py-2 text-center text-xs text-zinc-500">{t('voice.alone')}</li>}
        </ul>
      )}
      {settingsOpen && <VoiceSettings onClose={() => setSettingsOpen(false)} />}
      <div className="flex items-center gap-2 p-2.5">
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex min-w-0 flex-1 items-center gap-2 rounded-lg px-1.5 py-1 text-left hover:bg-white/[0.04]">
          <span className={`size-2 shrink-0 rounded-full ${connecting || voice.status === 'reconnecting' ? 'animate-pulse bg-amber-300' : 'bg-emerald-400'}`} />
          <span className="min-w-0">
            <span className="block truncate text-xs font-bold text-zinc-100">{name}</span>
            <span className="block truncate text-[10px] text-zinc-500">
              {statusText} · {voice.peers.length ? t('voice.peopleCount', { count: voice.peers.length + 1 }) : t('voice.peopleOne')}
            </span>
          </span>
          <span className="ml-auto flex -space-x-1.5">
            {voice.peers.slice(0, 4).map((p) => (
              <SpeakingAvatar key={p.id} name={p.username} url={p.avatarUrl} speaking={voice.speaking[p.id]} size="xs" />
            ))}
          </span>
        </button>
        <BarButton active={voice.muted} onClick={() => voice.setMuted()} label={voice.muted ? t('voice.unmute') : t('voice.mute')} icon={voice.muted ? MicOff : Mic} />
        <BarButton active={voice.deafened} onClick={voice.toggleDeafen} label={voice.deafened ? t('voice.undeafen') : t('voice.deafen')} icon={voice.deafened ? HeadphoneOff : Headphones} />
        <BarButton active={settingsOpen} neutral onClick={() => (setSettingsOpen((s) => !s), voice.refreshDevices())} label={t('voice.settings.title')} icon={Settings2} />
        <button type="button" onClick={voice.leave} aria-label={t('voice.leave')} title={t('voice.leave')} className="rounded-lg bg-rose-500/90 p-2 text-white transition-colors hover:bg-rose-500">
          <PhoneOff className="size-4" />
        </button>
      </div>
    </div>
  );
}

function BarButton({ active, neutral, onClick, label, icon: Icon }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      aria-pressed={active}
      title={label}
      className={`rounded-lg p-2 transition-colors ${
        active ? (neutral ? 'bg-white/10 text-zinc-100' : 'bg-rose-400/15 text-rose-300') : 'text-zinc-400 hover:bg-white/5 hover:text-zinc-100'
      }`}
    >
      <Icon className="size-4" />
    </button>
  );
}

function VoiceSettings({ onClose }) {
  const { t } = useLanguage();
  const voice = useVoice();
  const select = 'w-full rounded-lg border border-white/10 bg-zinc-950/60 px-2.5 py-1.5 text-xs text-zinc-200 focus:border-cyan-400/50 focus:outline-none';
  const label = (d, i, kind) => d.label || t(`voice.settings.${kind}N`, { n: i + 1 });
  return (
    <div className="space-y-2.5 border-b border-white/5 p-3">
      <div className="flex items-center justify-between">
        <p className="text-xs font-bold text-zinc-200">{t('voice.settings.title')}</p>
        <button type="button" onClick={onClose} aria-label={t('common.close')} className="rounded p-0.5 text-zinc-500 hover:text-zinc-200">
          <X className="size-3.5" />
        </button>
      </div>
      <label className="block text-[11px] text-zinc-400">
        {t('voice.settings.input')}
        <select value={voice.settings.inputId} onChange={(e) => voice.updateSettings({ inputId: e.target.value })} className={`${select} mt-1`}>
          {voice.devices.inputs.map((d, i) => (
            <option key={d.id} value={d.id}>
              {label(d, i, 'input')}
            </option>
          ))}
        </select>
      </label>
      <label className="block text-[11px] text-zinc-400">
        {t('voice.settings.output')}
        <select value={voice.settings.outputId} onChange={(e) => voice.updateSettings({ outputId: e.target.value })} className={`${select} mt-1`}>
          {voice.devices.outputs.map((d, i) => (
            <option key={d.id} value={d.id}>
              {label(d, i, 'output')}
            </option>
          ))}
        </select>
      </label>
      <label className="flex items-center gap-2 text-[11px] text-zinc-300">
        <input type="checkbox" checked={voice.settings.noiseSuppression} onChange={(e) => voice.updateSettings({ noiseSuppression: e.target.checked })} className="accent-cyan-400" />
        {t('voice.settings.noiseSuppression')}
      </label>
      <MicTest />
    </div>
  );
}

/** Mikrofon seviyesi (yalnızca odadayken kendi sesin) */
function MicTest() {
  const { t } = useLanguage();
  const voice = useVoice();
  const ref = useRef(0);
  const [level, setLevel] = useState(false);
  useEffect(() => {
    ref.current = voice.speaking.me ? 1 : 0;
    setLevel(Boolean(voice.speaking.me));
  }, [voice.speaking.me]);
  return (
    <p className="flex items-center gap-2 text-[11px] text-zinc-500">
      <span className={`size-2 rounded-full ${level ? 'bg-emerald-400' : 'bg-zinc-700'}`} />
      {voice.muted ? t('voice.settings.muted') : level ? t('voice.settings.hearing') : t('voice.settings.speakToTest')}
    </p>
  );
}

/** Arkadaş seni birebir sesli sohbete çağırdığında sağ üstte görünür */
export function IncomingCalls({ social, onOpenFriends }) {
  const { t } = useLanguage();
  const voice = useVoice();
  const [dismissed, setDismissed] = useState(() => new Set());
  const rung = useRef(new Set());
  const me = social.user?.id;
  // Kendi katıldığın / ayrıldığın aramalar yeniden çalmasın
  useEffect(() => {
    if (!voice?.room) return;
    const r = voice.rooms.find((x) => x.room === voice.room);
    const caller = r?.users.find((u) => !u.me);
    if (caller) setDismissed((s) => (s.has(`${r.room}|${caller.joinedAt}`) ? s : new Set(s).add(`${r.room}|${caller.joinedAt}`)));
  }, [voice?.room, voice?.rooms]);
  const calls = (voice?.rooms ?? []).filter(
    (r) => r.target?.type === 'dm' && r.room !== voice.room && !r.users.some((u) => u.me) && r.users.length > 0 && !dismissed.has(`${r.room}|${r.users[0].joinedAt}`),
  );
  useEffect(() => {
    for (const c of calls) {
      const k = `${c.room}|${c.users[0].joinedAt}`;
      if (!rung.current.has(k)) {
        rung.current.add(k);
        voice.playRing();
      }
    }
  }, [calls, voice]);
  if (!voice?.available || !me || !calls.length) return null;
  return (
    <div className="fixed top-14 right-5 z-50 space-y-2">
      {calls.slice(0, 3).map((c) => {
        const caller = c.users[0];
        const k = `${c.room}|${caller.joinedAt}`;
        return (
          <div key={k} role="alertdialog" aria-label={t('voice.incoming', { name: caller.username ?? '?' })} className="animate-fade-in flex w-80 items-center gap-3 rounded-2xl border border-emerald-400/30 bg-zinc-900/95 p-3 shadow-2xl backdrop-blur-xl">
            <span className="relative">
              <Avatar name={caller.username} url={caller.avatarUrl} />
              <span className="absolute inset-0 animate-ping rounded-full ring-2 ring-emerald-400/60" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-zinc-100">@{caller.username}</p>
              <p className="text-[11px] text-emerald-300">{t('voice.incomingShort')}</p>
            </div>
            <button
              type="button"
              onClick={() => {
                setDismissed((s) => new Set(s).add(k));
                voice.join(c.target);
                onOpenFriends?.();
              }}
              aria-label={t('voice.accept')}
              title={t('voice.accept')}
              className="rounded-full bg-emerald-500 p-2 text-white hover:bg-emerald-400"
            >
              <PhoneCall className="size-4" />
            </button>
            <button
              type="button"
              onClick={() => setDismissed((s) => new Set(s).add(k))}
              aria-label={t('voice.dismiss')}
              title={t('voice.dismiss')}
              className="rounded-full bg-zinc-700 p-2 text-zinc-200 hover:bg-zinc-600"
            >
              <X className="size-4" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
