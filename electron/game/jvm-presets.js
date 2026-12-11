// Tek tıkla JVM performans profilleri. Bayraklar her başlatmada o anki Java ana sürümüne ve RAM'e göre üretilir;
// bir Java sürümünde olmayan / kaldırılmış bayrak asla verilmez (JVM "Unrecognized VM option" ile açılmaz).

const PRESETS = ['none', 'lowLatency', 'largeModpack', 'light'];

// Kullanıcının kendi argümanlarında çöp toplayıcı seçimi varsa profil uygulanmaz (iki GC seçmek JVM'i açtırmaz)
const GC_SELECT_RE = /^-XX:\+Use(G1|Z|Shenandoah|Parallel|ParallelOld|Serial|ConcMarkSweep|Epsilon)GC$/;

/** Ayrı ayrı açıklanabilsin diye her profil { args, gc, notes } döner */
function presetArgs(preset, { javaMajor, ramMb }) {
  const major = Number.isInteger(javaMajor) ? javaMajor : 21;
  const ram = Number.isFinite(ramMb) ? ramMb : 4096;
  const notes = [];

  if (preset === 'lowLatency') {
    // ZGC Windows'ta Java 15+ (üretim); Java 21–23'te kuşaklı mod bayrakla açılır, 24+ zaten kuşaklı.
    // Az RAM'de ZGC verimsiz: 4 GB altında ve Java < 17'de düşük duraklamalı G1'e düşülür.
    if (major >= 17 && ram >= 4096) {
      const args = ['-XX:+UseZGC'];
      if (major >= 21 && major <= 23) args.push('-XX:+ZGenerational');
      args.push('-XX:+DisableExplicitGC', '-XX:+PerfDisableSharedMem');
      if (major < 21) notes.push('zgcNonGenerational');
      return { args, gc: 'ZGC', notes };
    }
    notes.push(major < 17 ? 'zgcNeedsJava17' : 'zgcNeedsRam');
    return {
      args: ['-XX:+UseG1GC', '-XX:MaxGCPauseMillis=50', '-XX:+ParallelRefProcEnabled', '-XX:+DisableExplicitGC', '-XX:+PerfDisableSharedMem'],
      gc: 'G1GC',
      notes,
    };
  }

  if (preset === 'largeModpack') {
    // Aikar'ın G1 ayarları (istemci için: AlwaysPreTouch yok, açılışı yavaşlatır). 12 GB üstü için büyük heap değerleri.
    const big = ram >= 12288;
    const args = [
      '-XX:+UseG1GC',
      '-XX:+ParallelRefProcEnabled',
      '-XX:MaxGCPauseMillis=200',
      '-XX:+UnlockExperimentalVMOptions',
      '-XX:+DisableExplicitGC',
      `-XX:G1NewSizePercent=${big ? 40 : 30}`,
      `-XX:G1MaxNewSizePercent=${big ? 50 : 40}`,
      `-XX:G1HeapRegionSize=${big ? 16 : 8}M`,
      `-XX:G1ReservePercent=${big ? 15 : 20}`,
      '-XX:G1HeapWastePercent=5',
      '-XX:G1MixedGCCountTarget=4',
      `-XX:InitiatingHeapOccupancyPercent=${big ? 20 : 15}`,
      '-XX:G1MixedGCLiveThresholdPercent=90',
      '-XX:SurvivorRatio=32',
      '-XX:+PerfDisableSharedMem',
      '-XX:MaxTenuringThreshold=1',
    ];
    // Java 20'de kaldırıldı
    if (major < 20) args.splice(args.indexOf('-XX:G1MixedGCLiveThresholdPercent=90') + 1, 0, '-XX:G1RSetUpdatingPauseTimePercent=5');
    if (ram < 4096) notes.push('largeNeedsRam');
    return { args, gc: 'G1GC', notes };
  }

  if (preset === 'light') {
    // Az RAM / zayıf işlemci: küçük duraklamalı G1, yinelenen metinleri birleştir, daha az derleyici iş parçacığı
    const args = ['-XX:+UseG1GC', '-XX:MaxGCPauseMillis=100', '-XX:+UseStringDeduplication', '-XX:+DisableExplicitGC', '-XX:+PerfDisableSharedMem'];
    args.push('-XX:CICompilerCount=2');
    if (ram > 4096) notes.push('lightManyRam');
    return { args, gc: 'G1GC', notes };
  }

  return { args: [], gc: null, notes };
}

/** RAM ve Java'ya göre önerilen profil */
function recommendedPreset({ javaMajor, ramMb }) {
  if (ramMb <= 3072) return 'light';
  if (ramMb >= 8192 && javaMajor >= 21) return 'lowLatency';
  return 'largeModpack';
}

/**
 * Başlatmada kullanılacak son argümanlar: profil bayrakları + kullanıcının kendi argümanları (sonra gelir, üstün gelir).
 * Kullanıcı kendisi GC seçmişse profil atlanır.
 */
function buildJvmArgs(preset, customArgs, ctx) {
  const custom = Array.isArray(customArgs) ? customArgs : [];
  if (!PRESETS.includes(preset) || preset === 'none') return { args: custom, applied: null };
  if (custom.some((a) => GC_SELECT_RE.test(a))) return { args: custom, applied: null, skipped: 'customGc' };
  const { args, gc, notes } = presetArgs(preset, ctx);
  return { args: [...args, ...custom], applied: { preset, gc, notes, count: args.length } };
}

module.exports = { PRESETS, presetArgs, recommendedPreset, buildJvmArgs };
