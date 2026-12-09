import { createContext, Fragment, isValidElement, useCallback, useContext, useEffect, useMemo } from 'react';
import usePersistentState from '../hooks/usePersistentState.js';
import tr from '../locales/tr.json';
import en from '../locales/en.json';

export const LANGUAGES = [
  { code: 'tr', label: 'TR', name: 'Türkçe' },
  { code: 'en', label: 'EN', name: 'English' },
];

const DICTIONARIES = { tr, en };
const DEFAULT_LANGUAGE = 'tr';
const STORAGE_KEY = 'haku.language';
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

const LanguageContext = createContext(null);

export function LanguageProvider({ children }) {
  const [stored, setStored] = usePersistentState(STORAGE_KEY, DEFAULT_LANGUAGE);
  const language = stored in DICTIONARIES ? stored : DEFAULT_LANGUAGE;

  const setLanguage = useCallback(
    (code) => {
      if (code in DICTIONARIES) setStored(code);
    },
    [setStored],
  );

  // Ekran okuyucular ve tarayıcı için <html lang="..">
  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);

  const t = useCallback(
    (key, params) => {
      const template = lookup(DICTIONARIES[language], key) ?? lookup(DICTIONARIES[DEFAULT_LANGUAGE], key);
      if (template === undefined) {
        if (import.meta.env.DEV) console.warn(`[i18n] Eksik çeviri anahtarı: ${key}`);
        return key;
      }
      return interpolate(template, params);
    },
    [language],
  );

  const value = useMemo(() => ({ language, setLanguage, t }), [language, setLanguage, t]);
  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

/** { language, setLanguage, t } */
export function useLanguage() {
  const ctx = useContext(LanguageContext);
  if (!ctx) throw new Error('useLanguage, LanguageProvider içinde kullanılmalı.');
  return ctx;
}
