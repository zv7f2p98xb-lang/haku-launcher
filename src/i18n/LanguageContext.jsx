import { createContext, Fragment, isValidElement, useCallback, useContext, useEffect, useMemo } from 'react';
import en from '../locales/en.json';

// Arayüz yalnızca İngilizce. Metinler yine de tek bir dosyada (locales/en.json) tutulur ve
// t() ile okunur; ileride dil eklemek gerekirse altyapı hazır.
const LANGUAGE = 'en';
const DICTIONARY = en;
const PLACEHOLDER = /\{\{(\w+)\}\}/g;

/** "a.b.c" yolunu sözlükte çözer. */
function lookup(dict, key) {
  const value = key.split('.').reduce((node, part) => (node == null ? undefined : node[part]), dict);
  return typeof value === 'string' ? value : undefined;
}

/**
 * {{param}} yer tutucularını doldurur.
 * Tüm parametreler düz değerse string döner; herhangi biri React öğesiyse
 * (ör. vurgulu bir <span>) React'in render edebileceği bir dizi döner.
 */
function interpolate(template, params) {
  if (!params) return template;

  const hasElements = Object.values(params).some(isValidElement);
  if (!hasElements) {
    return template.replace(PLACEHOLDER, (match, name) => (name in params ? String(params[name]) : match));
  }

  const parts = [];
  let last = 0;
  for (const match of template.matchAll(PLACEHOLDER)) {
    if (match.index > last) parts.push(template.slice(last, match.index));
    const name = match[1];
    parts.push(name in params ? params[name] : match[0]);
    last = match.index + match[0].length;
  }
  if (last < template.length) parts.push(template.slice(last));
  return parts.map((part, i) => <Fragment key={i}>{part}</Fragment>);
}

/** Çeviri anahtarı sözlükte var mı? (ör. main'den gelen hata kodları için yedek metin seçerken) */
export function hasTranslation(key) {
  return lookup(DICTIONARY, key) !== undefined;
}

const LanguageContext = createContext(null);

export function LanguageProvider({ children }) {
  // Ekran okuyucular ve tarayıcı için <html lang="..">; eski sürümden kalan dil tercihini temizle
  useEffect(() => {
    document.documentElement.lang = LANGUAGE;
    try {
      localStorage.removeItem('haku.language');
    } catch {
      /* depolama yoksa yoksay */
    }
  }, []);

  const t = useCallback((key, params) => {
    const template = lookup(DICTIONARY, key);
    if (template === undefined) {
      if (import.meta.env.DEV) console.warn(`[i18n] Missing translation key: ${key}`);
      return key;
    }
    return interpolate(template, params);
  }, []);

  const value = useMemo(() => ({ language: LANGUAGE, t }), [t]);
  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

/** { language, t } */
export function useLanguage() {
  const ctx = useContext(LanguageContext);
  if (!ctx) throw new Error('useLanguage must be used inside LanguageProvider.');
  return ctx;
}
