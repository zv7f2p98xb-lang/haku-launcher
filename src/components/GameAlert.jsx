import { CircleAlert, Coffee, Download, Loader2, Settings, TerminalSquare, X } from 'lucide-react';
import { hasTranslation, useLanguage } from '../i18n/LanguageContext.jsx';
import CrashCard from './CrashCard.jsx';
import { useJavaInstall } from '../hooks/useJavaInstall.js';

/**
 * OYNA'nın üstünde çıkan uyarı kartı: Java sorunu, geçersiz kullanıcı adı,
 * başlatma hatası veya oyunun çökmesi.
 */
export default function GameAlert({ launchError, crash, crashAnalysis, onDismiss, onOpenSettings, onOpenConsole, onOpenProfile, onRepair, onRetry }) {
  const { t } = useLanguage();
  const javaInstall = useJavaInstall();
  if (!launchError && !crash) return null;
  // Çökme: analizli çözüm kartı
  if (crash && !launchError) {
    return (
      <CrashCard
        crash={crash}
        analysis={crashAnalysis}
        onDismiss={onDismiss}
        onOpenSettings={onOpenSettings}
        onOpenConsole={onOpenConsole}
        onOpenProfile={onOpenProfile}
        onRepair={onRepair}
      />
    );
  }

  let icon = CircleAlert;
  let title;
  let body;
  const actions = [];

  if (crash) {
    title = t('game.crash.title');
    body = t('game.crash.body', { code: crash.code ?? '?' });
    actions.push({ key: 'console', icon: TerminalSquare, label: t('game.actions.openConsole'), onClick: onOpenConsole });
  } else if (launchError.error === 'java') {
    // Ayrıntı eksik gelse bile kart çizilsin; aksi hâlde tüm arayüz çöker
    const { reason = 'notFound', required = '?', java, downloadFailed } = launchError.java ?? {};
    icon = Coffee;
    title = t('game.java.title', { required });
    body = t(`game.java.reasons.${reason}`, { required, found: java?.major ?? '?' });
    if (downloadFailed) body = `${t('game.java.downloadFailed')} ${body}`;
    const failed = javaInstall.error;
    if (failed) body = t('game.java.installFailed');
    // customInvalid: kullanıcının seçtiği yol bozuk; kurulum yine de yapılabilir ama önce Ayarlar
    if (Number.isInteger(required)) {
      const busy = javaInstall.installing != null;
      actions.push({
        key: 'install',
        icon: busy ? Loader2 : Download,
        spin: busy,
        disabled: busy,
        label: busy
          ? javaInstall.percent != null
            ? t('game.java.installingPercent', { required, percent: javaInstall.percent })
            : t('game.java.installing', { required })
          : t('game.java.install', { required }),
        primary: reason !== 'customInvalid',
        onClick: async () => {
          const res = await javaInstall.install(required);
          if (res?.ok) {
            onDismiss();
            // Elle seçilmiş Java bozuksa yeni kurulan otomatik kullanılmaz; o durumda kullanıcı Ayarlar'dan döner
            if (reason !== 'customInvalid') onRetry?.();
          }
        },
      });
    }
    actions.push({ key: 'settings', icon: Settings, label: t('game.actions.openSettings'), onClick: () => onOpenSettings('java') });
  } else if (launchError.error === 'invalidUsername') {
    title = t('game.errors.invalidUsername');
    body = t(`settings.username.errors.${launchError.detail ?? 'empty'}`);
    actions.push({ key: 'settings', icon: Settings, label: t('game.actions.openSettings'), primary: true, onClick: () => onOpenSettings('accounts') });
  } else {
    title = t('game.errors.title');
    const key = `game.errors.${launchError.error}`;
    body = t(hasTranslation(key) ? key : 'game.errors.unknown');
    // Microsoft oturumu bittiyse hesaplar Ayarlar'da
    if (launchError.error === 'accountExpired' || launchError.error === 'accountNotFound') {
      actions.push({ key: 'settings', icon: Settings, label: t('game.actions.openSettings'), primary: true, onClick: () => onOpenSettings('accounts') });
    }
    actions.push({ key: 'console', icon: TerminalSquare, label: t('game.actions.openConsole'), onClick: onOpenConsole });
  }

  const Icon = icon;
  const detail = !crash && launchError.error !== 'java' && launchError.error !== 'invalidUsername' ? launchError.detail : null;

  return (
    <div
      role="alert"
      className="glass animate-fade-in mb-3 flex items-start gap-4 rounded-2xl border-red-400/20 bg-red-950/30 p-4 shadow-2xl shadow-black/40"
    >
      <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-red-400/10 text-red-300">
        <Icon className="size-5" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-zinc-100">{title}</p>
        <p className="mt-0.5 text-xs leading-relaxed text-zinc-400">{body}</p>
        {detail && (
          <p className="mt-1 truncate font-mono text-[11px] text-zinc-500" title={detail}>
            {detail}
          </p>
        )}
        <div className="mt-3 flex flex-wrap gap-2">
          {actions.map(({ key, icon: ActionIcon, label, onClick, primary, disabled, spin }) => (
            <button
              key={key}
              type="button"
              onClick={onClick}
              disabled={disabled}
              className={
                primary
                  ? 'flex items-center gap-2 rounded-lg bg-cyan-400 px-3.5 py-1.5 text-xs font-bold text-zinc-950 transition-colors hover:bg-cyan-300 disabled:cursor-wait disabled:opacity-70'
                  : 'flex items-center gap-2 rounded-lg border border-white/10 px-3.5 py-1.5 text-xs font-semibold text-zinc-300 transition-colors hover:border-cyan-400/40 hover:text-cyan-200 disabled:cursor-wait disabled:opacity-70'
              }
            >
              <ActionIcon className={`size-3.5 ${spin ? 'animate-spin' : ''}`} />
              {label}
            </button>
          ))}
        </div>
      </div>
      <button
        type="button"
        onClick={onDismiss}
        aria-label={t('game.actions.dismiss')}
        className="rounded-lg p-1 text-zinc-500 transition-colors hover:bg-white/5 hover:text-zinc-200"
      >
        <X className="size-4" />
      </button>
    </div>
  );
}
