---
trigger: glob
globs: "src/components/**, src/views/**, src/hooks/**, src/locales/**"
---

# Haku Arayüz Kuralları (`src/`)

- **Çeviri (i18n):** Sabit metin yazmak yerine `useLanguage()` (`t(...)`) kullan; yeni anahtarları `src/locales/en.json` içine ekle ve JSON geçerliliğini doğrula.
- **IPC Güvenliği:** Renderer doğrudan Node/Electron API çağırmaz; yalnızca `window.haku` (`electron/preload.js`) üzerinden konuşur.
- **Çökme Kartı (`CrashCard.jsx`):** `electron/game/crash.js` içindeki her yeni `id` için ikon ve çeviri anahtarı tanımlı olmalıdır.
- **Doğrulama:** Arayüz değişikliklerinden sonra `npm.cmd run build` ile Vite derlemesinin hatasız geçtiğini doğrula.
