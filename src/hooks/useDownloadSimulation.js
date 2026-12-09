import { useCallback, useEffect, useState } from 'react';

// Aşama adları çeviri anahtarıdır: home.stages.<key>
const STAGES = [
  { until: 15, key: 'manifest' },
  { until: 45, key: 'libraries' },
  { until: 85, key: 'assets' },
  { until: 100, key: 'verify' },
];

const TOTAL_MB = 412;

/**
 * GEÇİCİ: Gerçek indirme/başlatma kodu yazılana kadar ilerleme çubuğunu
 * göstermek için sahte bir indirme akışı. Durumlar: idle → downloading → ready → idle
 * App seviyesinde tutulur ki sekme değişince ilerleme kaybolmasın.
 */
export default function useDownloadSimulation() {
  const [status, setStatus] = useState('idle');
  const [progress, setProgress] = useState(0);

  // İndirme sürerken ilerlemeyi artır
  useEffect(() => {
    if (status !== 'downloading') return;
    const id = setInterval(() => {
      setProgress((p) => Math.min(100, p + Math.random() * 2.4 + 0.4));
    }, 80);
    return () => clearInterval(id);
  }, [status]);

  // %100 olunca "hazır" durumuna geç
  useEffect(() => {
    if (status === 'downloading' && progress >= 100) setStatus('ready');
  }, [status, progress]);

  // "Hazır" kısa süre görünsün, sonra başa dön
  useEffect(() => {
    if (status !== 'ready') return;
    const id = setTimeout(() => {
      setStatus('idle');
      setProgress(0);
    }, 2200);
    return () => clearTimeout(id);
  }, [status]);

  const start = useCallback(() => {
    setProgress(0);
    setStatus((s) => (s === 'idle' ? 'downloading' : s));
  }, []);

  const cancel = useCallback(() => {
    setStatus('idle');
    setProgress(0);
  }, []);

  const stage = STAGES.find((s) => progress < s.until) ?? STAGES[STAGES.length - 1];

  return {
    status,
    progress,
    stageKey: stage.key,
    downloadedMb: Math.round((progress / 100) * TOTAL_MB),
    totalMb: TOTAL_MB,
    start,
    cancel,
  };
}
