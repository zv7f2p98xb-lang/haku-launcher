import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// Üretim derlemesine eklenen İçerik Güvenliği Politikası.
// Geliştirmede eklenmez, çünkü Vite/React HMR satır içi script kullanır.
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  // Modrinth mağazasındaki proje simgeleri + Haku hesabı profil fotoğrafları (Supabase Storage)
  "img-src 'self' data: haku-media: https://cdn.modrinth.com https://mtjrdlityjtvbkrbcqvn.supabase.co",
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
    // Paketleme çıktısı (electron-builder) izlenmesin: kilitli .exe dosyaları Vite'ı çökertiyor
    watch: { ignored: ['**/release/**', '**/build/**'] },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
});
