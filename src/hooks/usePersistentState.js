import { useEffect, useState } from 'react';

/**
 * localStorage'a kaydedilen state. Depolama erişilemezse sessizce
 * varsayılan değere düşer (ör. gizli mod, temizlenmiş veri).
 */
export default function usePersistentState(key, defaultValue) {
  const [value, setValue] = useState(() => {
    try {
      const raw = localStorage.getItem(key);
      return raw === null ? defaultValue : JSON.parse(raw);
    } catch {
      return defaultValue;
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      /* depolama yoksa yoksay */
    }
  }, [key, value]);

  return [value, setValue];
}
