# Haku Launcher — Proje Özeti ve Zorunlu Çalışma Kuralları

## Teknoloji Yığını ve Klasör Yapısı
- **Yığın:** Electron 33, React 18, Vite 5, Tailwind CSS v4, `minecraft-launcher-core`, `msmc`, `@supabase/supabase-js`.
- **`electron/main.js`, `electron/preload.js`:** Electron ana süreci ve IPC köprüsü.
- **`electron/game/`:** Minecraft başlatıcı, loader kurulumu (Fabric/Quilt/Forge/NeoForge), Java yönetimi, profil/mod/Modrinth, çökme analizi (`crash.js`).
- **`electron/social/`, `supabase/`, `src/voice/`:** Sosyal özellikler, oturum/topluluk ve sesli sohbet (WebRTC).
- **`src/`:** React arayüzü (`views/`, `components/`, `hooks/`, `locales/en.json`).
- **Doğrulama (Windows PowerShell):** `node --check <dosya>` ve `npm.cmd run build`.

## Zorunlu Verimlilik ve Limit Kuralları (Katı Uygulama)
Kullanıcı bu kurallardan herhangi birine uymazsa **koda geçmeden dur, uyar ve kullanıcıyı kurala uygun akışa yönlendir**:

1. **Dikey ve İzole Dilimler:** Çok parçalı, tek seferde dev isteklerde kod yazma; işi önce küçük, bağımsız, doğrulanabilir dilimlere böl ve onay al.
2. **Kritik Sistemlerde `/grill-me` + `/plan`:** Auth, hesap/oturum, mesajlaşma, sesli sohbet/WebRTC veya çekirdek başlatıcı mimarisi değişmeden önce `/grill-me` ve `/plan` ile kapsamı netleştir.
3. **İş Türüne Göre Model/Komut ve Haftalık Kota Hatırlatması:**
   - Çekirdek/kritik sistemler → `Orchestrator (Neon High + Hydrogen)` + `/grill-me` + `/plan` (`Carbon` yalnızca en kritik auth/güvenlik kararları ve denetim için).
   - Standart özellik/UI → `Orchestrator (Neon Medium + Hydrogen)` + `/plan`.
   - Zorlu bug / race condition / senkronizasyon → `/boost` (haftalık kotayı hızlı tüketir; yalnızca gerçekten zor vakalarda).
   - Salt-okunur sorgu / durum inceleme → `Hydrogen (Low/Medium)`.
   - Beyin fırtınası → Gemini Web; tek satırlık basit düzeltmeler → Tab Completion.
   - Haftalık tavanı korumak için gereksiz `High`/`Extra`, `/swarm`/`/teamwork` ve Orchestrator çalışırken araya mesaj atmaktan kaçın.
4. **Sıfır Gereksiz Tarama ve Rework:** Yalnızca ilgili modülü oku, modül kurallarını (`.agents/rules/`) dikkate al ve kapsam dışı dosyalara dokunma.
