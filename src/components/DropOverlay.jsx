import { PackagePlus } from 'lucide-react';
import { useLanguage } from '../i18n/LanguageContext.jsx';

/** Pencereye dosya sürüklenirken görünen bırakma alanı */
export default function DropOverlay() {
  const { t } = useLanguage();
  return (
    <div className="animate-fade-in pointer-events-none absolute inset-0 z-50 flex items-center justify-center bg-zinc-950/70 p-8 backdrop-blur-sm">
      <div className="flex h-full w-full flex-col items-center justify-center gap-3 rounded-3xl border-2 border-dashed border-cyan-400/50 bg-cyan-400/[0.04]">
        <PackagePlus className="size-12 text-cyan-300" />
        <p className="text-lg font-bold text-zinc-100">{t('profiles.import.dropTitle')}</p>
        <p className="text-sm text-zinc-400">{t('profiles.import.dropBody')}</p>
      </div>
    </div>
  );
}
