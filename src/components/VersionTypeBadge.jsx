import { useLanguage } from '../i18n/LanguageContext.jsx';

const STYLES = {
  release: 'bg-white/5 text-zinc-400',
  snapshot: 'bg-amber-400/10 text-amber-300',
  old_beta: 'bg-violet-400/10 text-violet-300',
  old_alpha: 'bg-rose-400/10 text-rose-300',
};

/** Sürüm türü etiketi: Sürüm / Snapshot / Beta / Alpha */
export default function VersionTypeBadge({ type }) {
  const { t } = useLanguage();
  if (!type) return null;
  return (
    <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${STYLES[type] ?? STYLES.release}`}>
      {t(`common.versionTypes.${type}`)}
    </span>
  );
}
