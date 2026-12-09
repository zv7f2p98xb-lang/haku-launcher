import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import Banner from './Banner.jsx';
import { DEFAULT_BACKGROUND } from '../hooks/useLiveBackground.js';

/**
 * Tam ekran, sessiz, kesintisiz döngüdeki video arka plan.
 *
 * NEDEN İKİ <video>?
 * Chromium'da <video loop> sona gelince 0. saniyeye "seek" eder; çözücü sıfırlanır ve
 * ilk kare yeniden çözülür. Yüksek bit hızlı (ör. 4K) videolarda bu, döngü noktasında
 * ~150 ms'lik bir donma olarak görünür (file:// ile de aynı; protokolle ilgisi yok).
 *
 * Çözüm (double-buffer): İki eş video var. Biri oynarken diğeri 0. saniyede duraklatılmış
 * bekler. Aktif video sona yaklaşınca bekleyen video gizlice başlatılır ve ilk karesi ekrana
 * geldiği anda görünür yapılır; eskisi gizlenip arka planda başa sarılır. Böylece seek ve
 * başlatma gecikmesi ekranda hiç görünmez (ayrıntı: createSeamlessLoop). Bekleyen video
 * henüz hazır değilse `loop` özelliği yedek olarak normal döngüyü sürdürür.
 *
 * Yükleme zinciri: özel video → varsayılan video → CSS/SVG Banner.
 * `paused`: küçültme / oyun açıkken videoyu durdurur. `hidden`: Ana Sayfa dışındayken
 * gizler ve durdurur, ama bileşen mount'lu kalır (sekme değişince video yeniden yüklenmez).
 */
function LiveBackground({ src, paused = false, hidden = false, blur = 0, dim = 0 }) {
  const firstRef = useRef(null);
  const secondRef = useRef(null);
  const activeRef = useRef(null); // o an ekranda olan video elemanı
  const loopRef = useRef(null);
  const [failed, setFailed] = useState(() => new Set());

  const shouldPlay = !paused && !hidden;
  const shouldPlayRef = useRef(shouldPlay);
  shouldPlayRef.current = shouldPlay;

  // Kaynak değişince hata geçmişini sıfırla
  useEffect(() => setFailed(new Set()), [src]);

  const candidates = src === DEFAULT_BACKGROUND ? [src] : [src, DEFAULT_BACKGROUND];
  const activeSrc = candidates.find((c) => !failed.has(c));

  // İlk boyamadan önce: birinci video görünür, ikincisi gizli
  useLayoutEffect(() => {
    const [a, b] = [firstRef.current, secondRef.current];
    if (!a || !b) return;
    a.style.opacity = '1';
    b.style.opacity = '0';
    activeRef.current = a;
  }, [activeSrc]);

  // Döngü noktasında videoları değiştir
  useEffect(() => {
    const [a, b] = [firstRef.current, secondRef.current];
    if (!a || !b) return;

    const loop = createSeamlessLoop(a, b, activeRef, () => shouldPlayRef.current);
    loopRef.current = loop;
    return () => {
      loop.dispose();
      loopRef.current = null;
    };
  }, [activeSrc]);

  // Duraklat / devam ettir
  useEffect(() => {
    if (shouldPlay) loopRef.current?.resume();
    else loopRef.current?.pause();
  }, [shouldPlay, activeSrc]);

  // Bulanıklık 0 iken filtre hiç uygulanmaz (gereksiz GPU işi olmasın).
  // scale-105: blur kenarlarda oluşturduğu şeffaf/boş çerçeveyi kadrajın dışına iter.
  const blurStyle = blur > 0 ? { filter: `blur(${blur}px)` } : undefined;
  const dimStyle = { backgroundColor: `rgba(9, 12, 16, ${dim / 100})` };
  const onError = () => setFailed((prev) => new Set(prev).add(activeSrc));

  const videoProps = {
    src: activeSrc,
    loop: true, // yedek: değiştirme yapılamazsa normal döngü
    muted: true,
    playsInline: true,
    preload: 'auto',
    disablePictureInPicture: true,
    disableRemotePlayback: true,
    onError,
    style: blurStyle,
    className: 'absolute inset-0 size-full scale-105 object-cover',
  };

  return (
    <div
      className={`pointer-events-none absolute inset-0 z-0 overflow-hidden bg-[#090C10] ${hidden ? 'invisible' : ''}`}
      aria-hidden="true"
    >
      {activeSrc ? (
        <>
          {/* key yalnızca dosya yolu değişince değişir → yalnızca o zaman yeniden yüklenir */}
          <video key={`${activeSrc}#a`} ref={firstRef} autoPlay={shouldPlay} {...videoProps} />
          <video key={`${activeSrc}#b`} ref={secondRef} {...videoProps} />
        </>
      ) : (
        // Hiç video yüklenemezse CSS/SVG sahne; aynı efektler ona da uygulanır
        <div className="absolute inset-0 scale-105" style={blurStyle}>
          <Banner />
        </div>
      )}

      {/* Kullanıcı ayarlı düz karartma */}
      <div className="absolute inset-0 transition-colors duration-150" style={dimStyle} />

      {/* Yazıların okunması için yumuşak karanlık geçiş */}
      <div className="absolute inset-0 bg-gradient-to-r from-[#090C10]/85 via-[#090C10]/35 to-transparent" />
      <div className="absolute inset-0 bg-gradient-to-t from-[#090C10]/90 via-transparent to-[#090C10]/30" />
    </div>
  );
}

// Üst bileşen (App) her indirme adımında yeniden render olur; props değişmedikçe atla
export default memo(LiveBackground);

/**
 * İki video arasında kesintisiz geçişi yöneten, React'ten bağımsız küçük denetleyici.
 *
 * Akış: aktif video sona `lead` saniye kala, bekleyen video (0. saniyede duraklatılmış)
 * gizlice oynatılmaya başlanır. Bekleyen videonun İLK karesi ekrana geldiği anda görünürlük
 * değişir ve eski video durdurulup başa sarılır. `lead`, duraklatılmış bir videonun
 * play() sonrası ilk karesini vermesi için geçen süreye göre her turda yeniden ayarlanır.
 */
function createSeamlessLoop(a, b, activeRef, shouldPlay) {
  let disposed = false;
  let frameDuration = 1 / 30; // oynatırken ölçülür
  let lead = 0.12; // saniye; ilk turdan sonra ölçüme göre güncellenir
  let prerolling = false;

  const other = (v) => (v === a ? b : a);
  const isReady = (v) => v.readyState >= 2 && !v.seeking;

  const promote = (to, startedAt, now) => {
    const from = other(to);
    to.style.opacity = '1';
    from.style.opacity = '0';
    activeRef.current = to;
    prerolling = false;

    from.pause();
    from.currentTime = 0; // gizliyken başa sar: bir sonraki tur için hazır beklesin

    // Ön başlatma süresini öğren: bir dahaki tura tam zamanında hazır olsun
    const startup = (now - startedAt) / 1000;
    lead = Math.min(0.5, Math.max(0.05, startup + frameDuration));
    watch(to);
  };

  const preroll = (from) => {
    const to = other(from);
    if (!isReady(to)) return; // hazır değilse `loop` yedek olarak doğal döngüyü yapar
    prerolling = true;
    const startedAt = performance.now();
    to.requestVideoFrameCallback((now) => {
      if (disposed || !prerolling) return;
      promote(to, startedAt, now);
    });
    to.play().catch(() => {
      prerolling = false;
    });
  };

  const watch = (video) => {
    let lastMediaTime = null;
    const onFrame = (_now, meta) => {
      if (disposed || video !== activeRef.current) return;

      if (lastMediaTime !== null) {
        const delta = meta.mediaTime - lastMediaTime;
        if (delta > 0 && delta < 0.2) frameDuration = frameDuration * 0.8 + delta * 0.2;
      }
      lastMediaTime = meta.mediaTime;

      const nearEnd = Number.isFinite(video.duration) && meta.mediaTime + lead >= video.duration;
      if (nearEnd && !prerolling && shouldPlay()) preroll(video);

      video.requestVideoFrameCallback(onFrame);
    };
    video.requestVideoFrameCallback(onFrame);
  };

  watch(activeRef.current ?? a);

  return {
    pause() {
      // Ön başlatma sırasında duraklatılırsa bekleyeni de durdur ve başa al
      const standby = other(activeRef.current ?? a);
      if (prerolling) {
        prerolling = false;
        standby.currentTime = 0;
      }
      standby.pause();
      activeRef.current?.pause();
    },
    resume() {
      activeRef.current?.play().catch(() => {});
    },
    dispose() {
      disposed = true;
    },
  };
}
