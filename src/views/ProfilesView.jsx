import { useCallback, useEffect, useMemo, useState } from 'react';
import { Boxes, FolderOpen, Gauge, Loader2, Package, Pencil, Play, Plus, Trash2, Upload } from 'lucide-react';
import { useLanguage } from '../i18n/LanguageContext.jsx';
import { playNav, playSuccess } from '../audio/sfx.js';
import { formatPlaytime } from '../hooks/usePlaytime.js';
import ModStore from '../components/ModStore.jsx';
import ProgressBar from '../components/ProgressBar.jsx';
import { ProfileSkinPicker } from '../components/SkinWardrobe.jsx';
import { contentProgressLabel, contentProgressPercent, errorText } from '../components/CreateProfileDialog.jsx';
import { INPUT_CLASS, LoaderBadge, Modal, PRIMARY_BUTTON, SECONDARY_BUTTON } from '../components/ui.jsx';

const FPS_SLUGS = ['sodium', 'lithium', 'ferrite-core'];
const CONTENT_ORDER = ['mod', 'shader', 'resourcepack'];

export function loaderLabel(t, profile) {
  if (profile.loader === 'vanilla') return t('profiles.loaders.vanilla');
  return `${t(`profiles.loaders.${profile.loader}`)} ${profile.loaderVersion ?? ''}`.trim();
}

/**
 * Profiller: soldaki liste + seçili profilin ayrıntısı (Kurulu içerik / Mağaza).
 */
export default function ProfilesView({
  profiles,
  selectedId,
  onSelect,
  game,
  onPlay,
  onCreate,
  onImport,
  playtime,
}) {
  const { t } = useLanguage();
  const [openStoreForId, setOpenStoreForId] = useState(null);
  const list = profiles.profiles;
  const selected = list.find((p) => p.id === selectedId) ?? list[0] ?? null;

  return (
    <section className="animate-fade-in flex h-full flex-col bg-gradient-to-b from-slate-900/60 to-zinc-950 px-10 pt-10">
      <header className="flex items-end justify-between gap-6">
        <div>
          <h2 className="text-2xl font-bold text-zinc-100">{t('profiles.title')}</h2>
          <p className="mt-1 text-sm text-zinc-500">{t('profiles.subtitle')}</p>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" onClick={onImport} className={SECONDARY_BUTTON}>
            <Upload className="size-3.5" />
            {t('profiles.import.button')}
          </button>
          <button type="button" onClick={() => onCreate()} className={PRIMARY_BUTTON}>
            <Plus className="size-3.5" strokeWidth={3} />
            {t('profiles.create.button')}
          </button>
        </div>
      </header>

      {profiles.loaded && list.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 pb-20 text-center">
          <span className="flex size-16 items-center justify-center rounded-2xl bg-cyan-400/10 text-cyan-300">
            <Boxes className="size-8" />
          </span>
          <p className="font-semibold text-zinc-200">{t('profiles.emptyTitle')}</p>
          <p className="max-w-sm text-sm text-zinc-500">{t('profiles.emptyBody')}</p>
        </div>
      ) : (
        <div className="mt-6 flex min-h-0 flex-1 gap-6">
          <ul className="-ml-1 w-64 shrink-0 space-y-1.5 overflow-y-auto pb-10 pl-1">
            {list.map((p) => {
              const active = selected?.id === p.id;
              const running = game.profileId === p.id && game.busy;
              return (
                <li key={p.id}>
                  <button
                    type="button"
                    onClick={() => {
                      if (!active) playNav();
                      setOpenStoreForId(null);
                      onSelect(p.id);
                    }}
                    aria-current={active ? 'true' : undefined}
                    className={`glass flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors ${
                      active ? 'border-cyan-400/40 bg-cyan-400/[0.07]' : 'hover:border-white/15'
                    }`}
                  >
                    <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-white/5 text-zinc-400">
                      {p.source ? <Package className="size-4" /> : <Boxes className="size-4" />}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-zinc-100">{p.name}</span>
                      <span className="block truncate text-[11px] text-zinc-500">
                        {p.mcVersion} · {t(`profiles.loaders.${p.loader}`)}
                        {formatPlaytime(t, playtime?.profiles[p.id]?.ms) && ` · ${formatPlaytime(t, playtime.profiles[p.id].ms)}`}
                      </span>
                    </span>
                    {(running || profiles.progress[p.id]) && (
                      <span className="size-2 shrink-0 rounded-full bg-emerald-400 shadow-[0_0_8px_rgb(52_211_153)]" />
                    )}
                  </button>
                </li>
              );
            })}
          </ul>

          {selected && (
            <ProfileDetail
              key={selected.id}
              profile={selected}
              profiles={profiles}
              allProfiles={list}
              initialTab={openStoreForId === selected.id ? 'store' : 'installed'}
              game={game}
              onPlay={onPlay}
              onDeleted={() => onSelect(null)}
              onSwitchToStoreProfile={(id) => {
                playNav();
                setOpenStoreForId(id);
                onSelect(id);
              }}
              onCreateProfile={(opts) => onCreate(opts)}
              playtime={playtime?.profiles[selected.id]}
            />
          )}
        </div>
      )}
    </section>
  );
}

function ProfileDetail({
  profile,
  profiles,
  allProfiles,
  initialTab = 'installed',
  game,
  onPlay,
  onDeleted,
  onSwitchToStoreProfile,
  onCreateProfile,
  playtime,
}) {
  const { t } = useLanguage();
  const [tab, setTab] = useState(initialTab);
  const [installed, setInstalled] = useState([]);
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(profile.name);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [fps, setFps] = useState({ busy: false, result: null });
  const [ops, setOps] = useState({});

  const gameActive = game.profileId === profile.id && game.busy;
  const progress = profiles.progress[profile.id];

  const reloadInstalled = useCallback(async () => {
    const res = await window.haku?.modrinth.installed(profile.id);
    if (res?.items) setInstalled(res.items);
  }, [profile.id]);

  useEffect(() => {
    reloadInstalled();
  }, [reloadInstalled]);

  const dateTime = useMemo(
    () => new Intl.DateTimeFormat(t('meta.dateLocale'), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }),
    [t],
  );

  const saveName = async () => {
    setRenaming(false);
    if (name.trim() && name.trim() !== profile.name) await profiles.rename(profile.id, name.trim());
    else setName(profile.name);
  };

  const installFps = async () => {
    setFps({ busy: true, result: null });
    const res = await window.haku?.modrinth.fpsBoost(profile.id);
    profiles.clearProgress(profile.id);
    setFps({ busy: false, result: res });
    if (res && !res.error) playSuccess();
    reloadInstalled();
  };

  const uninstall = async (projectId) => {
    setOps((o) => ({ ...o, [projectId]: { busy: true } }));
    const res = await window.haku?.modrinth.uninstall(profile.id, projectId);
    setOps((o) => ({ ...o, [projectId]: res?.error ? { error: res } : {} }));
    reloadInstalled();
  };

  const hasFps = FPS_SLUGS.every((slug) => installed.some((i) => i.slug === slug));
  const grouped = CONTENT_ORDER.map((type) => [type, installed.filter((i) => i.type === type)]).filter(([, items]) => items.length);

  return (
    <div className="flex min-w-0 flex-1 flex-col">
      {/* Başlık kartı */}
      <div className="glass rounded-2xl p-5">
        <div className="flex items-start gap-4">
          <div className="min-w-0 flex-1">
            {renaming ? (
              <input
                autoFocus
                value={name}
                maxLength={48}
                onChange={(e) => setName(e.target.value)}
                onBlur={saveName}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') saveName();
                  if (e.key === 'Escape') {
                    setName(profile.name);
                    setRenaming(false);
                  }
                }}
                aria-label={t('profiles.rename')}
                className={`${INPUT_CLASS} py-1.5 text-lg font-bold`}
              />
            ) : (
              <button
                type="button"
                onClick={() => setRenaming(true)}
                className="group flex max-w-full items-center gap-2 text-left"
                title={t('profiles.rename')}
              >
                <h3 className="truncate text-lg font-bold text-zinc-100">{profile.name}</h3>
                <Pencil className="size-3.5 shrink-0 text-zinc-600 transition-colors group-hover:text-cyan-300" />
              </button>
            )}
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <LoaderBadge loader="vanilla">{t('common.minecraftVersion', { version: profile.mcVersion })}</LoaderBadge>
              {profile.loader !== 'vanilla' && <LoaderBadge loader={profile.loader}>{loaderLabel(t, profile)}</LoaderBadge>}
              {profile.source && (
                <span className="text-[11px] text-zinc-500">
                  {profile.source.type === 'share' && profile.source.from
                    ? t('profiles.fromFriend', { username: profile.source.from })
                    : t('profiles.fromPack', { name: profile.source.name, version: profile.source.version ?? '' })}
                </span>
              )}
            </div>
            <p className="mt-2 text-[11px] text-zinc-500">
              {profile.lastPlayed ? t('profiles.lastPlayed', { date: dateTime.format(new Date(profile.lastPlayed)) }) : t('profiles.neverPlayed')}
              {formatPlaytime(t, playtime?.ms) && (
                <>
                  {' · '}
                  {t('playtime.played', { time: formatPlaytime(t, playtime.ms) })}
                  {playtime.sessions > 0 && ` · ${t('playtime.sessions', { count: playtime.sessions })}`}
                </>
              )}
            </p>
            <ProfileSkinPicker key={profile.id} profileId={profile.id} />
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => window.haku?.profiles.openFolder(profile.id)}
              aria-label={t('profiles.openFolder')}
              title={t('profiles.openFolder')}
              className="flex size-9 items-center justify-center rounded-lg border border-white/10 text-zinc-400 transition-colors hover:border-cyan-400/40 hover:text-cyan-200"
            >
              <FolderOpen className="size-4" />
            </button>
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              disabled={gameActive || Boolean(progress)}
              aria-label={t('profiles.delete.button')}
              title={t('profiles.delete.button')}
              className="flex size-9 items-center justify-center rounded-lg border border-white/10 text-zinc-400 transition-colors hover:border-red-400/40 hover:text-red-300 disabled:opacity-40"
            >
              <Trash2 className="size-4" />
            </button>
            <button type="button" onClick={() => onPlay(profile.id)} disabled={game.busy || Boolean(progress)} className={`${PRIMARY_BUTTON} py-2.5`}>
              {gameActive ? <Loader2 className="size-3.5 animate-spin" /> : <Play className="size-3.5 fill-current" />}
              {t(gameActive ? `home.play.${game.phase === 'running' ? 'running' : 'preparing'}` : 'profiles.play')}
            </button>
          </div>
        </div>

        {progress && (
          <div className="mt-4">
            <ProgressBar value={contentProgressPercent(progress)} label={contentProgressLabel(t, progress, profile.loader)} />
          </div>
        )}
      </div>

      {/* Alt sekmeler */}
      <div className="mt-5 flex items-center gap-1 border-b border-white/5">
        {['installed', 'store'].map((id) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            aria-pressed={tab === id}
            className={`-mb-px border-b-2 px-4 py-2 text-sm font-semibold transition-colors ${
              tab === id ? 'border-cyan-400 text-cyan-200' : 'border-transparent text-zinc-500 hover:text-zinc-300'
            }`}
          >
            {t(`profiles.tabs.${id}`, { count: installed.length })}
          </button>
        ))}
      </div>

      <div className="mt-4 flex min-h-0 flex-1 flex-col">
        {tab === 'store' ? (
          <ModStore
            profile={profile}
            installed={installed}
            allProfiles={allProfiles}
            onChanged={() => {
              profiles.clearProgress(profile.id);
              reloadInstalled();
            }}
            onSelectProfile={onSwitchToStoreProfile}
            onCreateProfile={onCreateProfile}
            disabled={gameActive}
          />
        ) : (
          <div className="-mr-3 flex-1 space-y-4 overflow-y-auto pr-3 pb-10">
            {profile.loader !== 'vanilla' && !hasFps && (
              <div className="glass flex items-center gap-4 rounded-xl p-4">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-cyan-400/10 text-cyan-300">
                  <Gauge className="size-5" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-zinc-100">{t('profiles.fps.title')}</p>
                  <p className="text-xs text-zinc-500">{t(profile.loader === 'forge' ? 'profiles.fps.hintForge' : 'profiles.fps.hint')}</p>
                </div>
                <button type="button" onClick={installFps} disabled={fps.busy || gameActive} className={PRIMARY_BUTTON}>
                  {fps.busy && <Loader2 className="size-3.5 animate-spin" />}
                  {t(fps.busy ? 'store.installing' : 'profiles.fps.button')}
                </button>
              </div>
            )}
            {fps.result && <FpsResult result={fps.result} />}

            {profile.loader === 'vanilla' && <p className="text-xs text-zinc-500">{t('profiles.vanillaNote')}</p>}

            {grouped.length === 0 && (
              <p className="py-10 text-center text-sm text-zinc-600">
                {t('profiles.noContent')}{' '}
                <button type="button" onClick={() => setTab('store')} className="font-semibold text-cyan-300 hover:underline">
                  {t('profiles.openStore')}
                </button>
              </p>
            )}

            {grouped.map(([type, items]) => (
              <div key={type}>
                <h4 className="mb-2 text-[11px] font-semibold tracking-widest text-zinc-500 uppercase">
                  {t(`store.types.${type}`)} · {items.length}
                </h4>
                <ul className="space-y-1.5">
                  {items.map((item) => {
                    const op = ops[item.projectId] ?? {};
                    return (
                      <li key={item.projectId} className="glass flex items-center gap-3 rounded-xl px-3 py-2">
                        {item.iconUrl ? (
                          <img src={item.iconUrl} alt="" loading="lazy" draggable={false} className="size-8 shrink-0 rounded-md bg-white/5 object-cover" />
                        ) : (
                          <span className="size-8 shrink-0 rounded-md bg-white/5" />
                        )}
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium text-zinc-200">{item.title}</p>
                          <p className="truncate text-[11px] text-zinc-500">
                            {item.versionNumber}
                            {item.dependency && ` · ${t('profiles.dependency')}`}
                            {item.fromPack && ` · ${t('profiles.fromPackShort')}`}
                          </p>
                          {op.error && <p className="text-[11px] text-red-300">{errorText(t, op.error)}</p>}
                        </div>
                        <button
                          type="button"
                          onClick={() => uninstall(item.projectId)}
                          disabled={op.busy || gameActive}
                          aria-label={t('store.removeNamed', { title: item.title })}
                          title={t('store.remove')}
                          className="flex size-8 items-center justify-center rounded-lg text-zinc-500 transition-colors hover:bg-red-400/10 hover:text-red-300 disabled:opacity-40"
                        >
                          {op.busy ? <Loader2 className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>
        )}
      </div>

      {confirmDelete && (
        <DeleteProfileDialog profile={profile} profiles={profiles} onClose={() => setConfirmDelete(false)} onDeleted={onDeleted} />
      )}
    </div>
  );
}

function FpsResult({ result }) {
  const { t } = useLanguage();
  if (result.error) {
    return <p className="rounded-xl border border-red-400/20 bg-red-950/30 px-4 py-2.5 text-xs text-red-200">{errorText(t, result)}</p>;
  }
  if (!result.missing?.length) return null;
  return (
    <p className="rounded-xl border border-amber-400/20 bg-amber-400/5 px-4 py-2.5 text-xs text-amber-200">
      {t('profiles.fps.missing', { mods: result.missing.join(', ') })}
    </p>
  );
}

function DeleteProfileDialog({ profile, profiles, onClose, onDeleted }) {
  const { t } = useLanguage();
  const [deleteFiles, setDeleteFiles] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const remove = async () => {
    setBusy(true);
    const res = await profiles.remove(profile.id, { deleteFiles });
    setBusy(false);
    if (res?.error) setError(res);
    else onDeleted();
  };

  return (
    <Modal title={t('profiles.delete.title', { name: profile.name })} onClose={onClose} closable={!busy}>
      <p className="text-sm text-zinc-400">{t('profiles.delete.body')}</p>
      <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-xl border border-white/5 bg-white/[0.02] p-4">
        <input
          type="checkbox"
          checked={deleteFiles}
          onChange={(e) => setDeleteFiles(e.target.checked)}
          className="mt-0.5 size-4 accent-cyan-400"
        />
        <span>
          <span className="block text-sm font-medium text-zinc-200">{t('profiles.delete.files')}</span>
          <span className="block text-xs text-zinc-500">{t('profiles.delete.filesHint')}</span>
        </span>
      </label>
      {error && <p className="mt-3 text-xs text-red-300">{errorText(t, error)}</p>}
      <div className="mt-6 flex justify-end gap-2">
        <button type="button" onClick={onClose} disabled={busy} className={SECONDARY_BUTTON}>
          {t('common.cancel')}
        </button>
        <button
          type="button"
          onClick={remove}
          disabled={busy}
          className="flex items-center gap-2 rounded-lg bg-red-500 px-4 py-2 text-xs font-bold text-white transition-colors hover:bg-red-400 disabled:opacity-50"
        >
          {busy && <Loader2 className="size-3.5 animate-spin" />}
          {t('profiles.delete.confirm')}
        </button>
      </div>
    </Modal>
  );
}
