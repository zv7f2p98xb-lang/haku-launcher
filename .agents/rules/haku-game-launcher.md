---
trigger: glob
globs: "electron/game/**"
---

# Haku Oyun Başlatıcı Kuralları (`electron/game/`)

- **MCLC Yamaları (`launcher.js`):** `minecraft-launcher-core` davranışı `Handler.prototype` yamaları ve `HakuClient` üzerinden kontrol edilir; `node_modules` içine doğrudan yama yapma.
- **Forge / NeoForge (1.20.4+ / 1.21.x):** İlk çalıştırmada ForgeWrapper client jar'ı JVM başladıktan sonra ürettiği için `FORGE_FIRST_PATCH_RE` ile 1 kez otomatik yeniden başlatma mekanizmasını koru.
- **Windows NightConfig Koruması:** `recoverPendingAtomicConfigs` başlatma öncesi ve `NIGHTCONFIG_ATOMIC_DENIED_RE` sonrası yarım kalan `*.new.tmp` dosyalarını asıl `.toml` dosyasına taşır; bu akışı bozma.
- **Çökme Analizi (`crash.js`):** Yeni bir çökme kuralı eklendiğinde `src/components/CrashCard.jsx` (`ICONS`) ve `src/locales/en.json` (`crash.reasons.<id>`) mutlaka birlikte güncellenmelidir.
- **Doğrulama:** Her değişiklik sonrası ilgili dosyada `node --check` çalıştır.
