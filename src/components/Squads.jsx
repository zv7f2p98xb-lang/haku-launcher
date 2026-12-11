import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, CircleAlert, Crown, Loader2, LogOut, MessageCircle, Pencil, Plus, Trash2, UserMinus, UserPlus, Users, X } from 'lucide-react';
import { hasTranslation, useLanguage } from '../i18n/LanguageContext.jsx';
import { VoiceBadge, VoiceJoinButton } from './Voice.jsx';
import { INPUT_CLASS, Modal, PRIMARY_BUTTON, SECONDARY_BUTTON } from './ui.jsx';
import Avatar from './Avatar.jsx';
import ChatPanel from './ChatPanel.jsx';
import { playError, playSuccess } from '../audio/sfx.js';

export const SQUAD_MIN = 3;
export const SQUAD_MAX = 10;
const NAME_MAX = 32;
const CONFIRM_MS = 3000;

function useSquadError() {
  const { t } = useLanguage();
  return (res) => {
    if (!res?.error) return null;
    const key = `friends.errors.${res.error}`;
    return hasTranslation(key) ? t(key) : (res.message ?? t('friends.errors.unknown'));
  };
}

/** Üst üste binen küçük avatarlar */
function AvatarStack({ members, max = 4 }) {
  const shown = members.slice(0, max);
  return (
    <span className="flex shrink-0 -space-x-2.5">
      {shown.map((m) => (
        <span key={m.userId} className="rounded-full ring-2 ring-zinc-900">
          <Avatar name={m.username ?? '?'} url={m.avatarUrl} size="sm" />
        </span>
      ))}
      {members.length > max && (
        <span className="flex size-7 items-center justify-center rounded-full bg-zinc-800 text-[10px] font-bold text-zinc-300 ring-2 ring-zinc-900">
          +{members.length - max}
        </span>
      )}
    </span>
  );
}

/** Friends ekranındaki Squads listesi */
export function SquadsSection({ social, openId, onOpen }) {
  const { t } = useLanguage();
  const [creating, setCreating] = useState(false);
  const { squads, squadsError, friends, user } = social;
  const notSetUp = squadsError === 'squadsNotSetUp';

  const lastLine = (s) => {
    if (!s.lastBody) return s.members.length === 1 ? t('squads.membersOne') : t('squads.membersCount', { count: s.members.length });
    const body = s.lastBody.replace(/\s+/g, ' ');
    if (s.lastSenderId === user?.id) return `${t('friends.chat.you')}${body}`;
    const who = s.members.find((m) => m.userId === s.lastSenderId)?.username;
    return who ? `@${who}: ${body}` : body;
  };

  return (
    <div className="glass overflow-hidden rounded-2xl">
      <div className="flex items-center gap-2 border-b border-white/5 px-5 py-2.5">
        <h3 className="flex flex-1 items-center gap-2 text-xs font-semibold tracking-widest text-zinc-400 uppercase">
          <Users className="size-3.5 text-emerald-300" />
          {t('squads.title')}
          <span className="ml-1 rounded-full bg-white/5 px-1.5 py-px text-[10px] text-zinc-400 tabular-nums">{squads.length}</span>
        </h3>
        <button
          type="button"
          onClick={() => setCreating(true)}
          disabled={notSetUp || friends.length < SQUAD_MIN - 1}
          title={friends.length < SQUAD_MIN - 1 ? t('squads.needFriends') : undefined}
          className="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-emerald-300 transition-colors hover:bg-emerald-400/10 disabled:text-zinc-600 disabled:hover:bg-transparent"
        >
          <Plus className="size-3.5" />
          {t('squads.new')}
        </button>
      </div>
      {notSetUp ? (
        <p className="px-5 py-5 text-sm text-amber-200/90">{t('friends.errors.squadsNotSetUp')}</p>
      ) : squads.length === 0 ? (
        <p className="px-5 py-5 text-center text-sm leading-relaxed text-zinc-500">
          {friends.length < SQUAD_MIN - 1 ? t('squads.needFriends') : t('squads.empty')}
        </p>
      ) : (
        <ul className="divide-y divide-white/5">
          {squads.map((s) => (
            <li key={s.id} className="flex items-center gap-3 px-5 py-3">
              <AvatarStack members={s.members} />
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-2">
                  <span className="truncate text-sm font-semibold text-zinc-100">{s.name}</span>
                  <span className="shrink-0 text-[11px] text-zinc-500">{t('squads.membersCount', { count: s.members.length })}</span>
                  <VoiceBadge target={{ type: 'squad', squadId: s.id }} me={user?.id} />
                </p>
                <p className={`truncate text-[11px] ${s.unread ? 'font-semibold text-cyan-200' : 'text-zinc-500'}`}>{lastLine(s)}</p>
              </div>
              <button
                type="button"
                onClick={() => onOpen(s.id)}
                aria-label={s.unread ? `${t('friends.chat.open')}, ${t('friends.chat.unreadAria', { count: s.unread })}` : t('friends.chat.open')}
                className={`relative ${openId === s.id ? PRIMARY_BUTTON : SECONDARY_BUTTON}`}
              >
                <MessageCircle className="size-4" />
                {t('friends.chat.open')}
                {s.unread > 0 && (
                  <span className="absolute -top-1.5 -right-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-cyan-400 px-1 text-[10px] font-bold text-zinc-950 tabular-nums ring-2 ring-zinc-950">
                    {s.unread > 9 ? '9+' : s.unread}
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
      {creating && (
        <CreateSquadDialog
          friends={friends}
          onCreate={async (name, ids) => {
            const res = await social.createSquad(name, ids);
            if (res?.ok) {
              playSuccess();
              setCreating(false);
              onOpen(res.id);
            }
            return res;
          }}
          onClose={() => setCreating(false)}
        />
      )}
    </div>
  );
}

/** Arkadaş seçme listesi (kurma ve üye ekleme için) */
function FriendChecklist({ friends, selected, onToggle, limit }) {
  const { t } = useLanguage();
  if (!friends.length) return <p className="py-3 text-center text-xs text-zinc-500">{t('squads.noMoreFriends')}</p>;
  return (
    <ul className="max-h-60 space-y-1 overflow-y-auto pr-1">
      {friends.map((f) => {
        const on = selected.includes(f.userId);
        const blocked = !on && selected.length >= limit;
        return (
          <li key={f.userId}>
            <button
              type="button"
              role="checkbox"
              aria-checked={on}
              disabled={blocked}
              onClick={() => onToggle(f.userId)}
              className={`flex w-full items-center gap-3 rounded-xl border px-3 py-2 text-left transition-colors disabled:opacity-40 ${
                on ? 'border-emerald-400/40 bg-emerald-400/10' : 'border-white/5 hover:bg-white/5'
              }`}
            >
              <Avatar name={f.username} url={f.avatarUrl} size="sm" />
              <span className="min-w-0 flex-1 truncate text-sm text-zinc-100">@{f.username}</span>
              <span className={`flex size-5 items-center justify-center rounded-md border ${on ? 'border-emerald-300 bg-emerald-400 text-zinc-950' : 'border-white/15'}`}>
                {on && <Check className="size-3.5" />}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function CreateSquadDialog({ friends, onCreate, onClose }) {
  const { t } = useLanguage();
  const errorText = useSquadError();
  const [name, setName] = useState('');
  const [selected, setSelected] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const total = selected.length + 1;
  const valid = name.trim().length > 0 && total >= SQUAD_MIN && total <= SQUAD_MAX;
  const toggle = (id) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));

  const submit = async (e) => {
    e.preventDefault();
    if (!valid || busy) return;
    setBusy(true);
    setError(null);
    const res = await onCreate(name.trim(), selected);
    setBusy(false);
    if (!res?.ok) {
      playError();
      setError(errorText(res ?? { error: 'unknown' }));
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-50">
      <Modal title={t('squads.create.title')} onClose={onClose} closable={!busy}>
        <form onSubmit={submit} className="space-y-4">
          <label className="block">
            <span className="mb-1.5 block text-xs font-medium text-zinc-400">{t('squads.create.name')}</span>
            <input
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={NAME_MAX}
              placeholder={t('squads.create.namePlaceholder')}
              className={INPUT_CLASS}
            />
          </label>
          <div>
            <p className="mb-1.5 flex justify-between text-xs font-medium text-zinc-400">
              <span>{t('squads.create.pick')}</span>
              <span className={`tabular-nums ${total >= SQUAD_MIN ? 'text-emerald-300' : 'text-zinc-500'}`}>
                {t('squads.create.count', { count: total, max: SQUAD_MAX })}
              </span>
            </p>
            <FriendChecklist friends={friends} selected={selected} onToggle={toggle} limit={SQUAD_MAX - 1} />
            <p className="mt-2 text-[11px] text-zinc-500">{t('squads.create.hint', { min: SQUAD_MIN, max: SQUAD_MAX })}</p>
          </div>
          {error && (
            <p role="alert" className="flex items-start gap-1.5 text-xs text-rose-300">
              <CircleAlert className="mt-px size-3.5 shrink-0" />
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={onClose} disabled={busy} className={SECONDARY_BUTTON}>
              {t('common.cancel')}
            </button>
            <button type="submit" disabled={!valid || busy} className={PRIMARY_BUTTON}>
              {busy ? <Loader2 className="size-4 animate-spin" /> : <Users className="size-4" />}
              {t('squads.create.submit')}
            </button>
          </div>
        </form>
      </Modal>
    </div>,
    document.body,
  );
}

/** İki tıklamalı onay düğmesi (küçük) */
function ConfirmLink({ icon: Icon, label, confirmLabel, onConfirm, busy, danger = true }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return undefined;
    const timer = setTimeout(() => setArmed(false), CONFIRM_MS);
    return () => clearTimeout(timer);
  }, [armed]);
  return (
    <button
      type="button"
      disabled={busy}
      onClick={() => {
        if (armed) {
          setArmed(false);
          onConfirm();
        } else setArmed(true);
      }}
      className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold transition-colors disabled:opacity-40 ${
        armed ? 'bg-amber-400/15 text-amber-200' : danger ? 'text-rose-300 hover:bg-rose-400/10' : 'text-zinc-400 hover:bg-white/5'
      }`}
    >
      <Icon className="size-3.5" />
      {armed ? confirmLabel : label}
    </button>
  );
}

/** Grup sohbeti: üst kısımda açılır üye paneli (ekle / çıkar / yeniden adlandır / ayrıl / sil) */
export function SquadChat({ squad, social, profiles, onOpenProfile, onClose, onJoinWorld, gameBusy }) {
  const { t } = useLanguage();
  const [showMembers, setShowMembers] = useState(false);
  const senders = useMemo(() => new Map(squad.members.map((m) => [m.userId, m])), [squad.members]);
  const { getSquadMessages, sendSquadMessage, markSquadRead, refreshSquads } = social;

  const channel = {
    key: `squad:${squad.id}`,
    title: squad.name,
    subtitle: squad.members
      .map((m) => (m.username ? `@${m.username}` : null))
      .filter(Boolean)
      .join(', '),
    avatar: (
      <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-emerald-400/15 text-emerald-300">
        <Users className="size-4.5" />
      </span>
    ),
    aria: t('squads.chatAria', { name: squad.name }),
    emptyText: t('squads.chatEmpty'),
    placeholder: t('squads.placeholder', { name: squad.name }),
    load: (opts) => getSquadMessages(squad.id, opts),
    send: (body, attachment) => sendSquadMessage(squad.id, body, attachment),
    markRead: () => markSquadRead(squad.id),
    refresh: refreshSquads,
    senders,
    packFrom: (m) => senders.get(m.senderId)?.username ?? squad.name,
    canShareWorlds: true,
    headerActions: (
      <>
      <VoiceJoinButton target={{ type: 'squad', squadId: squad.id }} me={social.user?.id} />
      <button
        type="button"
        onClick={() => setShowMembers((v) => !v)}
        aria-expanded={showMembers}
        aria-label={t('squads.members.toggle')}
        title={t('squads.members.toggle')}
        className={`flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-semibold transition-colors ${
          showMembers ? 'bg-emerald-400/15 text-emerald-200' : 'text-zinc-400 hover:bg-white/5 hover:text-zinc-200'
        }`}
      >
        <Users className="size-3.5" />
        {squad.members.length}
      </button>
      </>
    ),
    drawer: showMembers ? <MembersDrawer squad={squad} social={social} onLeft={onClose} /> : null,
  };

  return <ChatPanel channel={channel} profiles={profiles} onOpenProfile={onOpenProfile} onClose={onClose} onJoinWorld={onJoinWorld} gameBusy={gameBusy} />;
}

function MembersDrawer({ squad, social, onLeft }) {
  const { t } = useLanguage();
  const errorText = useSquadError();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [adding, setAdding] = useState(false);
  const [picked, setPicked] = useState([]);
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(squad.name);
  const owner = squad.isOwner;
  const memberIds = new Set(squad.members.map((m) => m.userId));
  const candidates = social.friends.filter((f) => !memberIds.has(f.userId));
  const room = SQUAD_MAX - squad.members.length;

  const run = async (call, after) => {
    setBusy(true);
    setError(null);
    const res = await call();
    setBusy(false);
    if (res?.ok) after?.();
    else {
      playError();
      setError(errorText(res ?? { error: 'unknown' }));
    }
  };

  return (
    <div className="animate-fade-in max-h-[55%] overflow-y-auto border-b border-white/5 bg-zinc-950/40 px-4 py-3">
      {owner && renaming ? (
        <form
          className="mb-3 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) run(() => social.renameSquad(squad.id, name.trim()), () => setRenaming(false));
          }}
        >
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={NAME_MAX} autoFocus aria-label={t('squads.create.name')} className={`${INPUT_CLASS} py-1.5 text-sm`} />
          <button type="submit" disabled={busy || !name.trim()} aria-label={t('squads.members.saveName')} className="rounded-lg bg-emerald-400 px-2.5 text-zinc-950 disabled:opacity-40">
            <Check className="size-4" />
          </button>
          <button type="button" onClick={() => setRenaming(false)} aria-label={t('common.cancel')} className="rounded-lg px-2 text-zinc-400 hover:bg-white/5">
            <X className="size-4" />
          </button>
        </form>
      ) : null}

      <ul className="space-y-1">
        {squad.members.map((m) => (
          <li key={m.userId} className="flex items-center gap-2.5 rounded-lg px-1.5 py-1">
            <Avatar name={m.username ?? '?'} url={m.avatarUrl} size="sm" />
            <span className="min-w-0 flex-1 truncate text-sm text-zinc-200">{m.username ? `@${m.username}` : t('squads.formerMember')}</span>
            {m.userId === squad.ownerId && (
              <span className="flex items-center gap-1 text-[10px] font-semibold tracking-wider text-amber-200/90 uppercase">
                <Crown className="size-3" />
                {t('squads.members.owner')}
              </span>
            )}
            {owner && m.userId !== squad.ownerId && (
              <button
                type="button"
                disabled={busy}
                onClick={() => run(() => social.removeSquadMember(squad.id, m.userId))}
                aria-label={t('squads.members.remove', { username: m.username ?? '' })}
                title={t('squads.members.remove', { username: m.username ?? '' })}
                className="rounded-md p-1 text-zinc-500 transition-colors hover:bg-rose-400/10 hover:text-rose-300 disabled:opacity-40"
              >
                <UserMinus className="size-3.5" />
              </button>
            )}
          </li>
        ))}
      </ul>

      {owner && adding && (
        <div className="mt-3 rounded-xl border border-white/5 p-2.5">
          <p className="mb-2 text-[11px] text-zinc-400">{t('squads.members.addHint', { count: room })}</p>
          <FriendChecklist friends={candidates} selected={picked} onToggle={(id) => setPicked((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]))} limit={room} />
          <div className="mt-2 flex justify-end gap-2">
            <button type="button" onClick={() => setAdding(false)} className="rounded-lg px-3 py-1.5 text-xs text-zinc-400 hover:bg-white/5">
              {t('common.cancel')}
            </button>
            <button
              type="button"
              disabled={busy || !picked.length}
              onClick={() =>
                run(
                  () => social.addSquadMembers(squad.id, picked),
                  () => {
                    setAdding(false);
                    setPicked([]);
                  },
                )
              }
              className="rounded-lg bg-emerald-400 px-3 py-1.5 text-xs font-semibold text-zinc-950 disabled:opacity-40"
            >
              {t('squads.members.addButton')}
            </button>
          </div>
        </div>
      )}

      {error && (
        <p role="alert" className="mt-2 flex items-start gap-1.5 text-[11px] text-rose-300">
          <CircleAlert className="mt-px size-3 shrink-0" />
          {error}
        </p>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-1 border-t border-white/5 pt-2.5">
        {owner && !adding && room > 0 && (
          <button
            type="button"
            onClick={() => setAdding(true)}
            className="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold text-emerald-300 hover:bg-emerald-400/10"
          >
            <UserPlus className="size-3.5" />
            {t('squads.members.add')}
          </button>
        )}
        {owner && !renaming && (
          <button
            type="button"
            onClick={() => {
              setName(squad.name);
              setRenaming(true);
            }}
            className="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold text-zinc-400 hover:bg-white/5"
          >
            <Pencil className="size-3.5" />
            {t('squads.members.rename')}
          </button>
        )}
        <span className="flex-1" />
        <ConfirmLink icon={LogOut} label={t('squads.members.leave')} confirmLabel={t('squads.members.confirm')} busy={busy} onConfirm={() => run(() => social.leaveSquad(squad.id), onLeft)} />
        {owner && (
          <ConfirmLink icon={Trash2} label={t('squads.members.delete')} confirmLabel={t('squads.members.confirm')} busy={busy} onConfirm={() => run(() => social.deleteSquad(squad.id), onLeft)} />
        )}
      </div>
      {owner && <p className="mt-1 text-[10px] text-zinc-600">{t('squads.members.ownerHint')}</p>}
    </div>
  );
}
