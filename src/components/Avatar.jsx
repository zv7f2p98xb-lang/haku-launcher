import { useState } from 'react';

/** Profil fotoğrafı; yoksa ya da yüklenemezse ilk harften buz temalı avatar */
export default function Avatar({ name, url, size = 'md' }) {
  const letter = (name ?? '?').charAt(0).toUpperCase();
  const dims = size === 'lg' ? 'size-12 text-lg' : size === 'sm' ? 'size-7 text-xs' : size === 'xs' ? 'size-5 text-[10px]' : 'size-9 text-sm';
  const [failed, setFailed] = useState(null);
  if (url && failed !== url) {
    return (
      <img
        src={url}
        alt=""
        aria-hidden
        draggable={false}
        onError={() => setFailed(url)}
        className={`shrink-0 rounded-full object-cover ring-1 ring-sky-300/30 ${dims}`}
      />
    );
  }
  return (
    <span
      aria-hidden
      className={`flex shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-sky-300/30 to-cyan-500/20 font-bold text-cyan-100 ring-1 ring-sky-300/30 shadow-[inset_0_1px_0_rgb(255_255_255/0.15)] ${dims}`}
    >
      {letter}
    </span>
  );
}
