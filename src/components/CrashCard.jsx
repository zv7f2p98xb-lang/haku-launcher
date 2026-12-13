import { useState } from 'react';
import {
  Boxes,
  Check,
  ChevronDown,
  Coffee,
  Copy,
  Cpu,
  Download,
  FileSearch,
  Loader2,
  MemoryStick,
  MonitorX,
  PowerOff,
  Puzzle,
  Settings,
  TerminalSquare,
  Wrench,
  X,
} from 'lucide-react';
import { hasTranslation, useLanguage } from '../i18n/LanguageContext.jsx';
import { useJavaInstall } from '../hooks/useJavaInstall.js';

const ICONS = {
  outOfMemory: MemoryStick,
  heapReserve: MemoryStick,
  wrongJava: Coffee,
  legacyJava: Coffee,
  missingDependency: Puzzle,
  duplicateMod: Puzzle,
  mixinFailure: Puzzle,
  wrongModVersion: Puzzle,
  modCrash: Puzzle,
  graphicsDriver: MonitorX,
  nativeCrash: Cpu,
  corruptFiles: Wrench,
  configAccessDenied: Wrench,
};

const BUTTON = 'flex items-center gap-2 rounded-lg border border-white/10 px-3.5 py-1.5 text-xs font-semibold text-zinc-300 transition-colors hover:border-cyan-400/40 hover:text-cyan-200';
const PRIMARY = 'flex items-center gap-2 rounded-lg bg-cyan-400 px-3.5 py-1.5 text-xs font-bold text-zinc-950 transition-colors hover:bg-cyan-300';

/**
 * Oyun çökünce OYNA'nın üstünde çıkan çözüm kartı: neden + ne yapılmalı + ham log.
 * Analiz main'den çıkıştan kısa süre sonra gelir; o arada "inceleniyor" görünür.
 */
export default function CrashCard({ crash, analysis, onDismiss, onOpenSettings, onOpenConsole, onOpenProfile, onRepair }) {
  const { t } = useLanguage();
  const [showLog, setShowLog] = useState(false);
  const [copied, setCopied] = useState(null);
  const [disabledFiles, setDisabledFiles] = useState(() => new Set());
  const [disablingFile, setDisablingFile] = useState(null);
  const [disableError, setDisableError] = useState(false);
  const javaInstall = useJavaInstall();
  // Haku'nun taşınabilir Java'sını kurar; otomatik algılama bir sonraki OYNA'da onu seçer
  const installJava = async (major) => {
    const res = await javaInstall.install(major);
    if (res?.ok) onDismiss();
  };
  const javaLabel = (major) => {
    if (javaInstall.installing == null) return t('game.java.install', { required: major });
    return javaInstall.percent != null ? t('game.java.installingPercent', { required: major, percent: javaInstall.percent }) : t('game.java.installing', { required: major });
  };
  const javaBusy = javaInstall.installing != null;

  const reason = analysis?.reason ?? 'unknown';
  const key = (part) => `crash.reasons.${reason}.${part}`;
  const tr = (part, vars) => t(hasTranslation(key(part)) ? key(part) : `crash.reasons.unknown.${part}`, vars);
  const mods = analysis?.details?.mods ?? [];
  const modFiles = analysis?.details?.modFiles ?? [];
  const needs = analysis?.details?.needs ?? [];
  const requiredJava = analysis?.details?.requiredJava;
  const Icon = ICONS[reason] ?? FileSearch;

  const disableMod = async (file) => {
    setDisablingFile(file);
    setDisableError(false);
    try {
      const res = await window.haku?.crash.disableMod(file);
      if (res?.ok) {
        setDisabledFiles((prev) => new Set([...prev, file]));
      } else {
        setDisableError(true);
      }
    } finally {
      setDisablingFile(null);
    }
  };

  const copy = async (what) => {
    const res = await window.haku?.crash.copy(what);
    if (res?.ok) {
      setCopied(what);
      setTimeout(() => setCopied(null), 1800);
    }
  };

  const actions = [];
  if (analysis?.action === 'ram') {
    actions.push({ key: 'settings', icon: Settings, label: t('crash.actions.ram'), primary: true, onClick: () => onOpenSettings('ram') });
  } else if (analysis?.action === 'java8') {
    // Eski sürüm Java 9+ ile açıldı: doğrudan Ayarlar → Java bölümüne götür
    actions.push({ key: 'javaSettings', icon: Coffee, label: t('crash.actions.javaSettings'), primary: true, onClick: () => onOpenSettings('java') });
    actions.push({
      key: 'java',
      icon: Download,
      label: javaLabel(8),
      busy: javaBusy,
      onClick: () => installJava(8),
    });
  } else if (analysis?.action === 'java') {
    if (requiredJava) {
      actions.push({
        key: 'java',
        icon: Download,
        label: javaLabel(requiredJava),
        busy: javaBusy,
        primary: true,
        onClick: () => installJava(requiredJava),
      });
    }
    actions.push({ key: 'settings', icon: Settings, label: t('game.actions.openSettings'), onClick: () => onOpenSettings('java') });
  } else if (analysis?.action === 'mods' && crash.profileId) {
    actions.push({ key: 'profile', icon: Boxes, label: t('crash.actions.openProfile'), primary: true, onClick: () => onOpenProfile(crash.profileId) });
  } else if (analysis?.action === 'repair' && crash.versionId) {
    actions.push({ key: 'repair', icon: Wrench, label: t('crash.actions.repair'), primary: true, onClick: () => onRepair(crash.versionId) });
  }
  actions.push({ key: 'console', icon: TerminalSquare, label: t('game.actions.openConsole'), onClick: onOpenConsole });

  return (
    <div role="alert" className="glass animate-fade-in mb-3 rounded-2xl border-red-400/20 bg-red-950/30 p-4 shadow-2xl shadow-black/40">
      <div className="flex items-start gap-4">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-red-400/10 text-red-300">
          {analysis ? <Icon className="size-5" /> : <Loader2 className="size-5 animate-spin" />}
        </span>

        <div className="min-w-0 flex-1">
          <p className="text-[10px] font-semibold tracking-wider text-red-300/80 uppercase">
            {t('game.crash.title')} · {t('crash.exitCode', { code: crash.code ?? '?' })}
          </p>
          <p className="mt-0.5 text-sm font-semibold text-zinc-100">{analysis ? tr('title') : t('crash.analyzing')}</p>
          {analysis && (
            <p className="mt-1 text-xs leading-relaxed text-zinc-400">
              {tr('fix', { java: requiredJava ?? '?' })}
            </p>
          )}

          {/* Sorumlu modlar */}
          {(mods.length > 0 || needs.length > 0) && (
            <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px]">
              {mods.length > 0 && <span className="text-zinc-500">{t('crash.mods')}</span>}
              {mods.map((m) => (
                <span key={`m-${m}`} className="rounded-md bg-red-400/10 px-1.5 py-0.5 font-semibold text-red-200">
                  {m}
                </span>
              ))}
              {needs.length > 0 && <span className="ml-1 text-zinc-500">{t('crash.needs')}</span>}
              {needs.map((m) => (
                <span key={`n-${m}`} className="rounded-md bg-amber-400/10 px-1.5 py-0.5 font-semibold text-amber-200">
                  {m}
                </span>
              ))}
            </div>
          )}

          {analysis?.reason === 'unknown' && (analysis.description || analysis.exception) && (
            <p className="mt-1.5 truncate font-mono text-[11px] text-zinc-500" title={analysis.exception ?? analysis.description}>
              {analysis.description ?? analysis.exception}
            </p>
          )}

          {javaInstall.error && <p className="mt-2 text-[11px] text-red-300">{t('game.java.installFailed')}</p>}
          {disableError && <p className="mt-2 text-[11px] text-red-300">{t('crash.actions.disableModFailed')}</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            {modFiles.map(({ name, file }, idx) =>
              disabledFiles.has(file) ? (
                <span key={`df-${file}`} className="flex items-center gap-2 rounded-lg border border-emerald-400/20 bg-emerald-500/10 px-3.5 py-1.5 text-xs font-semibold text-emerald-300">
                  <Check className="size-3.5" />
                  {t('crash.actions.modDisabled', { mod: name })}
                </span>
              ) : (
                <button
                  key={`df-${file}`}
                  type="button"
                  onClick={() => disableMod(file)}
                  disabled={disablingFile !== null}
                  className={`${idx === 0 ? PRIMARY : BUTTON} disabled:cursor-wait disabled:opacity-70`}
                >
                  {disablingFile === file ? <Loader2 className="size-3.5 animate-spin" /> : <PowerOff className="size-3.5" />}
                  {disablingFile === file ? t('crash.actions.disablingMod') : t('crash.actions.disableMod', { mod: name })}
                </button>
              ),
            )}
            {actions.map(({ key: k, icon: ActionIcon, label, onClick, primary, busy }) => (
              <button key={k} type="button" onClick={onClick} disabled={busy} className={`${primary && modFiles.length === 0 ? PRIMARY : BUTTON} disabled:cursor-wait disabled:opacity-70`}>
                {busy ? <Loader2 className="size-3.5 animate-spin" /> : <ActionIcon className="size-3.5" />}
                {label}
              </button>
            ))}
            {analysis && (
              <button type="button" onClick={() => setShowLog((s) => !s)} aria-expanded={showLog} className={BUTTON}>
                <ChevronDown className={`size-3.5 transition-transform ${showLog ? 'rotate-180' : ''}`} />
                {showLog ? t('crash.hideLog') : t('crash.showLog')}
              </button>
            )}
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

      {showLog && analysis && (
        <div className="mt-3 rounded-xl border border-white/5 bg-[#090C10]/80">
          <div className="flex flex-wrap items-center gap-2 border-b border-white/5 px-3 py-2">
            <span className="mr-auto truncate text-[11px] text-zinc-500">
              {analysis.crashReport ? analysis.crashReport.name : t('crash.gameOutput')}
            </span>
            <button type="button" onClick={() => copy('log')} className={BUTTON.replace('py-1.5', 'py-1')}>
              {copied === 'log' ? <Check className="size-3.5 text-emerald-300" /> : <Copy className="size-3.5" />}
              {copied === 'log' ? t('crash.copied') : t('crash.copyLog')}
            </button>
            {analysis.crashReport && (
              <button type="button" onClick={() => copy('report')} className={BUTTON.replace('py-1.5', 'py-1')}>
                {copied === 'report' ? <Check className="size-3.5 text-emerald-300" /> : <Copy className="size-3.5" />}
                {copied === 'report' ? t('crash.copied') : t('crash.copyReport')}
              </button>
            )}
            {(analysis.crashReport || analysis.jvmReport) && (
              <button type="button" onClick={() => window.haku?.crash.openReport()} className={BUTTON.replace('py-1.5', 'py-1')}>
                <FileSearch className="size-3.5" />
                {t('crash.showReport')}
              </button>
            )}
          </div>
          <pre className="max-h-48 overflow-auto px-3 py-2 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-zinc-400 select-text">
            {(analysis.crashReport?.text || analysis.logTail || t('crash.noLog')).slice(-60000)}
          </pre>
        </div>
      )}
    </div>
  );
}
