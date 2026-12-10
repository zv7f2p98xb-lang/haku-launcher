import { useEffect, useRef } from 'react';
import { SkinViewer as Viewer3D, WalkingAnimation } from 'skinview3d';

/**
 * Fareyle döndürülebilen, yürüyüş animasyonlu 3D oyuncu modeli.
 * skin / cape: data: URL (ya da null). variant: 'classic' | 'slim'.
 */
export default function SkinViewer({ skin, cape, variant = 'classic', width = 220, height = 300, label }) {
  const canvasRef = useRef(null);
  const viewerRef = useRef(null);

  // Görüntüleyici bir kez kurulur, bileşen kalkınca WebGL bağlamı serbest bırakılır
  useEffect(() => {
    const viewer = new Viewer3D({ canvas: canvasRef.current, width, height, zoom: 0.85, fov: 45 });
    viewer.animation = new WalkingAnimation();
    viewer.animation.speed = 0.6;
    viewer.controls.enableZoom = false;
    viewer.controls.enablePan = false;
    viewer.playerWrapper.rotation.y = -0.45;
    viewerRef.current = viewer;

    // Pencere arka plandayken boşuna çizim yapmasın
    const onVisibility = () => {
      viewer.renderPaused = document.hidden;
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      viewer.dispose();
      viewerRef.current = null;
    };
  }, [width, height]);

  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    const model = variant === 'slim' ? 'slim' : 'default';
    if (skin) viewer.loadSkin(skin, { model }).catch(() => viewer.loadSkin(null));
    else viewer.loadSkin(null);
  }, [skin, variant, width, height]);

  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    if (cape) viewer.loadCape(cape).catch(() => viewer.loadCape(null));
    else viewer.loadCape(null);
  }, [cape, width, height]);

  return <canvas ref={canvasRef} role="img" aria-label={label} className="cursor-grab active:cursor-grabbing" />;
}
