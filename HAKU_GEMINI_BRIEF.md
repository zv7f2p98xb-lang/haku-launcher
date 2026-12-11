# Haku Launcher — Gemini için proje özeti (prompt hazırlamadan önce oku)

> Bu dosya, Claude'a gönderilecek promptları hazırlayan Gemini için yazıldı. Amaç: promptlarda
> **tahmin yerine gerçek dosya adı, gerçek ayar anahtarı ve gerçek davranış** kullanılması.
> Son doğrulama: 2026-12-10 (kod tarandı; ses sistemi eklendikten sonra güncellendi). Bir şey burada yoksa "varsay" değil, "önce incele" de.

---

## 1. Promptlarda en sık yapılan yanlış varsayımlar (bunları yazma)

| Yanlış varsayım | Gerçek durum |
|---|---|
| "Dil/locale sistemi kaldırıldı, metinleri doğrudan yaz." | Arayüz **yalnızca İngilizce**, ama sistem **duruyor**: tüm metinler `src/locales/en.json`'da, bileşenler `t('anahtar')` ile okur (`src/i18n/LanguageContext.jsx`, ~25 dosya kullanır). Yeni metin = `en.json`'a İngilizce anahtar. Ayrı çeviri dosyası (`tr.json` vb.) **yok, açılmaz**. |
| "Proje TypeScript ise `.ts` yap." | Proje **saf JavaScript** (`.js` / `.jsx`). TypeScript yok. |
| "`src/utils/` klasörüne koy." | `src/utils/` **yok**. Mevcut klasörler: `src/components`, `src/hooks`, `src/views`, `src/i18n`, `src/locales`, `src/assets`, `src/audio`. Yeni klasör açılabilir ama bilerek iste. |
| "Bildirim (toast/notification) sistemine bağla." | **Toast / bildirim sistemi yok.** Uyarılar ana sayfada OYNA'nın üstünde kart olarak çıkar (`GameAlert.jsx` → `CrashCard.jsx`). |
| "İndirme bitti olayı." | Ayrı bir "download complete" olayı **yok**. Oyun durumu aşamalarla akar: `idle → preparing → verifying → downloading → launching → running → idle` (`useGame` hook'u, `window.haku.game.onStateChange`). |
| "`haku-settings.json`'a alan ekle" (tek satırla) | Ana süreç ayarları **beyaz listeyle** temizler: yeni alan **3 yerde** tanımlanmazsa sessizce silinir (bkz. §4). |
| "Appearance kartı" | Böyle bir kart **yok**. Ayarlar kartları §5'te. |
| "Kullanıcının bilgisayarında Java var." | **Java yok.** Oyun açılışı gerçek ortamda test edilemiyor; Java gerektiren her akış "Java 17/8 gerekli" kartıyla biter. |
| "framer-motion / howler / zustand vb. kullan." | Bu paketler **yüklü değil**. Kütüphane eklemek gerekiyorsa açıkça iste ve nedenini yaz. |

---

## 2. Teknoloji ve çalıştırma

- **Electron 33** (ana süreç CommonJS: `electron/`) + **Vite 5** + **React 18** + **Tailwind CSS v4** (`@tailwindcss/vite`, `@theme` / `@utility` ile `src/index.css`'te).
- İkonlar: `lucide-react`. 3D skin: `skinview3d`. Oyun başlatma: `minecraft-launcher-core` (MCLC). Microsoft girişi: `msmc`. Zip: `adm-zip`, `archiver`.
- Komutlar (Windows, PowerShell): `npm.cmd run dev` (Vite :5173 + Electron), `npm.cmd run build`, `npm.cmd run dist` (NSIS kurulum dosyası → `release/`, imzasız).
- **Kurulu sürüm** (`%LOCALAPPDATA%\Programs\Haku Launcher`) açıkken geliştirme sürümü açılmaz (tek-örnek kilidi).
- Git: son commit `2ddeb12`; sonrasındaki büyük iş (modlar, hesaplar, Quick Join, kütüphane, son düzeltmeler) **commit edilmemiş** çalışma ağacında. Claude commit'ten önce sorar, push yapmaz.

## 3. Güvenlik kısıtları (prompt bunları çiğneyen bir şey istememeli)

- Renderer sandbox'lı: `contextIsolation`, `nodeIntegration` kapalı. Renderer yalnızca `window.haku.*` API'sini kullanır (`electron/preload.js`). Node/fs/ağ işi **ana süreçte** yapılır ve IPC ile açılır; her IPC handler `trustedWindow` korumalı ve girdi doğrular.
- Üretim CSP'si (`vite.config.mjs`):
  `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: haku-media: https://cdn.modrinth.com; media-src 'self' haku-media:`
  → renderer'dan internete `fetch` yok, uzak script/font yok, `eval` yok, `blob:` worker yok.
  Web Audio API (osilatör/gürültü üretimi), Canvas, CSS animasyon **serbest**; ses **dosyası** eklenecekse `src/assets` içine konmalı.
- `haku-media://` özel protokolü: canlı arka plan videosu (Range/206 destekli) ve ekran görüntüleri.

## 4. Ayarlar ve kalıcılık — nerede ne tutuluyor

### `%APPDATA%\Haku Launcher\haku-settings.json` (ana süreç, `electron/settings-store.js`)
Üst seviye anahtarlar (şu an dosyada): `background`, `game`, `servers` (+ kullanıldıkça `profiles`, `accounts`, `offlineSkin`, `playtime`).

`game` anahtarının **tam şeması** (`electron/game/game-settings.js` → `DEFAULTS`):
```
username: ''            ramMb: 4096 (1024 – bilgisayarın izin verdiği üst sınır; bkz. not)     javaPath: '' (boş = otomatik)
jvmArgs: ''             resolution: { width: 854, height: 480, fullscreen: false }
isolateVersions: false  showSnapshots: false          showOldVersions: false
launcherBehavior: 'minimize'  ('keep' | 'minimize' | 'hide' | 'close')
showConsole: false      lowPowerMode: false
uiSounds: true          uiSoundVolume: 50 (0–100)
```
**RAM notu:** Üst sınır sabit değil: `systemMemory()` = toplam RAM − Windows payı (≤8 GB: 2, ≤16 GB: 3, üstü: 4), tam GB, en az 2.
Bu bilgisayarda (15,7 GB) en fazla **12 GB**. Kaydırıcı 2 GB'tan bu sınıra kadar; fazla kayıtlı değer otomatik düşürülüp uyarı gösterilir.
`game:getSettings` → `{ settings, gameDir, memory: { totalMb, maxMb }, ramAdjusted }`.

**Yeni bir `game` ayarı eklemek için 3 yer güncellenmeli:**
1. `electron/game/game-settings.js` → `DEFAULTS`
2. Aynı dosyada `sanitize()` → alanın doğrulanması (yoksa kayıtta silinir)
3. `src/hooks/useGameSettings.js` → `GAME_DEFAULTS` (renderer'daki ayna)

Arayüzde okuma/yazma: `SettingsView` içinde `gameSettings.settings.<alan>` ve `gameSettings.update({ alan: değer })` (300 ms gecikmeli toplu kayıt).

### `localStorage` (yalnızca renderer, cihaz-yerel)
`haku.version` (seçili sürüm), `haku.profile` (seçili profil), `haku.bgBlur`, `haku.bgDim` (arka plan efektleri). Görsel/tercih ayarları için de kullanılabilir; ama "haku-settings.json'a kaydet" deniyorsa §4'teki 3 adım gerekir.

### Diğer dosyalar
`userData/haku-accounts.dat` (Microsoft token'ları, `safeStorage` ile şifreli), oyun klasörü `%APPDATA%\.haku-launcher`.

## 5. Arayüz haritası

- **Sekmeler** (`src/components/Sidebar.jsx` → `TABS`): `home`, `versions`, `profiles`, `library`, `settings`; en altta oyun konsolu butonu. Sekme değişimi `App.jsx`'te `setTab` ile; Sidebar `onChange(id)` çağırır.
- **Görünümler** (`src/views/`):
  - `HomeView.jsx` — HAKU 3D logo, slogan, sağ üstte **Quick Join** sunucu paneli (`QuickJoin.jsx`), altta cam çubuk: `VersionSelect` + ilerleme çubuğu + **PLAY** butonu (`PlayButton`, aynı dosyada). Uyarı kartları (`GameAlert`) OYNA'nın üstünde.
  - `VersionsView.jsx` — sürüm listesi, kart tıklanınca `onVersionChange(id)`, oynat butonu.
  - `ProfilesView.jsx` — profiller (vanilla/Fabric/Quilt/Forge/NeoForge), mod mağazası (`ModStore.jsx`, Modrinth), FPS paketi.
  - `LibraryView.jsx` — ekran görüntüsü galerisi (`ScreenshotGallery.jsx`) + dünyalar ve zip yedek (`WorldList.jsx`).
  - `SettingsView.jsx` — ortalanmış 2 sütun (`max-w-5xl`), sağda sticky "On this page" menüsü. Kartlar (sırayla, `data-section` kimlikleri):
    `accounts` (Accounts) · `ram` (Memory) · `java` (Java) · `game` (Game) · `versionList` (Version List) · `launcher` (Launcher: oyun açılınca davranış, konsol, düşük güç modu) · `repair` (Verify / Repair Files) · `background` (Live Background: video seçimi + blur/dim kaydırıcıları).
    Başka sayfadan bölüme gitmek: `onOpenSettings('java')` gibi (App → `SettingsView focus`).
- **Ortak parçalar** (`src/components/ui.jsx`): `ToggleRow({ label, hint, checked, onChange })` (tüm toggle'lar bu tek bileşen), `SectionTitle`, `Modal`, `LoaderBadge`, sınıf sabitleri `INPUT_CLASS`, `PRIMARY_BUTTON`, `SECONDARY_BUTTON`.
- **Kaydırıcı stili:** `<input type="range" className="haku-range">` (cyan) veya `haku-range haku-range-sky` (buz mavisi); dolum `style={{ '--fill': '50%' }}` ile. Örnek: `SettingsView.jsx` → `EffectSlider`.

## 6. Oyun akışı ve olaylar (bağlantı noktaları)

- `src/hooks/useGame.js` → `{ phase, action, versionId, busy, running, progress, launch, launchProfile, repair, launchError, repairResult, lastExit, crashAnalysis, … }`.
- OYNA: `HomeView` → `onPlay` → `App.jsx` (`play(version)` / `playProfile(id)`); sunucu kartı: `onJoinServer(server)` (aynı akış + `serverId`).
- Hatalar: `launchError` (ör. `{ error: 'java', java: { reason, required, java } }`) → `GameAlert.jsx`.
- Çökme: `lastExit.crashed` → `App.jsx` `crash` durumu → `CrashCard.jsx`; analiz `electron/game/crash.js` (kural tabanlı: outOfMemory, legacyJava, wrongJava, missingDependency, mixinFailure, graphicsDriver…).
- "Başarı" anları (ayrı bir olay sistemi yok; sonuçlar ilgili bileşende):
  - Mod kurulumu: `ModStore.jsx` → `install(projectId)` sonucu.
  - FPS paketi: `ProfilesView.jsx` → `modrinth.fpsBoost`.
  - Dünya yedeği: `WorldList.jsx` → `backup(folder)` sonucu (+ `worlds.onProgress` `done`).
  - Onarım: `useGame().repairResult` (`{ ok, checked, fixed }`), `SettingsView` → `RepairCard`.
  - Oyunun indirilip açılması: `phase` `downloading` → `launching` → `running`.

## 7. Görsel kimlik (korunacaklar)

- Renkler: zemin `#090C10` / `#11161F`, cam kartlar (`glass` utility), vurgu `cyan-400`, ikincil `sky-400`; kırmızı yalnızca hata.
- Font: gerçek Minecraft bitmap fontu ('Haku Minecraft', `src/assets/fonts`). Yalnızca kişisel kullanım; dağıtılacaksa kaldırılmalı.
- Korunacaklar: canlı video arka plan ve kesintisiz döngüsü (`LiveBackground.jsx`), buzlu durum butonu görselleri (`play/preparing/downloading/launching/playing/repairing-button.png`), PLAY üzerindeki kar videosu (`play-snow.webm`), 3D HAKU logosu (`.hero-logo*` CSS), oyun konsolu, `haku-settings.json` yapısı.

## 8. Bilinen durumlar / açık işler

- Bu bilgisayarda Java yok → 1.20.4 için "Java 17 or newer is required", 1.12.2 için "Wrong Java Version (Java 8 Required)" kartı çıkar. `resolveJava` sürüm için Java 8'i **otomatik zorlamıyor** (kullanıcı bıraktırdı).
- Çökmede oyun konsolu kendiliğinden açılıp çökme kartını örtebilir.
- CurseForge modpaketleri desteklenmiyor; varsayılan arka plan videosu pakette yok; kurulum dosyası imzasız ve eski.
- **Ses sistemi var:** `src/audio/sfx.js` (Web Audio ile üretilen sesler, dosya yok). API: `configureSfx({ enabled, volume })`,
  `playLaunch()`, `playNav()`, `playToggle(isOn)`, `playSuccess()`, `playError()`. Ayar Launcher kartında ("Sound Effects").
  Bağlı olduğu yerler: PLAY/sunucu (App `play`/`playProfile`), sekme/sürüm/profil seçimi, tüm `ToggleRow`'lar,
  mod kurulumu, FPS paketi, dünya yedeği, onarım, indirme→açılış geçişi, başlatma hatası ve çökme. Hover'da ses yok.
  Yeni bir yere ses eklenecekse bu fonksiyonlardan biri çağrılır; yeni ses tipi gerekiyorsa `sfx.js`'e eklenir.

---

## 9. Claude'a prompt yazarken kurallar

1. **Dosya adlarını bu belgedeki gerçek adlarla yaz** (ör. "`src/components/ui.jsx` içindeki `ToggleRow`", "`electron/game/game-settings.js` `DEFAULTS`").
2. **Varsayım gerekiyorsa koşul cümlesi kurma** ("TypeScript ise…", "Appearance kartı varsa…"). Bunun yerine: "Önce X'i incele; yoksa şunu yap" de.
3. Yeni ayar isteniyorsa: alan adı, tip, varsayılan, aralık, **nerede saklanacağı** (`haku-settings.json` `game` mi, `localStorage` mı) ve hangi kartta görüneceğini (§5'teki kart adlarıyla) belirt.
4. Yeni metinleri **tam İngilizce metniyle** ver; Claude bunları `en.json`'a ekler.
5. "Bildirim", "olay", "indirme bitti" gibi şeyler istiyorsan §6'daki gerçek bağlantı noktasını adıyla yaz.
6. Kapsamı sınırla: tek prompt = tek konu. Büyük istekleri adımlara böl (önce motor/ana süreç, sonra arayüz).
7. Davranış belirsizse kabul kriteri yaz (ör. "ses kapalıyken hiçbir çağrı ses çıkarmamalı", "yeni ayar uygulama yeniden açıldığında korunmalı").
8. Kullanıcıyla Claude Türkçe konuşur; uygulama arayüzü İngilizce kalır.

### Örnek: ses efekti promptu için doğru bağlantı noktaları (bu iş yapıldı; benzer istekler için örnek)
- Motor: yeni dosya, ör. `src/sfx.js` ya da `src/audio/sfx.js` (JS, Web Audio, dış dosya yok — CSP'ye uygun).
- Ayarlar: `uiSounds` / `uiSoundVolume` → §4'teki 3 yer + `SettingsView.jsx` içindeki `LauncherCard`.
- PLAY: `HomeView.jsx` `PlayButton` (veya `App.jsx` `onPlay`). Sidebar: `Sidebar.jsx` sekme `onClick`. Sürüm seçimi: `VersionSelect.jsx`, `VersionsView.jsx` (`onVersionChange`). Profil seçimi: `ProfilesView.jsx` (`onSelect`).
- Toggle'lar: tek nokta `ui.jsx` → `ToggleRow` (`onChange(!checked)`).
- Başarı/hata: §6'daki liste; hata için `GameAlert`/`CrashCard` görünür olduğunda.

## Repo ve güncelleme (2026-12-10)
- Kod herkese açık repoda: https://github.com/zv7f2p98xb-lang/haku-launcher (branch `main`).
- Mesajlaşma (yalnızca kabul edilmiş arkadaşlar): `supabase/messages.sql` (RLS + hız sınırı + RPC'ler), ana süreçte
  `window.haku.social.{listConversations,getMessages,sendMessage,markRead}`, arayüzde `ChatPanel` (Friends ekranı).
  Realtime kapalı: açık sohbet 4 sn, okunmamış özet 15 sn'de bir yoklanır.
- Mesajla mod paketi: `supabase/message_packs.sql` (messages.attachment jsonb). Paket = Modrinth proje/sürüm kimlikleri
  listesi (dosya yok), `electron/game/share-pack.js` ile her girişte doğrulanır; alıcı `profiles.installShared` ile yeni
  profile kurar (`modrinth.installExactVersions`: sürüm-proje eşleşmesi + uyumluluk + hash doğrulaması). Gönderme:
  `profiles.sharePack(id)` → `social.sendMessage(friendId, body, pack)`.
- Otomatik güncelleme: `electron/updater.js` (electron-updater, GitHub Releases). Kendiliğinden kontrol (açılış, saatte bir,
  internet geri gelince) + arka planda indirme; KURULUM her zaman kullanıcıya sorulur (`UpdatePrompt` penceresi), kapanışta
  sessiz kurulum yok. Renderer: `window.haku.updates` `{ status, check(reason), install, onStatus }`, `src/hooks/useUpdates.js`,
  Ayarlar → **Updates** kartı (elle kontrol butonu yok).
- Yeni sürüm yayınlama: değişiklikler commit edilir, sonra `npm run release -- patch "notlar"`.
- Promptlarda güncelleme için yeni sunucu/servis önerme; mevcut sistem GitHub Releases'tir.

## Haku hesabı / arkadaşlar (Faz 2 tamam: ana süreç + arayüz)
- `electron/social/` (config, session-store, client, index). Renderer API: `window.haku.social.{getSession, checkUsername,
  signUp, signIn, signOut, listFriends, sendFriendRequest, acceptRequest, removeFriendship}`; hatalar `{ error: kod, message }`.
- Hata kodları: notConfigured, notSignedIn, network, invalidUsername, invalidEmail, invalidPassword, invalidInput,
  usernameTaken, emailTaken, invalidCredentials, emailNotConfirmed, rateLimit, userNotFound, cannotAddSelf,
  alreadyFriends, requestPending, incomingPending, requestNotFound, unknown.
- Electron 33'te (Node 20) WebSocket yok: Supabase realtime KAPALI. Anlık bildirim isteyen prompt yazarsan bunu hesaba kat
  (ya `ws` paketi transport olarak verilmeli ya da yoklama/polling kullanılmalı).
- Arayüz: `src/hooks/useSocial.js` (App.jsx'te `const social = useSocial()`; dönen: session, loaded, configured, offline,
  user, friends, incoming, outgoing, listsLoading, listsError, refresh, checkUsername, signUp, signIn, signOut,
  sendFriendRequest, acceptRequest, removeFriendship), `src/views/FriendsView.jsx`, Sidebar sekmesi `friends`.
  Metinler `en.json` → `friends.*` (hata metinleri `friends.errors.<kod>`). Faz 3 (paylaşım) için `PersonRow` satırına
  buton eklenebilir. Supabase secret anahtarı uygulamaya ASLA konmaz.
- Profil fotoğrafı: `window.haku.social.chooseAvatar()` (dosya diyaloğu ana süreçte; `{ ok, user } | { canceled } | { error }`),
  `removeAvatar()`. Kullanıcı nesnelerinde `avatarUrl` (Supabase Storage public adresi, yoksa null); arkadaş listesi
  satırlarında da `avatarUrl`. Sunucu kurulumu `supabase/avatars.sql` (çalıştırıldı). Supabase şemasına yeni şey
  gerekiyorsa promptta SQL dosyası iste: secret anahtar kullanılmıyor, SQL'i kullanıcı SQL Editor'da çalıştırır.
