import { useCallback } from 'react';
import usePersistentState from './usePersistentState.js';

export const BG_BLUR = { min: 0, max: 20, step: 1, default: 0 }; // px
export const BG_DIM = { min: 0, max: 85, step: 1, default: 45 }; // %

const clamp = (value, { min, max, default: fallback }) => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback;
};

/**
 * Canlı arka planın bulanıklık (px) ve karartma (%) ayarları.
 * localStorage'da kalıcıdır; bozuk/aralık dışı değerler güvenli aralığa çekilir.
 */
export default function useBackgroundEffects() {
  const [rawBlur, setRawBlur] = usePersistentState('haku.bgBlur', BG_BLUR.default);
  const [rawDim, setRawDim] = usePersistentState('haku.bgDim', BG_DIM.default);

  const blur = clamp(rawBlur, BG_BLUR);
  const dim = clamp(rawDim, BG_DIM);

  const setBlur = useCallback((v) => setRawBlur(clamp(v, BG_BLUR)), [setRawBlur]);
  const setDim = useCallback((v) => setRawDim(clamp(v, BG_DIM)), [setRawDim]);
  const reset = useCallback(() => {
    setRawBlur(BG_BLUR.default);
    setRawDim(BG_DIM.default);
  }, [setRawBlur, setRawDim]);

  return {
    blur,
    dim,
    setBlur,
    setDim,
    reset,
    isDefault: blur === BG_BLUR.default && dim === BG_DIM.default,
  };
}
