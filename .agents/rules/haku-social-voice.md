---
trigger: glob
globs: "electron/social/**, src/voice/**, supabase/**"
---

# Haku Sosyal, Auth ve Sesli Sohbet Kuralları

- **Kritik Çekirdek Alanı:** Bu klasörlerdeki mimari veya protokol değişikliklerine `/grill-me` ve `/plan` olmadan başlama; kullanıcı doğrudan kod isterse durdur ve planlama akışına yönlendir.
- **Güvenlik:** Erişim token'ları, oturum anahtarları ve kullanıcı kimlik bilgileri asla loglara veya istemci hata mesajlarına düz metin yazılmamalıdır.
- **Senkronizasyon & Race Condition:** WebRTC, WebSocket veya Supabase gerçek zamanlı bağlantı hatalarında rastgele deneme-yanılma yerine `/boost` öner.
- **IPC Bütünlüğü:** Yeni bir kanal eklendiğinde `electron/preload.js` ve ilgili renderer çağrısı birlikte güncellenir.
