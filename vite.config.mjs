import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// Üretim derlemesine eklenen İçerik Güvenliği Politikası.
// Geliştirmede eklenmez, çünkü Vite/React HMR satır içi script kullanır.
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "media-src 'self' haku-media:",
].join('; ');

const cspPlugin = {
  name: 'haku-csp',
  apply: 'build',
  transformIndexHtml: () => [
    { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: CSP }, injectTo: 'head-prepend' },
  ],
};

export default defineConfig({
  plugins: [react(), tailwindcss(), cspPlugin],
  // Üretimde dosyalar file:// üzerinden yüklendiği için göreli yollar gerekli
  base: './',
  server: {
    port: 5173,
    strictPort: true,
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
});
