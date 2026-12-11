// Oyun İşlem Önceliği Artırıcı: Minecraft (java) sürecini Windows'ta "High" öncelik sınıfına alır.
// High, yönetici izni gerektirmez (Realtime gerektirir ve sistemi kilitleyebileceği için hiç kullanılmaz).
// Oyun kapanınca süreç zaten biter; oyun açıkken anahtar kapatılırsa öncelik hemen Normal'e döner.
const os = require('node:os');

const { PRIORITY_HIGH, PRIORITY_NORMAL } = os.constants.priority;
const supported = process.platform === 'win32';

/** @returns {'high' | 'normal' | null} uygulanan seviye; desteklenmiyor ya da başarısızsa null */
function setGamePriority(pid, boost, log = () => {}) {
  if (!supported || !Number.isInteger(pid) || pid <= 0) return null;
  const level = boost ? 'high' : 'normal';
  try {
    os.setPriority(pid, boost ? PRIORITY_HIGH : PRIORITY_NORMAL);
    log('info', boost ? '[Haku]: Process priority set to High.' : '[Haku]: Process priority set back to Normal.');
    return level;
  } catch (err) {
    log('warn', `[Haku]: Couldn't change process priority (${err.code ?? err.message}).`);
    return null;
  }
}

/** Sürecin şu anki önceliği ('high' | 'normal' | 'other'); okunamazsa null */
function getGamePriority(pid) {
  if (!supported || !Number.isInteger(pid) || pid <= 0) return null;
  try {
    const p = os.getPriority(pid);
    return p === PRIORITY_HIGH ? 'high' : p === PRIORITY_NORMAL ? 'normal' : 'other';
  } catch {
    return null;
  }
}

module.exports = { supported, setGamePriority, getGamePriority };
