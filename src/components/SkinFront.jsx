import { useEffect, useRef } from 'react';

// Minecraft skin dokusundan önden 2D görünüm (ya da yalnızca kafa). Dolap kartları için hafif; three.js gerekmez.
// Parçalar: [kaynak x, y, genişlik, yükseklik, hedef x, y]; hedef ızgara 16x32 piksel
const FRONT = (slim, legacy) => {
  const arm = slim ? 3 : 4;
  const base = [
    [8, 8, 8, 8, 4, 0], // kafa
    [20, 20, 8, 12, 4, 8], // gövde
    [44, 20, arm, 12, 4 - arm, 8], // sağ kol (ekranda solda)
    [4, 20, 4, 12, 4, 20], // sağ bacak
  ];
  // Eski 64x32 skinlerde sol kol/bacak yok: sağdakiler aynalanır
  const left = legacy
    ? [
        [44, 20, arm, 12, 12, 8, true],
        [4, 20, 4, 12, 8, 20, true],
      ]
    : [
        [36, 52, arm, 12, 12, 8],
        [20, 52, 4, 12, 8, 20],
      ];
  const overlay = legacy
    ? [[40, 8, 8, 8, 4, 0]]
    : [
        [40, 8, 8, 8, 4, 0],
        [20, 36, 8, 12, 4, 8],
        [44, 36, arm, 12, 4 - arm, 8],
        [52, 52, arm, 12, 12, 8],
        [4, 36, 4, 12, 4, 20],
        [4, 52, 4, 12, 8, 20],
      ];
  return [...base, ...left, ...overlay];
};

const HEAD = [
  [8, 8, 8, 8, 0, 0],
  [40, 8, 8, 8, 0, 0],
];

/** mode: 'front' (16x32 ızgara) | 'head' (8x8) */
export default function SkinFront({ src, variant = 'classic', mode = 'front', scale = 4, className = '', label }) {
  const ref = useRef(null);
  const w = mode === 'head' ? 8 : 16;
  const h = mode === 'head' ? 8 : 32;

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!ctx) return undefined;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!src) return undefined;
    let alive = true;
    const img = new Image();
    img.onload = () => {
      if (!alive) return;
      ctx.imageSmoothingEnabled = false;
      const legacy = img.height === 32;
      const parts = mode === 'head' ? HEAD : FRONT(variant === 'slim', legacy);
      for (const [sx, sy, sw, sh, dx, dy, mirror] of parts) {
        if (mirror) {
          ctx.save();
          ctx.translate((dx + sw) * scale, 0);
          ctx.scale(-1, 1);
          ctx.drawImage(img, sx, sy, sw, sh, 0, dy * scale, sw * scale, sh * scale);
          ctx.restore();
        } else {
          ctx.drawImage(img, sx, sy, sw, sh, dx * scale, dy * scale, sw * scale, sh * scale);
        }
      }
    };
    img.src = src;
    return () => {
      alive = false;
    };
  }, [src, variant, mode, scale]);

  return (
    <canvas
      ref={ref}
      width={w * scale}
      height={h * scale}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={className}
      style={{ imageRendering: 'pixelated' }}
    />
  );
}
