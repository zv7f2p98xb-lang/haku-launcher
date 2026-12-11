import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Layers, Link2, Loader2, Pencil, Plus, Save, Shirt, Trash2, X } from 'lucide-react';
import { useLanguage } from '../i18n/LanguageContext.jsx';
import { INPUT_CLASS, Modal, PRIMARY_BUTTON, SECONDARY_BUTTON } from './ui.jsx';
import SkinFront from './SkinFront.jsx';
import { accountErrorText } from './AccountsCard.jsx';

const api = () => window.haku?.wardrobe;
export const DEFAULT_BINDING = '*';

/** Dolap listesi + profiller; her değişiklikten sonra main'in döndürdüğü güncel listeyi kullanır */
export function useWardrobe() {
  const [data, setData] = useState({ items: [], bindings: {}, loaded: false });
  const apply = useCallback((res) => {
    if (res && !res.error && Array.isArray(res.items)) setData({ items: res.items, bindings: res.bindings ?? {}, loaded: true });
    return res;
  }, []);
  const reload = useCallback(() => api()?.list().then(apply), [apply]);
  useEffect(() => {
    reload();
  }, [reload]);
  return { ...data, apply, reload };
}

/**
 * Ayarlar → Hesaplar altında skin dolabı: skin ekle / şu anki skini kaydet, giy, yeniden adlandır, sil,
 * profillere bağla ve bağlı olmayan profiller için varsayılan skin.
 */
export default function SkinWardrobe({ accountId, onWorn }) {
  const { t } = useLanguage();
  const wardrobe = useWardrobe();
  const [profiles, setProfiles] = useState([]);
  const [pending, setPending] = useState(null); // { fileId, dataUrl, name, variant }
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const [linking, setLinking] = useState(null); // bağlanacak skin
  const microsoft = accountId !== 'offline';

  useEffect(() => {
    window.haku?.profiles.list().then((res) => setProfiles(Array.isArray(res) ? res : (res?.profiles ?? [])));
  }, []);

  const act = async (name, fn) => {
    setBusy(name);
    setError(null);
    try {
      const res = await fn();
      if (res?.error) setError(res);
      else wardrobe.apply(res);
      return res;
    } finally {
      setBusy(null);
    }
  };

  const choose = async () => {
    setError(null);
    const res = await window.haku?.skins.choose({ title: t('accounts.skin.dialogTitle'), button: t('accounts.skin.dialogButton') });
    if (!res || res.canceled) return;
    if (res.error) return setError(res);
    setPending({ fileId: res.fileId, dataUrl: res.dataUrl, name: res.name.replace(/\.png$/i, '').slice(0, 32), variant: 'classic' });
  };

  const savePending = async () => {
    const res = await act('add', () => api().add(pending.fileId, pending.name, pending.variant));
    if (!res?.error) setPending(null);
  };

  const wear = async (item) => {
    setBusy(`wear-${item.id}`);
    setError(null);
    const res = await api().wear(accountId, item.id);
    setBusy(null);
    if (res?.error) setError(res);
    else onWorn?.();
  };

  const profileName = (id) => profiles.find((p) => p.id === id)?.name;
  const linkedTo = (itemId) =>
    Object.entries(wardrobe.bindings)
      .filter(([pid, iid]) => iid === itemId && pid !== DEFAULT_BINDING && profileName(pid))
      .map(([pid]) => profileName(pid));

  return (
    <div className="mt-6 border-t border-white/5 pt-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
            <Shirt className="size-4 text-cyan-300" />
            {t('wardrobe.title')}
          </h3>
          <p className="mt-0.5 text-xs text-zinc-500">{t(microsoft ? 'wardrobe.subtitle' : 'wardrobe.subtitleOffline')}</p>
        </div>
        <div className="flex shrink-0 gap-2">
          {microsoft && (
            <button type="button" onClick={() => act('current', () => api().saveCurrent(accountId, t('wardrobe.currentName')))} disabled={Boolean(busy)} className={SECONDARY_BUTTON}>
              {busy === 'current' ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}
              {t('wardrobe.saveCurrent')}
            </button>
          )}
          <button type="button" onClick={choose} disabled={Boolean(busy)} className={PRIMARY_BUTTON}>
            <Plus className="size-4" />
            {t('wardrobe.add')}
          </button>
        </div>
      </div>

      {error && <p className="mt-3 text-xs text-red-300">{accountErrorText(t, error)}</p>}

      {pending && (
        <div className="mt-4 flex items-center gap-4 rounded-xl border border-cyan-400/25 bg-cyan-400/[0.04] p-3">
          <SkinFront src={pending.dataUrl} variant={pending.variant} scale={3} className="shrink-0" label={pending.name} />
          <div className="min-w-0 flex-1 space-y-2">
            <input
              autoFocus
              value={pending.name}
              maxLength={32}
              onChange={(e) => setPending((p) => ({ ...p, name: e.target.value }))}
              onKeyDown={(e) => e.key === 'Enter' && pending.name.trim() && savePending()}
              placeholder={t('wardrobe.namePlaceholder')}
              aria-label={t('wardrobe.name')}
              className={INPUT_CLASS}
            />
            <VariantSwitch value={pending.variant} onChange={(v) => setPending((p) => ({ ...p, variant: v }))} />
          </div>
          <div className="flex shrink-0 flex-col gap-2">
            <button type="button" onClick={savePending} disabled={!pending.name.trim() || Boolean(busy)} className={PRIMARY_BUTTON}>
              {busy === 'add' ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />}
              {t('wardrobe.save')}
            </button>
            <button type="button" onClick={() => setPending(null)} className={SECONDARY_BUTTON}>
              <X className="size-4" />
              {t('common.cancel')}
            </button>
          </div>
        </div>
      )}

      {wardrobe.loaded && wardrobe.items.length === 0 && !pending ? (
        <p className="mt-4 rounded-xl border border-dashed border-white/10 px-4 py-6 text-center text-xs text-zinc-500">{t('wardrobe.empty')}</p>
      ) : (
        <ul className="mt-4 grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-3">
          {wardrobe.items.map((item) => (
            <WardrobeCard
              key={item.id}
              item={item}
              linked={linkedTo(item.id)}
              isDefault={wardrobe.bindings[DEFAULT_BINDING] === item.id}
              microsoft={microsoft}
              busy={busy}
              onWear={() => wear(item)}
              onRename={(name) => act(`rename-${item.id}`, () => api().update(item.id, { name }))}
              onVariant={(variant) => act(`variant-${item.id}`, () => api().update(item.id, { variant }))}
              onRemove={() => act(`remove-${item.id}`, () => api().remove(item.id))}
              onLink={() => setLinking(item)}
            />
          ))}
        </ul>
      )}

      {wardrobe.items.length > 0 && (
        <label className="mt-4 flex items-center gap-3 text-xs text-zinc-400">
          <Layers className="size-4 shrink-0 text-zinc-500" />
          <span className="shrink-0">{t('wardrobe.defaultLabel')}</span>
          <select
            value={wardrobe.bindings[DEFAULT_BINDING] ?? ''}
            onChange={(e) => act('default', () => api().bind(DEFAULT_BINDING, e.target.value || null))}
            className="min-w-0 flex-1 rounded-lg border border-white/10 bg-zinc-950/60 px-3 py-2 text-xs font-medium text-zinc-100 focus:border-cyan-400/50 focus:outline-none"
          >
            <option value="">{t('wardrobe.defaultNone')}</option>
            {wardrobe.items.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
      )}

      {linking && (
        <LinkDialog
          item={linking}
          items={wardrobe.items}
          profiles={profiles}
          bindings={wardrobe.bindings}
          onToggle={(profileId, on) => act('link', () => api().bind(profileId, on ? linking.id : null))}
          onClose={() => setLinking(null)}
        />
      )}
    </div>
  );
}

function VariantSwitch({ value, onChange, small = false }) {
  const { t } = useLanguage();
  return (
    <div role="radiogroup" aria-label={t('accounts.skin.model')} className="grid grid-cols-2 gap-1 rounded-lg bg-white/[0.03] p-1">
      {['classic', 'slim'].map((v) => (
        <button
          key={v}
          type="button"
          role="radio"
          aria-checked={value === v}
          onClick={() => value !== v && onChange(v)}
          className={`rounded-md ${small ? 'py-1 text-[10px]' : 'py-1.5 text-[11px]'} font-semibold transition-colors ${
            value === v ? 'bg-cyan-400/15 text-cyan-200' : 'text-zinc-500 hover:text-zinc-300'
          }`}
        >
          {t(`accounts.skin.variants.${v}`)}
        </button>
      ))}
    </div>
  );
}

function WardrobeCard({ item, linked, isDefault, microsoft, busy, onWear, onRename, onVariant, onRemove, onLink }) {
  const { t } = useLanguage();
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(item.name);
  const [armed, setArmed] = useState(false);
  useEffect(() => setName(item.name), [item.name]);
  useEffect(() => {
    if (!armed) return undefined;
    const timer = setTimeout(() => setArmed(false), 3000);
    return () => clearTimeout(timer);
  }, [armed]);

  const commit = () => {
    setRenaming(false);
    if (name.trim() && name.trim() !== item.name) onRename(name.trim());
    else setName(item.name);
  };
  const wearing = busy === `wear-${item.id}`;

  return (
    <li className="group flex flex-col rounded-xl border border-white/5 bg-white/[0.02] p-3">
      <div className="relative flex justify-center rounded-lg bg-gradient-to-b from-cyan-400/[0.06] to-transparent py-3">
        <SkinFront src={item.dataUrl} variant={item.variant} scale={3} label={item.name} />
        {isDefault && (
          <span className="absolute top-1.5 left-1.5 rounded bg-cyan-400/15 px-1.5 py-0.5 text-[9px] font-bold tracking-wide text-cyan-200 uppercase">
            {t('wardrobe.defaultBadge')}
          </span>
        )}
        <button
          type="button"
          onClick={() => (armed ? onRemove() : setArmed(true))}
          aria-label={armed ? t('wardrobe.confirmRemove') : t('wardrobe.remove')}
          title={armed ? t('wardrobe.confirmRemove') : t('wardrobe.remove')}
          className={`absolute top-1.5 right-1.5 flex size-7 items-center justify-center rounded-md transition-colors ${
            armed ? 'bg-red-400/20 text-red-200' : 'text-zinc-500 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 hover:text-red-300'
          }`}
        >
          <Trash2 className="size-3.5" />
        </button>
      </div>

      <div className="mt-2 flex min-w-0 items-center gap-1">
        {renaming ? (
          <input
            autoFocus
            value={name}
            maxLength={32}
            onChange={(e) => setName(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commit();
              if (e.key === 'Escape') {
                setName(item.name);
                setRenaming(false);
              }
            }}
            aria-label={t('wardrobe.name')}
            className="min-w-0 flex-1 rounded-md border border-cyan-400/40 bg-zinc-950/60 px-2 py-1 text-xs font-semibold text-zinc-100 focus:outline-none"
          />
        ) : (
          <>
            <p className="min-w-0 flex-1 truncate text-xs font-semibold text-zinc-100" title={item.name}>
              {item.name}
            </p>
            <button type="button" onClick={() => setRenaming(true)} aria-label={t('wardrobe.rename')} title={t('wardrobe.rename')} className="shrink-0 rounded p-1 text-zinc-500 hover:text-cyan-200">
              <Pencil className="size-3" />
            </button>
          </>
        )}
      </div>
      <div className="mt-1.5">
        <VariantSwitch small value={item.variant} onChange={onVariant} />
      </div>

      <button type="button" onClick={onLink} className="mt-2 flex min-w-0 items-center gap-1.5 text-left text-[11px] text-zinc-500 hover:text-cyan-200">
        <Link2 className="size-3 shrink-0" />
        <span className="truncate">{linked.length ? linked.join(', ') : t('wardrobe.linkProfiles')}</span>
      </button>

      {microsoft && (
        <button type="button" onClick={onWear} disabled={Boolean(busy)} className={`${SECONDARY_BUTTON} mt-2 justify-center py-1.5`}>
          {wearing ? <Loader2 className="size-3.5 animate-spin" /> : <Shirt className="size-3.5" />}
          {t('wardrobe.wear')}
        </button>
      )}
    </li>
  );
}

function LinkDialog({ item, items, profiles, bindings, onToggle, onClose }) {
  const { t } = useLanguage();
  const nameOf = (id) => items.find((i) => i.id === id)?.name;
  // Ayarlar sayfası kayar: pencere tamamen pencereye sabitlenir
  return createPortal(
    <div className="fixed inset-0 z-50">
    <Modal title={t('wardrobe.linkTitle', { name: item.name })} onClose={onClose}>
      <p className="text-xs text-zinc-500">{t('wardrobe.linkHint')}</p>
      {profiles.length === 0 ? (
        <p className="mt-4 text-sm text-zinc-500">{t('wardrobe.noProfiles')}</p>
      ) : (
        <ul className="mt-4 max-h-80 space-y-1 overflow-y-auto">
          {profiles.map((p) => {
            const current = bindings[p.id];
            const on = current === item.id;
            const other = current && !on ? nameOf(current) : null;
            return (
              <li key={p.id}>
                <label className="flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2 hover:bg-white/[0.03]">
                  <input type="checkbox" checked={on} onChange={(e) => onToggle(p.id, e.target.checked)} className="size-4 accent-cyan-400" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold text-zinc-100">{p.name}</span>
                    <span className="block truncate text-[11px] text-zinc-500">
                      {p.mcVersion}
                      {other && ` · ${t('wardrobe.currentlyLinked', { name: other })}`}
                    </span>
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      )}
      <div className="mt-5 flex justify-end">
        <button type="button" onClick={onClose} className={PRIMARY_BUTTON}>
          {t('wardrobe.done')}
        </button>
      </div>
    </Modal>
    </div>,
    document.body,
  );
}

/** Profil sayfası: bu profil başlatılınca giyilecek skin */
export function ProfileSkinPicker({ profileId }) {
  const { t } = useLanguage();
  const wardrobe = useWardrobe();
  const [busy, setBusy] = useState(false);
  const [microsoft, setMicrosoft] = useState(true);
  useEffect(() => {
    window.haku?.accounts.list().then((res) => res?.active && setMicrosoft(res.active !== 'offline'));
  }, []);
  if (!wardrobe.loaded) return null;
  const current = wardrobe.bindings[profileId] ?? '';
  const fallback = wardrobe.items.find((i) => i.id === wardrobe.bindings[DEFAULT_BINDING]);
  const shown = wardrobe.items.find((i) => i.id === current) ?? fallback;

  const change = async (id) => {
    setBusy(true);
    wardrobe.apply(await api()?.bind(profileId, id || null));
    setBusy(false);
  };

  return (
    <div className="mt-3 flex items-center gap-2.5">
      <span className="flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-md border border-white/10 bg-zinc-950/60">
        {shown ? <SkinFront src={shown.dataUrl} mode="head" scale={3} /> : <Shirt className="size-4 text-zinc-600" />}
      </span>
      <label className="flex min-w-0 items-center gap-2 text-[11px] text-zinc-500">
        <span className="shrink-0">{t('wardrobe.profileLabel')}</span>
        <select
          value={current}
          disabled={busy || wardrobe.items.length === 0}
          onChange={(e) => change(e.target.value)}
          className="min-w-0 rounded-md border border-white/10 bg-zinc-950/60 px-2 py-1 text-[11px] font-semibold text-zinc-100 focus:border-cyan-400/50 focus:outline-none disabled:opacity-60"
        >
          <option value="">{fallback ? t('wardrobe.profileDefault', { name: fallback.name }) : t('wardrobe.profileNone')}</option>
          {wardrobe.items.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>
      </label>
      {wardrobe.items.length === 0 ? (
        <span className="truncate text-[11px] text-zinc-600">{t('wardrobe.profileEmpty')}</span>
      ) : (
        !microsoft && (current || fallback) && <span className="truncate text-[11px] text-amber-200/70">{t('wardrobe.profileOffline')}</span>
      )}
    </div>
  );
}
