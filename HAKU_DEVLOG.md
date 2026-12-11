# Haku Launcher – Geliştirme Günlüğü (devam notu)

> Bu dosya, bir Claude oturumunun limiti dolduğunda başka bir oturumun kaldığı yerden devam
> edebilmesi için tutulur. Her önemli adımdan sonra güncellenir. **En üstteki "Şu an" bölümü
> her zaman günceldir.**

---

## Şu an (son güncelleme: 2026-12-10)

- **Devam eden iş:** yok.
- **Son yapılan (commit edilmedi):** 3 arayüz/hata analizi düzeltmesi:
  1. `crash.js`'e `legacyJava` kuralı (action `java8`): `AppClassLoader … URLClassLoader` veya
     `launchwrapper.Launch` + `ClassCastException`. `CrashCard` → "Open Java Settings" (Ayarlar'ın
     Java bölümüne kaydırır) + "Get Java 8". `resolveJava` hâlâ değişmedi (otomatik Java 8 seçimi yok).
  2. Ayarlar: `max-w-5xl mx-auto` 2 sütun, sağda `sticky` "On this page" menüsü (scroll-spy,
     `lg` altında gizli). `App.openSettings(section)` → `SettingsView focus={section,nonce}`;
     `data-section` kimlikleri: accounts, ram, java, game, versionList, launcher, repair, background.
  3. Sidebar `z-50`, opak tooltip (`bg-[#0d131c]`, `border-sky-400/20`).
- **Düzeltildi (commit edilmedi):** Java bulunamayınca OYNA / Quick Join tıklaması tüm arayüzü
  çökertiyordu (siyah ekran). `launchGame`/`launchProfile` `java` ayrıntısını düşürüyordu
  (`{ java, error, ...rest }`); artık `{ error, java }` dönüyor, `GameAlert` de eksik veriye dayanıklı.
  Bu bilgisayarda hâlâ Java yok → 1.20.4 için "Java 17 or newer is required" kartı çıkar.
- **Eklendi (commit edilmedi): UI ses efektleri.** `src/audio/sfx.js` (Web Audio, dosyasız):
  `configureSfx`, `playLaunch/Nav/Toggle/Success/Error`. Ayar: `game.uiSounds` (true),
  `game.uiSoundVolume` (0–100, 50) → Launcher kartında "Sound Effects". Bağlantılar: `App.jsx`
  (play/playProfile → launch; launchError/crash/repairResult → error/success; downloading→launching
  → success), `ui.jsx ToggleRow`, `Sidebar`, `VersionSelect`, `VersionsView`, `ProfilesView`,
  `ModStore`, `WorldList`. CDP ile ölçüldü: kapalıyken / ses 0'da hiç osilatör yok, ayar yeniden
  başlatmada korunuyor.
- **Eklendi (commit edilmedi): RAM üst sınırı bilgisayara göre.** `game-settings.js` → `systemMemory()`
  (toplam RAM − 2/3/4 GB pay, tam GB, en az 2). `sanitize` RAM'i bu sınıra kırpar (başlatmada da geçerli);
  `getSettingsForUi()` kayıt sınırı aşıyorsa düzeltip `ramAdjusted {fromMb,toMb}` döner. `game:getSettings`
  artık `{ settings, gameDir, memory: { totalMb, maxMb }, ramAdjusted }`. Bu PC: 15,7 GB → en fazla 12 GB;
  kullanıcının 16 GB ayarı 12 GB'a düştü.
- **Yapıldı: herkese açık GitHub reposu + otomatik güncelleme.** Repo: https://github.com/zv7f2p98xb-lang/haku-launcher
  (public; kullanıcı Minecraft fontu ve görseller kalsın dedi). GitHub CLI kurulu (`C:\Program Files\GitHub CLI\gh.exe`),
  hesap `zv7f2p98xb-lang`. Commit e-postası repo içinde GitHub noreply adresi (iCloud adresi geçmişten silindi).
  `electron/updater.js` (electron-updater, token yok; açılıştan 8 sn sonra + 6 saatte bir kontrol, otomatik indirir,
  kapanınca kurar), `window.haku.updates`, `useUpdates`, Ayarlar → Updates kartı, `UpdateToast`.
  **Yeni sürüm:** commit et → `npm run release -- patch "notlar"` (sürüm artırır, derler, commit+push, gh release).
  v1.1.0 yayınlandı; 1.0.9 test kopyası 1.1.0'ı bulup indirdi (doğrulandı). Kurulu 1.0.0'da güncelleyici yok →
  1.1.0 bir kez elle kurulmalı. Not: `--dir` derlemesinde `app-update.yml` oluşmaz, test için kopyalanmalı.
- **Faz 2 Adım 1 yapıldı (commit edilmedi): Haku hesabı + arkadaşlar, ana süreç.** `@supabase/supabase-js` 2.120
  (dependency). `electron/social/`: `config.js` (env `HAKU_SUPABASE_URL/ANON_KEY` öncelikli; sabitler hâlâ
  `BURAYA_...` yer tutucusu → `configured:false`, `notConfigured` hatası), `session-store.js` (`haku-social.dat`,
  safeStorage; şifreleme yoksa yalnızca bellek), `client.js` (persistSession/autoRefresh kapalı, elle yenileme;
  **Electron 33 = Node 20, yerleşik WebSocket yok → realtime `transport` kapalı sınıfla verildi, yoksa createClient
  çöküyor**), `index.js` (işlemler + `registerSocialIpc`, hatalar `{ error, message }`). preload `window.haku.social.*`.
  Electron içinde test edildi (doğrulama, notConfigured, network, notSignedIn, şifreli dosya). Gerçek Supabase ile
  denenmedi: URL/anahtar verilmedi. Sıradaki: Adım 2 (useSocial, FriendsView, Sidebar, App, en.json) onay bekliyor.
- **Faz 2 Adım 2 yapıldı (commit edilmedi): Friends arayüzü.** `src/hooks/useSocial.js` (App'te; oturum, 3 liste,
  60 sn'de bir + pencere odaklanınca + Friends sekmesi açılınca yenileme), `src/views/FriendsView.jsx` (giriş/kayıt
  sekmeli kart, kullanıcı adı müsaitlik göstergesi 400 ms gecikmeli, profil şeridi, arkadaş ekle, Incoming/Friends/Sent;
  Remove iki tıkla onaylı), Sidebar'da `friends` sekmesi (library ile settings arası) + cyan istek rozeti, en.json
  `nav.friends` ve `friends.*`. Supabase: URL `https://mtjrdlityjtvbkrbcqvn.supabase.co`, publishable anahtar
  `electron/social/config.js`'de. **Secret anahtar kullanıcı tarafından sohbette paylaşıldı; hiçbir dosyaya yazılmadı,
  config `sb_secret_` anahtarı reddeder; kullanıcıya yenilemesi önerildi.** Gerçek sunucuda test: müsaitlik RPC, yanlış
  şifre → invalidCredentials, CSP hatası yok. Hesap oluşturma / arkadaş ekleme gerçek hesapla henüz denenmedi.
  Test ipucu: kurulu Haku açıkken dev Electron `--user-data-dir=<geçici>` ile başlatılabilir (tek örnek kilidi ayrı).
- **Faz 2 uçtan uca test edildi (2026-12-10).** Kullanıcı Supabase'de "Confirm email"i test için kapattı
  (`mailer_autoconfirm: true`); test bitince geri açması ve deneme hesaplarını (HakuTest1, hakutest2 @example.com)
  Authentication → Users'tan silmesi gerekiyor (secret anahtar kullanılmadığı için biz silemeyiz). Geçenler: kayıt,
  yeniden açılışta oturum (şifreli dosya), harf duyarsız kullanıcı adı (hakutest1/HAKUTEST1 alınmış), cannotAddSelf,
  userNotFound, requestPending, incomingPending, arayüzde rozet + Accept, alreadyFriends, remove, decline, cancel,
  signOut (dosya siliniyor). Arkadaşlık satırları temizlendi. Denenmeyen: 1 saatlik token yenilemesi.
- **Yapıldı (v1.1.2'de yayınlandı): Haku hesabına profil fotoğrafı.** Kullanıcı `supabase/avatars.sql`'i çalıştırdı:
  `haku_users.avatar_path` + biçim kısıtı, `set_my_avatar(p_path)` RPC (yalnızca kendi klasörü), public `avatars`
  bucket (512 KB, PNG/JPEG), Storage kuralları (yalnızca `<uid>/`). Ana süreç `chooseAvatar` (diyalog → ortadan kare →
  256×256 PNG, >512 KB ise JPEG → yükle → RPC → eskiyi sil), `removeAvatar`; sütun yoksa (42703) geriye uyumlu.
  cacheControl 1 saat (kaldırılan foto CDN'de uzun kalmasın). CSP img-src'ye Supabase hostu eklendi. Arayüz: profil
  şeridinde tıklanabilir avatar + Add/Change/Remove photo, arkadaş satırlarında foto (yüklenemezse harf).
  Gerçek sunucuda test edildi (2026-12-10): yükleme, 256×256 public URL, değiştirmede eski dosya silindi, kaldırma,
  arkadaş listesinde görünme, üretim CSP'sinde hata yok; güvenlik: başkasının klasörüne yükleme, başkasının yolunu
  atama, `../` yolu ve 600 KB dosya reddedildi. Deneme hesapları: AvTestA_a8ec02, AvTestB_a8ec02 (+ önceki HakuTest1,
  hakutest2) — kullanıcı silecek; B'nin foto dosyasının silindiği doğrulanamadı (Storage → avatars'tan bakılmalı).
- **Yapıldı (v1.1.3'te yayınlandı): tam otomatik güncelleme, kurulum onaylı.** `electron/updater.js`: açılıştan 5 sn
  sonra, saatte bir ve internet geri gelince (renderer `online` olayı → `updates.check('online')`, 60 sn'de en fazla bir;
  ana süreçte 30 sn'lik `net.isOnline()` yedeği) kontrol; arka planda indirir; `autoInstallOnAppQuit = false`
  (sormadan asla kurmaz). Sürüm notları düz metne çevrilip `status.notes`. Arayüz: `UpdateToast` silindi →
  `UpdatePrompt` (tam ekran onay penceresi: Update now / Later; Minecraft açıkken sormaz, oyun kapanınca sorar;
  Later → bir sonraki açılışta yeniden sorar). Ayarlar → Updates'te "Check for updates" butonu kaldırıldı; indirilmiş
  sürüm varsa yalnızca "Restart and update". Test (1.1.1/1.1.2 kopyalarıyla): bağlantı kopup gelince kontrol, indirme,
  pencere, Later, kapanışta kurulum yok, yeniden açılışta tekrar sorma. "Update now" gerçek kurulumla denenmedi
  (kurulu Haku'yu kapatırdı; aynı quitAndInstall yolu 1.1.1→1.1.2'de kullanıcıda çalıştı).
- **Yapıldı (v1.1.4'te yayınlandı): arkadaşlar arası mesajlaşma.** `supabase/messages.sql` (kullanıcı çalıştırdı): `messages`
  tablosu; RLS: yalnızca gönderen/alıcı okur, yalnızca kabul edilmiş arkadaşa ve yalnızca kendi adına gönderilir
  (arkadaşlık kontrolü politikanın içinde; `are_friends` herkese "X ile Y arkadaş mı" sorgulattığı için kaldırıldı);
  UPDATE/DELETE yok; tetikleyici zamanı sunucuda koyar ve gönderen başına dakikada 30 mesaj sınırı uygular
  (`haku_rate_limit` → `rateLimit`); 1–1000 karakter. RPC'ler: `mark_conversation_read(p_friend)`, `my_conversations()`.
  Ana süreç (`electron/social/index.js`): `listConversations`, `getMessages(friendId, {after|before})` (50'lik sayfa),
  `sendMessage`, `markRead`; yeni hata kodları `messagesNotSetUp`, `notFriends`, `emptyMessage`, `messageTooLong`.
  DİKKAT: sunucu zamanları mikrosaniyeli; `after` imleci Date'e çevrilmeden olduğu gibi gönderilir (yoksa son mesaj
  tekrar gelir). Arayüz: `src/components/ChatPanel.jsx` (sağda panel, 4 sn yoklama, Enter/Shift+Enter, eski mesajlar,
  başarısızda yeniden dene, gün ayırıcı, 5 dk gruplu saat), `src/components/Avatar.jsx` (FriendsView'dan ayrıldı);
  arkadaş satırında Message butonu + okunmamış rozeti + son mesaj; `useSocial` 15 sn'de bir konuşma özeti; kenar
  çubuğu rozeti = istekler + okunmamış mesajlar. Test: 3 geçici hesapla 40 kontrol (akış, sınırlar, hız sınırı, 9
  saldırı senaryosu, arkadaşlıktan çıkınca gönderememe) ve gerçek uygulamada panel/yoklama/okundu/Escape. Realtime
  kapalı olduğu için mesajlar birkaç saniye gecikebilir.
- **Bekleyen karar:** Commit yapılmadı (son commit `2ddeb12`). Kurulum dosyası (`release/`) eski.
- **Dikkat:** Kurulu Haku Launcher (`%LOCALAPPDATA%\Programs\Haku Launcher`) açıkken tek-örnek
  kilidi yüzünden `npm run dev` Electron'u hemen kapanır. Arayüz testi için yalnızca `vite` +
  tarayıcı kullanılabilir.

## Kullanıcıyla çalışma kuralları

- Kullanıcıyla **Türkçe** konuş. Uygulamanın arayüz dili **yalnızca İngilizce**.
- Tüm arayüz metinleri `src/locales/en.json`'da. Yer tutucular `{{isim}}` biçiminde.
  Çoğul desteği yok; metni sayıdan bağımsız yaz (ör. `"Worlds: {{count}}"`).
- **Commit'ten önce sor.** Push yok.
- Kullanıcı genelde iki aşamalı ister: önce `main.js`/`preload.js` motoru, onaylarsa React arayüzü.
- Korunacaklar: canlı video arka plan (`haku-media://background`, Range/206), buzlu durum
  butonları (PLAY/DOWNLOADING/LAUNCHING/PLAYING/PREPARING/REPAIRING), hover kar animasyonu,
  Ayarlar sayfası, `haku-settings.json` yapısı, oyun konsolu, renkler (#090C10 / #11161F / cyan).
- Uzaktan hata ayıklama portunu (9222 / 9229) **açık bırakma**; testten sonra uygulamayı
  `npm.cmd run dev` ile normal başlat.
- Kullanıcının videosunu izinsiz paketleme/yayınlama.
- Kullanıcının gerçek verisine test verisi eklersen testten sonra mutlaka sil.

## Ortam

- Windows 11, PowerShell 5.1 (`npm.cmd`, `npx.cmd` kullan). Bash (Git Bash) ve Python (PIL) var.
- **Bu bilgisayarda Java yok** (en azından eskiden yoktu) → gerçek oyun açılışı test edilemiyor;
  testlerde sahte Java + sahte süreç kullanılıyor.
- Geliştirme: `npm.cmd run dev` (Vite 5173 + Electron). Derleme: `npm.cmd run build`.
  Kurulum: `npm.cmd run dist` (NSIS, imzasız → SmartScreen uyarır).
- Kullanıcı verisi: `%APPDATA%\Haku Launcher\haku-settings.json`;
  oyun klasörü: `%APPDATA%\.haku-launcher`.

## Mimari

- **Electron 33**, ana süreç CommonJS (`electron/`), renderer React + Vite + Tailwind (`src/`).
- Preload sandbox'lı, `contextBridge` ile `window.haku` API'si. Her IPC handler
  `trustedWindow` korumasıyla (`guard`) sarılı; hatalar `{ error: code, detail }` döner,
  `GameError` (`electron/game/versions.js`) kod taşır.
- Ayarlar: `electron/settings-store.js` → `haku-settings.json` (anahtarlar: `game`, `profiles`,
  `accounts`, `servers`, `offlineSkin`, `playtime`, …).
- Üretim CSP'si `vite.config.mjs` içinde (img-src: `self data: haku-media: https://cdn.modrinth.com`).

### Ana süreç modülleri (`electron/game/`)
| Dosya | Görev |
|---|---|
| `launcher.js` | MCLC ile indirme/başlatma, durum, loglar, `launchGame(versionId, {serverId})`, `launchProfile(id, {serverId})`, çökme analizi + oynama süresi kancası, `getGameState()`, `getLastCrash()` |
| `versions.js` | Sürüm listesi, `GameError`, `requiredJavaMajor` |
| `java.js` | Java bulma/seçme (`resolveJava`) |
| `game-settings.js` | Oyun ayarları, `gameRoot()` |
| `http.js` | İzinli alan adlarıyla indirme, hash doğrulama, `safeJoin` |
| `profiles.js` | Profiller (`profiles/<id>` klasörleri) |
| `loaders.js` | Fabric / Quilt / Forge / NeoForge sürümleri ve kurulum |
| `modrinth.js` | Modrinth v2 mağaza, kurulum/kaldırma, bağımlılıklar, FPS paketi |
| `mrpack.js` | `.mrpack` içe aktarma (zip-slip korumalı) |
| `content-ipc.js` | Profil / loader / mağaza / modpaketi IPC |
| `accounts.js` | Microsoft girişi (msmc 5.0.5), token'lar `safeStorage` ile `userData/haku-accounts.dat`'ta |
| `skins.js` | Mojang skin/pelerin API, offline skin, Steve/Alex oyun jar'ından |
| `servers.js` | Favori sunucular + Server List Ping |
| `account-ipc.js` | Hesap / skin / sunucu IPC |
| `instances.js` | Oyun klasörü kapsamları: `root`, `profile-<id>`, `version-<id>` |
| `crash.js` | Kural tabanlı çökme analizi (OOM, Java, mod bağımlılığı, mixin, sürücü…) |
| `playtime.js` | Oynama süresi (dakikada bir kaydeder) |
| `screenshots.js` | Galeri; `haku-media://screenshot/<kapsam>/<dosya>[?thumb=1]` |
| `worlds.js` | `saves` listesi (level.dat NBT okuma), archiver 7 ile zip yedek → `<oyun>/backups/` |
| `qol-ipc.js` | Çökme / galeri / süre / dünya IPC |

`electron/media-protocol.js`: `haku-media://background/...` (video, Range) ve
`haku-media://screenshot/...` (screenshots.js'e yönlendirir).

### Renderer (`src/`)
- `App.jsx`: sekmeler `home`, `versions`, `profiles`, `library`, `settings`; diyaloglar; sürükle-bırak.
- Görünümler: `views/HomeView.jsx`, `VersionsView.jsx`, `ProfilesView.jsx`, `LibraryView.jsx`, `SettingsView.jsx`.
- Önemli bileşenler: `GameAlert.jsx` → `CrashCard.jsx`, `QuickJoin.jsx`, `AccountsCard.jsx`,
  `SkinViewer.jsx` (skinview3d, lazy yüklenir), `ScreenshotGallery.jsx`, `WorldList.jsx`,
  `ModStore.jsx`, `CreateProfileDialog.jsx`, `ImportModpackDialog.jsx`, `ui.jsx` (ortak stiller, Modal).
- Hook'lar: `useGame`, `useProfiles`, `useAccounts`, `useServers`, `usePlaytime` (+ `formatPlaytime`).

## Tamamlanan özellikler (hepsi commit edilmemiş)
1. Buzlu durum butonu görselleri (preparing/downloading/launching/playing/repairing).
2. Masaüstü paketleme (electron-builder, NSIS).
3. Mod yükleyiciler + Modrinth mağazası + FPS paketi + `.mrpack` içe aktarma + Profiller sekmesi.
4. Microsoft hesabı + offline hesap geçişi, 3D skin görüntüleyici, skin yükleme, pelerin seçimi.
5. Quick Join: ana sayfa sağ üst sunucu paneli, ping, doğrudan bağlanma (`--quickPlayMultiplayer` / `--server --port`).
6. QoL: çökme çözüm kartı, Kütüphane sekmesi (galeri + lightbox, dünyalar + zip yedek), oynama süresi.

## Test yöntemi
- Başsız motor testleri: geçici `appData` ile Electron script'leri (sahte Java, sahte süreç,
  `Handler.prototype.getAssets` atlanır). Script'ler oturuma özel scratchpad'deydi
  (`...\Temp\claude\s\293194151885\scratchpad\engine-test\`), silinmiş olabilir.
- Arayüz testleri: uygulamayı `--remote-debugging-port=9222` (gerekirse `--inspect=9229`) ile
  açıp CDP üzerinden tıklama + ekran görüntüsü. Bitince portsuz `npm.cmd run dev`.
- Gerçek oyun açılışı (özellikle Forge/NeoForge ilk açılış) hiç test edilmedi.

## Bilinen sorunlar / açık işler
- **1.12.2 yanlış Java:** Çökme kartı artık doğru teşhis ediyor (`legacyJava`), ama otomatik Java 8 seçimi yok. Log'da `net.minecraft.launchwrapper.Launch` →
  `ClassCastException: AppClassLoader cannot be cast to URLClassLoader`. LaunchWrapper Java 9+ ile
  çalışmaz; `resolveJava` yalnızca "en az Java 8" arıyor, üst sınır yok. Düzeltme fikri: gereken
  sürüm 8 ise Java 8'i zorunlu kıl + `crash.js`'e bu hata için `wrongJava` kuralı ekle.
  Kullanıcı istemedikçe yapma.
- Çökmede oyun konsolu kendiliğinden açılıp çökme kartını örtüyor (eski davranış).
- CurseForge modpaketleri desteklenmiyor.
- Varsayılan arka plan videosu pakete dahil değil.
- Kurulum dosyası imzasız.

## Değişiklik geçmişi
- 2026-12-10: Günlük oluşturuldu. QoL araçları arayüzü tamamlandı ve uygulamada test edildi.
  Kullanıcı 1.12.2 Java sorununu bıraktırdı.
- 2026-12-10: legacyJava çökme kuralı, Ayarlar 2 sütun + hızlı geçiş menüsü, Sidebar tooltip katmanı.
- 2026-12-10: Java yokken OYNA/Quick Join'de arayüz çökmesi (GameAlert) düzeltildi.
- 2026-12-10: Gemini için proje özeti `HAKU_GEMINI_BRIEF.md` yazıldı (prompt hazırlayan Gemini bunu okumalı; büyük değişiklikten sonra güncelle).
- 2026-12-10: UI ses efekti sistemi (src/audio/sfx.js + ayarlar + bağlantılar).
- 2026-12-10: RAM kaydırıcısı üst sınırı sistem belleğine göre (bu PC'de 12 GB).
- 2026-12-10: Public repo + otomatik güncelleme, v1.1.0 yayınlandı.
- 2026-12-10: v1.1.1 yayınlandı (Faz 2). Yayın betiği düzeltildi: git/gh kabuksuz, npm/npx kabukla (boşluklu argümanlar).
- 2026-12-10: v1.1.2 yayınlandı (profil fotoğrafı).
- 2026-12-10: v1.1.3 yayınlandı (otomatik güncelleme + kurulum onayı).
- 2026-12-10: v1.1.4 yayınlandı (arkadaşlar arası mesajlaşma).
- 2026-12-10: Ölçeklenme konuşuldu, kullanıcı kararıyla ERTELENDİ. Zamanı gelince: kendi SMTP (Supabase yerleşik
  e-postası çok kısıtlı), ücretli plan, yoklama → realtime (şu an 15 sn özet / 4 sn sohbet / 60 sn arkadaş listesi),
  güncellemeler için CDN.
- Commit edildi (uygulamaya bir sonraki sürümle girecek): Friends alt başlığı "Meet up with your friends." oldu (en.json).
- YAYINDA: indirme sayfası `docs/` (index.html + icon.png + fonts/). Tek dosya, bağımlılık yok; açılışta GitHub
  API'den son sürümü alıp butonu doğrudan .exe'ye bağlar (olmazsa releases/latest). GitHub Pages'te main → /docs
  ile yayınlanacak: https://zv7f2p98xb-lang.github.io/haku-launcher/ (2026-12-10 açıldı, canlıda doğrulandı).
- 2026-12-10: v1.1.5 yayınlandı (Friends alt başlığı "Meet up with your friends.").
- 2026-12-10: TikTok tanıtım videosu yapıldı → `Desktop\haku-tanitim-tiktok.mp4` (1080x1920, 60fps, 25 sn, repo dışında).
  Yöntem (scratchpad `promo/`): Vite + sahte `window.haku` (demo verisi: Steve/Alex, Frost SMP...) ile arayüz
  görüntüleri → `promo.html` (CSS 3D + canvas efekt: kar, aurora, çatlak, şok dalgası, RGB glitch) → Electron +
  CDP ile kare kare render → ffmpeg. Müzik OfflineAudioContext ile sentezlendi (telifsiz, 120 BPM). Kullanıcının
  kendi arka plan videosu kullanılmadı.
- 2026-12-11: Mesajla mod paketi paylaşımı (commit edilmedi). Kullanıcı "Modrinth listesi" yöntemini seçti: mesaja dosya
  değil `attachment` JSON'u eklenir (MC sürümü, loader, Modrinth proje+sürüm kimlikleri, başlık, bağımlılık ilişkisi).
  - SQL: `supabase/message_packs.sql` (messages.attachment jsonb + biçim/boyut CHECK). Kullanıcı 2026-12-11'de çalıştırdı.
    Çalıştırılmadan da sohbet çalışır (sütun yoksa okuma eksiz yapılır, paket gönderme `packsNotSetUp` der).
  - `electron/game/share-pack.js`: `sanitizeSharePack` (gönderirken ve her okumada; kimlik regex, tür, ≤300 öğe,
    kontrol/bidi karakter temizliği) ve `buildSharePack` (profilin haku-content.json kaydından).
  - `modrinth.installExactVersions`: sürümler birebir kurulur; sürüm o projeye mi ait, MC sürümü/loader/tür uyuyor mu
    Modrinth'ten doğrulanır, dosyalar hash ile indirilir; uymayanlar `missing`. 4 paralel indirme.
  - `content-ipc`: `profiles:sharePack`, `profiles:installShared` (yeni profil, source `{type:'share', name, from}`;
    hiçbir şey kurulamazsa profil geri alınır). Profil ekranında "Shared by @kullanıcı".
  - Arayüz: sohbette paket butonu → profil seçici; mesajda paket kartı (sayılar, ilk 4 başlık, Install → Open profile).
    Kurulan paketler localStorage `haku.installedPacks`'te (profil silinirse tekrar Install çıkar).
  - Test: ana süreçte 20/20 (saldırılar, sahte sürüm eşleştirme, forge'a fabric modu, gerçek Modrinth'ten Sodium +
    Lithium + Fabric API kurulumu, geri alma) ve sahte `window.haku` ile arayüz.
  - Gerçek Supabase testi (2026-12-11, 3 geçici hesap PkA/PkB/PkC_l1gzy3, "Confirm email" geçici kapalı): gönder → oku
    (birebir aynı) → kur (3 jar, "Shared by @…"), konuşma özeti; saldırılar: arkadaş olmayan → notFriends; sunucuda
    kind≠modpack / 301 öğe / >64 KB → 23514; biçimi geçerli ama zararlı içerik sunucudan geçiyor, okuyan tarafta
    attachment=null (yalnızca metin görünür); gönderilmiş eki değiştirme (gönderen/alıcı) → 0 satır; uygulamadan
    geçersiz ek → invalidShare. Gerçek uygulamada (B, ayrı veri klasörü) kart → Install → Open profile → seçiciden geri
    gönderme çalıştı. **Kullanıcı yapacak:** Confirm email'i geri aç, PkA/PkB/PkC_l1gzy3 hesaplarını sil.
- 2026-12-11: v1.1.6 yayınlandı (mesajla mod paketi paylaşımı).
