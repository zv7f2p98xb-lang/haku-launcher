// ---------------------------------------------------------------------------
// Arayüz ses efektleri: kış / buz teması
//
// Dosya ya da kütüphane yok: her ses Web Audio API ile anında üretilir (osilatör + filtreli
// gürültü), bu yüzden üretim CSP'sine takılmaz. Cam/kristal hissi için yüksek perdeli sinüs
// "kısmileri" hızlı atak + üstel sönümle çalınır; kırağı parıltısı bant geçiren kısa bir
// gürültüdür. Ayar kapalıyken veya ses 0 iken hiçbir fonksiyon AudioContext'e dokunmaz.
// ---------------------------------------------------------------------------

const THROTTLE_MS = 30;
// Üstel rampalar 0'a inemez; bu seviye duyulmaz
const SILENT = 0.0001;

let enabled = true;
let volume = 50; // 0–100
let ctx = null;
let master = null;
let noiseBuffer = null;
const lastPlayed = new Map();

/** Ayarlardan gelen değerleri uygular (App, ayarlar her değiştiğinde çağırır). */
export function configureSfx(options = {}) {
  if (typeof options.enabled === 'boolean') enabled = options.enabled;
  if (Number.isFinite(options.volume)) volume = Math.min(100, Math.max(0, Math.round(options.volume)));
  if (master && ctx) master.gain.setTargetAtTime(masterLevel(), ctx.currentTime, 0.02);
}

const isAudible = () => enabled && volume > 0;

// Kulak sesi doğrusal duymaz: kaydırıcının ortası gerçekten "orta" gelsin diye karesi alınır
const masterLevel = () => (volume / 100) ** 2 * 0.9;

/** AudioContext'i ilk gerekince kurar; askıdaysa uyandırır. Kurulamıyorsa null. */
function getContext() {
  if (!isAudible()) return null;
  try {
    if (!ctx) {
      const AudioCtx = window.AudioContext ?? window.webkitAudioContext;
      if (!AudioCtx) return null;
      ctx = new AudioCtx();
      master = ctx.createGain();
      master.gain.value = masterLevel();
      // Üst üste binen seslerde tepe kırpmasını önleyen yumuşak sınırlayıcı
      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -12;
      limiter.knee.value = 12;
      limiter.ratio.value = 6;
      limiter.attack.value = 0.003;
      limiter.release.value = 0.12;
      master.connect(limiter).connect(ctx.destination);
    }
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    return ctx;
  } catch {
    return null;
  }
}

// Tarayıcı sesi ancak bir kullanıcı hareketinden sonra başlatır: ilk tıklama/tuşta bağlamı hazırla
// ki sonradan gelen olay sesleri (indirme bitti, çökme) de çalabilsin.
if (typeof window !== 'undefined') {
  const unlock = () => {
    if (isAudible()) getContext();
  };
  window.addEventListener('pointerdown', unlock, { capture: true, passive: true });
  window.addEventListener('keydown', unlock, { capture: true, passive: true });
}

/** Aynı ses çok sık tetiklenirse (çift tık, tekrar eden olay) yutulur. */
function throttled(name) {
  const now = performance.now();
  if (now - (lastPlayed.get(name) ?? -Infinity) < THROTTLE_MS) return true;
  lastPlayed.set(name, now);
  return false;
}

/** Ortak giriş: duyulamıyorsa ya da kısıldıysa null, aksi hâlde başlangıç zamanı */
function begin(name) {
  if (!isAudible() || throttled(name)) return null;
  const audio = getContext();
  if (!audio) return null;
  return { audio, t: audio.currentTime + 0.005 };
}

/** Bitince kendini söken düğümler: zamanla grafik büyümesin */
function cleanup(source, ...nodes) {
  source.onended = () => {
    for (const node of [source, ...nodes]) {
      try {
        node.disconnect();
      } catch {
        /* zaten kopuk */
      }
    }
  };
}

/**
 * Tek bir kristal "kısmi": hızlı atak, üstel sönüm.
 * @param {{ freq: number, start: number, dur: number, peak: number, type?: OscillatorType, attack?: number, glideTo?: number, lowpass?: number }} o
 */
function tone(audio, o) {
  const osc = audio.createOscillator();
  const gain = audio.createGain();
  osc.type = o.type ?? 'sine';
  osc.frequency.setValueAtTime(o.freq, o.start);
  if (o.glideTo) osc.frequency.exponentialRampToValueAtTime(o.glideTo, o.start + o.dur);
  // Küçük rastgele perde sapması: aynı sesin art arda mekanik duyulmasını önler
  osc.detune.value = (Math.random() - 0.5) * 12;

  const attack = o.attack ?? 0.004;
  gain.gain.setValueAtTime(SILENT, o.start);
  gain.gain.exponentialRampToValueAtTime(o.peak, o.start + attack);
  gain.gain.exponentialRampToValueAtTime(SILENT, o.start + o.dur);

  let out = gain;
  let filter = null;
  if (o.lowpass) {
    filter = audio.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = o.lowpass;
    gain.connect(filter);
    out = filter;
  }
  osc.connect(gain);
  out.connect(master);
  osc.start(o.start);
  osc.stop(o.start + o.dur + 0.02);
  cleanup(osc, gain, ...(filter ? [filter] : []));
}

/** Filtreli kısa gürültü: buz/kırağı çıtırtısı ya da mat darbe dokusu */
function noise(audio, { start, dur, peak, type = 'bandpass', freq = 7000, q = 1 }) {
  if (!noiseBuffer) {
    // 0,5 sn beyaz gürültü bir kez üretilir, sonra hep paylaşılır
    noiseBuffer = audio.createBuffer(1, Math.floor(audio.sampleRate * 0.5), audio.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < data.length; i += 1) data[i] = Math.random() * 2 - 1;
  }
  const src = audio.createBufferSource();
  src.buffer = noiseBuffer;
  const filter = audio.createBiquadFilter();
  filter.type = type;
  filter.frequency.value = freq;
  filter.Q.value = q;
  const gain = audio.createGain();
  gain.gain.setValueAtTime(SILENT, start);
  gain.gain.exponentialRampToValueAtTime(peak, start + 0.004);
  gain.gain.exponentialRampToValueAtTime(SILENT, start + dur);
  src.connect(filter).connect(gain).connect(master);
  src.start(start, Math.random() * 0.3);
  src.stop(start + dur + 0.02);
  cleanup(src, filter, gain);
}

/** PLAY / sunucuya bağlan: parlak kristal akoru + kırağı parıltısı (~320 ms) */
export function playLaunch() {
  const s = begin('launch');
  if (!s) return;
  const { audio, t } = s;
  // Mi majör (E6 · G#6 · B6 · E7), hafif arpej: buz kristallerinin sırayla çınlaması
  [1318.5, 1661.2, 1975.5, 2637].forEach((freq, i) => {
    tone(audio, { freq, start: t + i * 0.022, dur: 0.3 - i * 0.02, peak: 0.16 - i * 0.025, attack: 0.006 });
  });
  // Akora gövde veren yumuşak alt ton
  tone(audio, { freq: 659.3, start: t, dur: 0.26, peak: 0.07, type: 'triangle', lowpass: 2400 });
  noise(audio, { start: t + 0.01, dur: 0.16, peak: 0.035, type: 'bandpass', freq: 9000, q: 1.4 });
}

/** Sekme / sürüm / profil seçimi: tok, kısa buzlu cam dokunuşu (~45 ms) */
export function playNav() {
  const s = begin('nav');
  if (!s) return;
  const { audio, t } = s;
  tone(audio, { freq: 1046.5, start: t, dur: 0.045, peak: 0.11, lowpass: 3200 });
  tone(audio, { freq: 2093, start: t, dur: 0.03, peak: 0.035 });
}

/** Anahtar: açılırken biraz tiz, kapanırken biraz pes ince kristal tık (~40 ms) */
export function playToggle(isOn) {
  const s = begin('toggle');
  if (!s) return;
  const { audio, t } = s;
  const freq = isOn ? 1568 : 1174.7;
  tone(audio, { freq, start: t, dur: 0.04, peak: 0.1 });
  tone(audio, { freq: freq * 2, start: t, dur: 0.025, peak: 0.03 });
  noise(audio, { start: t, dur: 0.018, peak: 0.02, type: 'highpass', freq: 6000, q: 0.7 });
}

/** İşlem tamam: iki notalı yumuşak buz çanı (~260 ms) */
export function playSuccess() {
  const s = begin('success');
  if (!s) return;
  const { audio, t } = s;
  // C6 → G6; her notaya oktav üstünden zayıf bir çan kısmisi eklenir
  [
    [1046.5, 0],
    [1568, 0.09],
  ].forEach(([freq, offset]) => {
    tone(audio, { freq, start: t + offset, dur: 0.17, peak: 0.13, attack: 0.005 });
    tone(audio, { freq: freq * 2.01, start: t + offset, dur: 0.11, peak: 0.035 });
  });
}

/** Hata / çökme: rahatsız etmeyen, düşük ve mat buz darbesi (~180 ms) */
export function playError() {
  const s = begin('error');
  if (!s) return;
  const { audio, t } = s;
  tone(audio, { freq: 220, glideTo: 165, start: t, dur: 0.18, peak: 0.2, type: 'triangle', lowpass: 900 });
  tone(audio, { freq: 330, glideTo: 247, start: t, dur: 0.1, peak: 0.05, lowpass: 1200 });
  noise(audio, { start: t, dur: 0.06, peak: 0.05, type: 'lowpass', freq: 700, q: 0.7 });
}
