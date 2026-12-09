import { forwardRef, useRef } from 'react';
import { Gamepad2, Loader2 } from 'lucide-react';
import VersionSelect from '../components/VersionSelect.jsx';
import ProgressBar from '../components/ProgressBar.jsx';
import GameAlert from '../components/GameAlert.jsx';
import { useLanguage } from '../i18n/LanguageContext.jsx';
import playSnow from '../assets/play-snow.webm';
import playButton from '../assets/play-button.png';

/** Main'deki aşamadan OYNA butonu durumuna */
function buttonStatus(phase, action) {
  if (phase === 'idle') return 'idle';
  if (phase === 'running') return 'running';
  if (action === 'repair') return 'repairing';
  if (phase === 'downloading') return 'downloading';
  if (phase === 'launching') return 'launching';
  return 'preparing';
}

const MB = 1024 * 1024;

export default function HomeView({
  version,
  onVersionChange,
  versions,
  game,
  onPlay,
  crash,
  onDismissAlert,
  onOpenSettings,
  onOpenConsole,
}) {
  const { t } = useLanguage();
  const { phase, action, busy, progress } = game;
  const status = buttonStatus(phase, action);
  // İlerleme alanı yalnızca indirme / hazırlık / başlatma sürerken; boştayken ve oyun açıkken hiç yok
  const showProgress = busy && phase !== 'running';

  const stage = progress?.stage ?? 'versionJson';
  let detail = null;
  if (progress?.total > 0) {
    detail =
      stage === 'jar'
        ? t('home.downloadSize', { done: Math.round(progress.current / MB), total: Math.round(progress.total / MB) })
        : t('home.fileCount', { done: progress.current, total: progress.total });
  }

  return (
    // Canlı video arka plan App seviyesinde (main'in en altında) sabit durur; burada yalnızca arayüz var
    <section className="relative h-full w-full overflow-hidden">
      {/* 3. katman: Haku başlığı, sürüm seçici ve OYNA butonu */}
      <div className="relative z-20 flex h-full flex-col justify-between p-8">
        {/* Başlık alanı */}
        <div className="px-4 pt-6">
          {/* Minecraft logosu tarzı 3D başlık: arkada blok derinliği, önde piksel buz dokulu yüz */}
          <h1 className="hero-logo text-8xl font-black">
            <span aria-hidden="true" className="hero-logo-depth">
              {t('app.heroTitle')}
            </span>
            <span className="hero-logo-face">{t('app.heroTitle')}</span>
          </h1>
          <p className="mt-4 max-w-xl text-sm leading-relaxed text-zinc-400">{t('home.tagline')}</p>
        </div>

        {/* Alt kontrol çubuğu */}
        <div>
          <GameAlert
            launchError={game.launchError}
            crash={crash}
            onDismiss={onDismissAlert}
            onOpenSettings={onOpenSettings}
            onOpenConsole={onOpenConsole}
          />

          <div className="glass flex items-end justify-between gap-6 rounded-2xl p-4 shadow-2xl shadow-black/40">
            <VersionSelect
              value={version}
              onChange={onVersionChange}
              versions={versions.versions}
              loading={versions.loading}
              disabled={busy}
            />

            {showProgress && (
              <div className="min-w-0 flex-1 pb-1">
                <ProgressBar
                  value={progress?.percent ?? null}
                  label={t(`home.stages.${stage}`)}
                  detail={detail}
                />
              </div>
            )}

            <PlayButton status={status} onClick={onPlay} disabled={!version} />
          </div>
        </div>
      </div>
    </section>
  );
}

// Buz görselinin kendi şekli: kar ve parlama dikdörtgen butona değil, buzun içine kırpılır
const ICE_MASK = {
  maskImage: `url(${playButton})`,
  maskSize: '100% 100%',
  WebkitMaskImage: `url(${playButton})`,
  WebkitMaskSize: '100% 100%',
};

/**
 * Yalnızca hover'da görünen, buton içinde kalan kar yağışı.
 * Yeşil perdeli kayıttan üretilmiş, saydam ve kesintisiz döngülü bir WebM.
 * Video yalnızca fare butondayken oynar; ayrılınca durur.
 */
const ButtonSnow = forwardRef(function ButtonSnow(_, ref) {
  return (
    <video
      ref={ref}
      src={playSnow}
      aria-hidden="true"
      muted
      loop
      playsInline
      preload="auto"
      disablePictureInPicture
      // Açık renk buz üstünde beyaz taneler kaybolmasın diye ince koyu bir kontur
      className="button-snow pointer-events-none absolute inset-0 size-full object-cover opacity-0 drop-shadow-[0_0_1px_rgb(8_51_68/0.9)] transition-opacity duration-300 group-hover:opacity-100 group-focus-visible:opacity-100"
    />
  );
});

/**
 * OYNA butonu: buz bloğu görseli. "PLAY" yazısı görselin içinde, iki dilde de aynı görünür;
 * ekran okuyucular için çevrilmiş metin aria-label'da.
 * İndirme / başlatma / oyun açıkken buton kilitlenir, görselin üstü buzlu bir katmanla
 * örtülür ve durum yazısı gösterilir.
 */
function PlayButton({ status, onClick, disabled }) {
  const { t } = useLanguage();
  const idle = status === 'idle';
  const label = t(`home.play.${status}`);
  const snowRef = useRef(null);

  const startSnow = () => {
    const video = snowRef.current;
    if (video?.paused) video.play().catch(() => {});
  };
  const stopSnow = () => snowRef.current?.pause();

  return (
    <button
      type="button"
      onClick={onClick}
      onMouseEnter={startSnow}
      onMouseLeave={stopSnow}
      onFocus={startSnow}
      onBlur={stopSnow}
      disabled={!idle || disabled}
      aria-label={label}
      aria-busy={!idle}
      title={idle ? label : undefined}
      className="group relative aspect-[563/168] h-16 shrink-0 rounded-xl transition-transform duration-200 outline-none hover:scale-[1.04] focus-visible:scale-[1.04] active:scale-[0.97] disabled:cursor-default disabled:hover:scale-100"
    >
      {/* Buz bloğu; parlaması şeklini takip etsin diye box-shadow yerine drop-shadow */}
      <img
        src={playButton}
        alt=""
        draggable={false}
        className="pointer-events-none absolute inset-0 size-full drop-shadow-[0_0_14px_rgb(34_211_238/0.45)] transition-[filter] duration-200 select-none group-hover:drop-shadow-[0_0_22px_rgb(34_211_238/0.75)] group-focus-visible:drop-shadow-[0_0_22px_rgb(34_211_238/0.75)]"
      />

      {/* Kar ve parlama buzun şekline kırpılır */}
      <span aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden" style={ICE_MASK}>
        {/* Kar yağışı: yalnızca buton tıklanabilirken (OYNA) */}
        {idle && <ButtonSnow ref={snowRef} />}

        {/* Parlama efekti */}
        <span className="absolute inset-0 -translate-x-full bg-gradient-to-r from-transparent via-white/45 to-transparent transition-transform duration-700 group-hover:translate-x-full group-disabled:hidden" />

        {/* Meşgulken: görseldeki PLAY yazısını buzlu bir katmanla ört */}
        {!idle && <span className="absolute inset-0 bg-sky-950/70 backdrop-blur-[3px]" />}
      </span>

      {!idle && (
        <span className="relative z-10 flex size-full items-center justify-center gap-2.5 text-sm font-black tracking-[0.2em] text-cyan-50 drop-shadow-[0_0_6px_rgb(34_211_238/0.6)]">
          {status === 'running' ? <Gamepad2 className="size-5" /> : <Loader2 className="size-5 animate-spin" />}
          {label}
        </span>
      )}
    </button>
  );
}
