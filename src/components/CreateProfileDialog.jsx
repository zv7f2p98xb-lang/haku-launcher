import { useEffect, useMemo, useState } from 'react';
import { Gauge, Loader2 } from 'lucide-react';
import { hasTranslation, useLanguage } from '../i18n/LanguageContext.jsx';
import ProgressBar from './ProgressBar.jsx';
import { INPUT_CLASS, Modal, PRIMARY_BUTTON, SECONDARY_BUTTON, ToggleRow } from './ui.jsx';

export const LOADERS = ['vanilla', 'fabric', 'quilt', 'forge', 'neoforge'];
const SELECT_CLASS = `${INPUT_CLASS} appearance-none [&>option]:bg-zinc-900`;

/** İçerik kurulum ilerlemesini (main'den gelen) okunur etikete çevirir */
export function contentProgressLabel(t, p, loader) {
  if (!p) return t('profiles.progress.starting');
  if (p.kind === 'loader') return t('profiles.progress.loader', { loader: t(`profiles.loaders.${loader ?? 'vanilla'}`) });
  if (p.kind === 'mod') return t('profiles.progress.mod', { title: p.title ?? '' });
  return t(`profiles.progress.${p.kind}`);
}

export function contentProgressPercent(p) {
  return p?.total > 0 ? Math.floor((p.current / p.total) * 100) : null;
}

export function errorText(t, res) {
  const key = `profiles.errors.${res?.error}`;
  return t(hasTranslation(key) ? key : 'profiles.errors.unknown');
}

/**
 * Yeni profil: Minecraft sürümü + loader (Vanilla / Fabric / Quilt / Forge / NeoForge) + sürümü,
 * isteğe bağlı performans modları.
 */
export default function CreateProfileDialog({ versions, defaultVersion, defaultLoader = 'fabric', profiles, onClose, onCreated }) {
  const { t } = useLanguage();
  const releases = useMemo(() => versions.filter((v) => v.type === 'release'), [versions]);
  const [name, setName] = useState('');
  const [mcVersion, setMcVersion] = useState(
    releases.some((v) => v.id === defaultVersion) ? defaultVersion : (releases[0]?.id ?? ''),
  );
  const [loader, setLoader] = useState(LOADERS.includes(defaultLoader) ? defaultLoader : 'fabric');
  const [loaderVersions, setLoaderVersions] = useState({ loading: false, list: [], error: null });
  const [loaderVersion, setLoaderVersion] = useState('');
  const [fpsBoost, setFpsBoost] = useState(true);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState(null);

  // Loader veya Minecraft sürümü değişince uyumlu loader sürümlerini getir
  useEffect(() => {
    if (loader === 'vanilla' || !mcVersion) {
      setLoaderVersions({ loading: false, list: [], error: null });
      return undefined;
    }
    let cancelled = false;
    setLoaderVersions({ loading: true, list: [], error: null });
    window.haku?.profiles.loaderVersions(loader, mcVersion).then((res) => {
      if (cancelled) return;
      const list = res?.versions ?? [];
      setLoaderVersions({ loading: false, list, error: res?.error ?? null });
      const preferred = list.find((v) => v.recommended) ?? list.find((v) => v.stable) ?? list[0];
      setLoaderVersion(preferred?.version ?? '');
    });
    return () => {
      cancelled = true;
    };
  }, [loader, mcVersion]);

  // Kurulum sırasında: henüz listede olmayan (yeni) profilin ilerlemesi
  const known = useMemo(() => new Set(profiles.profiles.map((p) => p.id)), [profiles.profiles]);
  const live = Object.values(profiles.progress).find((p) => !known.has(p.profileId));

  const noLoaderVersion = loader !== 'vanilla' && !loaderVersions.loading && !loaderVersion;
  const canCreate = !creating && mcVersion && !loaderVersions.loading && !noLoaderVersion;

  const create = async () => {
    setCreating(true);
    setError(null);
    const res = await profiles.create({
      name: name.trim() || undefined,
      mcVersion,
      loader,
      loaderVersion: loader === 'vanilla' ? undefined : loaderVersion,
      fpsBoost: loader !== 'vanilla' && fpsBoost,
    });
    setCreating(false);
    if (res?.error) setError(res);
    else onCreated(res);
  };

  const versionLabel = (v) => {
    if (v.recommended) return t('profiles.create.recommended', { version: v.version });
    if (!v.stable) return t('profiles.create.unstable', { version: v.version });
    return v.version;
  };

  return (
    <Modal title={t('profiles.create.title')} onClose={onClose} closable={!creating}>
      <div className="space-y-4">
        <label className="block">
          <span className="mb-1.5 block text-xs font-medium text-zinc-400">{t('profiles.create.name')}</span>
          <input
            value={name}
            maxLength={48}
            onChange={(e) => setName(e.target.value)}
            placeholder={loader === 'vanilla' ? t('common.minecraftVersion', { version: mcVersion }) : `${mcVersion} ${t(`profiles.loaders.${loader}`)}`}
            disabled={creating}
            className={INPUT_CLASS}
          />
        </label>

        <label className="block">
          <span className="mb-1.5 block text-xs font-medium text-zinc-400">{t('profiles.create.mcVersion')}</span>
          <select value={mcVersion} onChange={(e) => setMcVersion(e.target.value)} disabled={creating} className={SELECT_CLASS}>
            {releases.map((v) => (
              <option key={v.id} value={v.id}>
                {v.id}
                {v.installed ? ` · ${t('versions.installed')}` : ''}
              </option>
            ))}
          </select>
        </label>

        <div>
          <span className="mb-1.5 block text-xs font-medium text-zinc-400">{t('profiles.create.loader')}</span>
          <div className="grid grid-cols-5 gap-1.5">
            {LOADERS.map((id) => (
              <button
                key={id}
                type="button"
                onClick={() => setLoader(id)}
                disabled={creating}
                aria-pressed={loader === id}
                className={`rounded-lg px-2 py-2 text-xs font-semibold transition-colors ${
                  loader === id ? 'bg-cyan-400 text-zinc-950' : 'bg-white/5 text-zinc-400 hover:bg-white/10 hover:text-zinc-200'
                }`}
              >
                {t(`profiles.loaders.${id}`)}
              </button>
            ))}
          </div>
          <p className="mt-1.5 text-xs text-zinc-500">{t(`profiles.loaderHints.${loader}`)}</p>
        </div>

        {loader !== 'vanilla' && (
          <label className="block">
            <span className="mb-1.5 flex items-center gap-2 text-xs font-medium text-zinc-400">
              {t('profiles.create.loaderVersion', { loader: t(`profiles.loaders.${loader}`) })}
              {loaderVersions.loading && <Loader2 className="size-3 animate-spin" />}
            </span>
            {noLoaderVersion ? (
              <p className="rounded-xl border border-amber-400/20 bg-amber-400/5 px-4 py-2.5 text-xs text-amber-200">
                {loaderVersions.error
                  ? errorText(t, { error: loaderVersions.error })
                  : t('profiles.create.noLoaderVersion', { loader: t(`profiles.loaders.${loader}`), version: mcVersion })}
              </p>
            ) : (
              <select
                value={loaderVersion}
                onChange={(e) => setLoaderVersion(e.target.value)}
                disabled={creating || loaderVersions.loading}
                className={SELECT_CLASS}
              >
                {loaderVersions.list.map((v) => (
                  <option key={v.version} value={v.version}>
                    {versionLabel(v)}
                  </option>
                ))}
              </select>
            )}
          </label>
        )}

        {loader !== 'vanilla' && (
          <div className="flex items-center gap-3 rounded-xl border border-white/5 bg-white/[0.02] p-4">
            <Gauge className="size-5 shrink-0 text-cyan-300" />
            <div className="min-w-0 flex-1">
            <ToggleRow
              label={t('profiles.fps.toggle')}
              hint={t(loader === 'forge' ? 'profiles.fps.hintForge' : 'profiles.fps.hint')}
              checked={fpsBoost}
              onChange={setFpsBoost}
            />
            </div>
          </div>
        )}

        {creating && (
          <ProgressBar value={contentProgressPercent(live)} label={contentProgressLabel(t, live, loader)} />
        )}

        {error && (
          <p role="alert" className="rounded-xl border border-red-400/20 bg-red-950/30 px-4 py-2.5 text-xs text-red-200">
            {errorText(t, error)}
          </p>
        )}

        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} disabled={creating} className={SECONDARY_BUTTON}>
            {t('common.cancel')}
          </button>
          <button type="button" onClick={create} disabled={!canCreate} className={PRIMARY_BUTTON}>
            {creating && <Loader2 className="size-3.5 animate-spin" />}
            {t(creating ? 'profiles.create.creating' : 'profiles.create.submit')}
          </button>
        </div>
      </div>
    </Modal>
  );
}
