// Görselsiz, tamamen CSS/SVG ile çizilmiş karlı dağ arka planı.
const FLAKES = Array.from({ length: 40 }, (_, i) => ({
  left: (i * 37) % 100,
  size: 1 + ((i * 7) % 3),
  duration: 9 + ((i * 13) % 12),
  delay: -((i * 17) % 20),
  opacity: 0.25 + ((i * 11) % 6) / 10,
}));

export default function Banner() {
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
      {/* Gökyüzü */}
      <div className="absolute inset-0 bg-gradient-to-b from-slate-900 via-slate-950 to-zinc-950" />

      {/* Kuzey ışıkları */}
      <div className="absolute -top-40 left-1/4 h-[420px] w-[620px] rounded-full bg-cyan-400/20 blur-[120px]" />
      <div className="absolute -top-24 right-0 h-[320px] w-[420px] rounded-full bg-sky-500/15 blur-[110px]" />
      <div className="absolute top-24 -left-20 h-[260px] w-[360px] rounded-full bg-teal-400/10 blur-[100px]" />

      {/* Dağlar */}
      <svg
        className="absolute inset-x-0 bottom-0 h-[70%] w-full"
        viewBox="0 0 1200 500"
        preserveAspectRatio="xMidYMax slice"
      >
        <defs>
          <linearGradient id="mt-far" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#1e293b" />
            <stop offset="100%" stopColor="#0f172a" />
          </linearGradient>
          <linearGradient id="mt-near" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#111827" />
            <stop offset="100%" stopColor="#09090b" />
          </linearGradient>
          <linearGradient id="snow" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#e0f7ff" stopOpacity="0.9" />
            <stop offset="100%" stopColor="#67e8f9" stopOpacity="0.15" />
          </linearGradient>
        </defs>

        {/* Uzak sıra */}
        <path
          d="M0 330 L120 220 L210 280 L340 140 L450 250 L560 170 L690 290 L820 120 L960 260 L1080 190 L1200 270 L1200 500 L0 500 Z"
          fill="url(#mt-far)"
          opacity="0.9"
        />
        {/* Uzak sıradaki kar tepeleri */}
        <path d="M340 140 L310 175 L330 170 L345 185 L362 165 L380 172 Z" fill="url(#snow)" opacity="0.7" />
        <path d="M820 120 L785 162 L808 155 L822 172 L840 150 L860 160 Z" fill="url(#snow)" opacity="0.7" />
        <path d="M560 170 L538 196 L556 192 L568 204 L582 188 Z" fill="url(#snow)" opacity="0.5" />

        {/* Yakın sıra */}
        <path
          d="M0 420 L90 360 L180 400 L300 300 L410 390 L520 330 L640 410 L760 320 L880 400 L1000 340 L1110 395 L1200 360 L1200 500 L0 500 Z"
          fill="url(#mt-near)"
        />
        <path d="M300 300 L272 330 L292 326 L304 340 L320 322 L334 330 Z" fill="url(#snow)" opacity="0.6" />
        <path d="M760 320 L734 348 L752 344 L764 356 L780 340 L792 346 Z" fill="url(#snow)" opacity="0.6" />
      </svg>

      {/* Kar taneleri */}
      {FLAKES.map((f, i) => (
        <span
          key={i}
          className="animate-snow absolute top-0 rounded-full bg-cyan-50"
          style={{
            left: `${f.left}%`,
            width: f.size,
            height: f.size,
            opacity: f.opacity,
            animationDuration: `${f.duration}s`,
            animationDelay: `${f.delay}s`,
          }}
        />
      ))}

      {/* Alt kısımdaki kontrollerin okunması için karartma */}
      <div className="absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-zinc-950 via-zinc-950/70 to-transparent" />
    </div>
  );
}
