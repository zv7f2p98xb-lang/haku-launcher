export default function ProgressBar({ value, label, detail }) {
  const pct = Math.max(0, Math.min(100, value));

  return (
    <div className="w-full">
      <div className="mb-2 flex items-baseline justify-between gap-4 text-xs">
        <span className="truncate font-medium text-zinc-300">{label}</span>
        <span className="shrink-0 tabular-nums text-zinc-500">
          {detail && <span className="mr-2">{detail}</span>}
          <span className="font-semibold text-cyan-300">{Math.floor(pct)}%</span>
        </span>
      </div>
      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.floor(pct)}
        className="relative h-2 overflow-hidden rounded-full bg-white/[0.06]"
      >
        <div
          className="relative h-full overflow-hidden rounded-full bg-gradient-to-r from-cyan-500 to-cyan-300 shadow-[0_0_14px_rgb(34_211_238/0.6)] transition-[width] duration-200 ease-out"
          style={{ width: `${pct}%` }}
        >
          <div className="animate-shimmer absolute inset-0 bg-gradient-to-r from-transparent via-white/40 to-transparent" />
        </div>
      </div>
    </div>
  );
}
