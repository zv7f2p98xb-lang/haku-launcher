const fsp = require('node:fs/promises');
const path = require('node:path');

// ---------------------------------------------------------------------------
// Akıllı çökme analizi
//
// Oyun sıfırdan farklı bir kodla kapanınca: launcher'ın tuttuğu oyun çıktısı, oyun klasöründeki
// en yeni crash-reports/*.txt ve JVM'in hs_err_pid*.log dosyası taranır. Kurallar sırayla denenir,
// ilk eşleşen sonuç kullanıcıya bir çözüm kartı olarak gösterilir.
// ---------------------------------------------------------------------------

const MAX_REPORT_BYTES = 512 * 1024;
const LOG_TAIL_LINES = 400;
const IGNORED_MOD_IDS = new Set(['minecraft', 'forge', 'neoforge', 'fmlcore', 'fabricloader', 'quilt_loader', 'java']);

const uniq = (list) => [...new Set(list.map((s) => s.trim()).filter(Boolean))].slice(0, 8);
const allMatches = (text, re) => [...text.matchAll(re)];

/** Fabric/Quilt "Incompatible mods found" ve Forge/NeoForge eksik bağımlılık mesajlarından mod adları */
function dependencyProblems(text) {
  const problems = [];
  // Fabric: " - Mod 'Sodium' (sodium) 0.5.8 requires version 0.15 or later of mod 'Fabric Loader' (fabricloader)..."
  //         " - Mod 'X' (x) 1.0 requires any version of fabric-api, which is missing!"
  for (const m of allMatches(text, /Mod '([^']+)' \(([\w.-]+)\) [^\s]+ requires (?:any version|version [^\n]*?) of (?:mod )?'?([^',\n(]+?)'?(?: \(([\w.-]+)\))?(?:,| which)/g)) {
    problems.push({ mod: m[1], needs: m[3].trim() });
  }
  // Fabric 0.15+: "Mod 'X' (x) is incompatible with ..." / "Remove mod 'X'"
  for (const m of allMatches(text, /(?:Remove|Replace) mod '([^']+)'/g)) problems.push({ mod: m[1] });
  // Forge / NeoForge: "Mod ID: 'fabric_api', Requested by: 'mymod', Expected range: ..."
  for (const m of allMatches(text, /Mod ID: '([\w.-]+)', Requested by: '([\w.-]+)'/g)) problems.push({ mod: m[2], needs: m[1] });
  // NeoForge 20.4+: "Mod mymod requires othermod 1.2 or above"
  for (const m of allMatches(text, /Mod ([\w.-]+) requires ([\w.-]+) [\d.]+/g)) problems.push({ mod: m[1], needs: m[2] });
  return problems;
}

/** Mixin hatalarında mixin'i getiren modu yakala */
function mixinMods(text) {
  const mods = [];
  // "Mixin [sodium.mixins.json:features.X] from mod sodium" / "...from mod sodium failed"
  for (const m of allMatches(text, /from mod ([\w.-]+)/g)) mods.push(m[1]);
  // "Mixin apply for mod sodium failed"
  for (const m of allMatches(text, /Mixin apply for mod ([\w.-]+) failed/g)) mods.push(m[1]);
  // "Critical injection failure: ... in sodium.mixins.json:..." → yapılandırma dosyasının ön eki
  for (const m of allMatches(text, /\b([a-z0-9_-]+)(?:\.[a-z0-9_-]+)*\.mixins?\.json/gi)) {
    if (!/^(mixins|common|client|main)$/i.test(m[1])) mods.push(m[1]);
  }
  return uniq(mods);
}

/** Forge/NeoForge "Suspected Mods:" satırlarından (ad, modId) çiftleri */
function suspectedModPairs(report) {
  const pairs = [];
  const suspected = /Suspected Mods?:\s*\n?([\s\S]*?)\n\s*\n/.exec(report);
  if (suspected && !/NONE|Unknown/i.test(suspected[1].split('\n')[0])) {
    for (const line of suspected[1].split('\n')) {
      const m = /^\s*([^,\n(]+?)\s*\(([\w.-]+)\)/.exec(line);
      if (m) pairs.push({ name: m[1].trim(), id: m[2].trim() });
    }
  }
  return pairs;
}

/** Forge/NeoForge çökme raporundaki "Suspected Mod(s)" ve "-- MOD x --" bölümleri */
function suspectedMods(report) {
  const mods = suspectedModPairs(report).map((p) => p.name);
  for (const m of allMatches(report, /-- MOD ([\w.-]+) --/g)) mods.push(m[1]);
  return uniq(mods);
}

/** Forge/NeoForge "Mod List:" tablosundan (<dosya>.jar | <Ad> | <modId> | ...) haritası */
function parseModList(report) {
  const map = new Map();
  if (!report) return map;
  for (const m of allMatches(report, /^\s*([^|\n]+\.jar)\s*\|\s*([^|\n]+?)\s*\|\s*([^|\n]+?)\s*\|/gm)) {
    const file = m[1].trim();
    const displayName = m[2].trim();
    const modId = m[3].trim();
    if (!file || file.startsWith('/') || /[\\/]/.test(file)) continue;
    if (IGNORED_MOD_IDS.has(modId.toLowerCase())) continue;
    const entry = { name: displayName, id: modId, file };
    map.set(displayName.toLowerCase(), entry);
    map.set(modId.toLowerCase(), entry);
  }
  return map;
}

/**
 * Şüpheli mod adlarını <gameDir>/mods klasöründeki gerçek .jar dosyalarıyla eşleştirir.
 * Yalnızca mods/ klasöründe fiziksel olarak bulunan, çekirdek/JiJ olmayan .jar dosyalarını döner.
 */
async function resolveModFiles(gameDir, modNames, report) {
  if (!gameDir || !modNames?.length) return [];
  const entries = await fsp.readdir(path.join(gameDir, 'mods')).catch(() => []);
  const activeJars = new Map();
  for (const name of entries) {
    if (name.toLowerCase().endsWith('.jar')) activeJars.set(name.toLowerCase(), name);
  }
  if (!activeJars.size) return [];

  const modListMap = parseModList(report);
  const idByName = new Map(suspectedModPairs(report).map((p) => [p.name.toLowerCase(), p.id]));
  const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

  const results = [];
  const seenFiles = new Set();

  for (const modName of modNames) {
    const lower = modName.toLowerCase();
    if (IGNORED_MOD_IDS.has(lower)) continue;

    const mappedId = idByName.get(lower);
    const entry = modListMap.get(lower) ?? (mappedId ? modListMap.get(mappedId.toLowerCase()) : null);
    let matchedJar = null;

    if (entry && activeJars.has(entry.file.toLowerCase())) {
      matchedJar = activeJars.get(entry.file.toLowerCase());
    } else {
      const needle = norm(mappedId ?? modName);
      if (needle.length >= 3) {
        const matches = [];
        for (const jar of activeJars.values()) {
          if (norm(jar.slice(0, -4)).startsWith(needle)) matches.push(jar);
        }
        if (matches.length === 1) matchedJar = matches[0];
      }
    }

    if (!matchedJar) continue;
    const key = matchedJar.toLowerCase();
    if (seenFiles.has(key)) continue;
    seenFiles.add(key);
    results.push({ name: entry?.name ?? modName, file: matchedJar });
    if (results.length >= 6) break;
  }

  return results;
}

/** "class file version 65.0" → Java 21 */
function javaFromClassVersion(text) {
  const m = /class file version (\d+)(?:\.\d+)?/.exec(text);
  return m ? Number(m[1]) - 44 : null;
}

// Sırası önemli: ilk eşleşen kural kazanır
const RULES = [
  {
    id: 'outOfMemory',
    action: 'ram',
    test: (t) => /java\.lang\.OutOfMemoryError|GC overhead limit exceeded|Java heap space/.test(t),
  },
  {
    id: 'heapReserve',
    action: 'ram',
    test: (t) => /Could not reserve enough space for (?:object heap|\d+KB object heap)|Invalid (?:maximum|initial) heap size|Initial heap size set to a larger value than the maximum/.test(t),
  },
  {
    // Eski LaunchWrapper (1.12.2 Forge vb.) Java 9+ ile açılınca: AppClassLoader artık URLClassLoader değil.
    // wrongModVersion/corruptFiles'tan önce gelmeli; aksi hâlde yanlış karta düşer.
    id: 'legacyJava',
    action: 'java8',
    test: (t) =>
      /AppClassLoader[^\n]{0,200}cannot be cast to[^\n]{0,120}URLClassLoader/.test(t) ||
      (/net\.minecraft\.launchwrapper\.Launch/.test(t) && /java\.lang\.ClassCastException/.test(t)),
    details: () => ({ requiredJava: 8 }),
  },
  {
    id: 'wrongJava',
    action: 'java',
    test: (t) => /UnsupportedClassVersionError|has been compiled by a more recent version of the Java Runtime/.test(t),
    details: (t) => ({ requiredJava: javaFromClassVersion(t) }),
  },
  {
    id: 'missingDependency',
    action: 'mods',
    test: (t) => /ModResolutionException|Incompatible mods? (?:set )?found|Missing or unsupported mandatory dependencies|requires any version of|which is missing!|Mod ID: '[\w.-]+', Requested by/.test(t),
    details: (t) => {
      const problems = dependencyProblems(t);
      return { mods: uniq(problems.map((p) => p.mod)), needs: uniq(problems.map((p) => p.needs).filter(Boolean)) };
    },
  },
  {
    id: 'duplicateMod',
    action: 'mods',
    test: (t) => /Found duplicate mods?|DuplicateModsFoundException|Duplicate mods? found|Mod ID '[\w.-]+' from mod files?/.test(t),
    details: (t) => ({ mods: uniq(allMatches(t, /(?:duplicate mods?:?|Mod ID) '?([\w.-]+)'?/gi).map((m) => m[1])) }),
  },
  {
    id: 'mixinFailure',
    action: 'mods',
    test: (t) => /MixinApplyError|MixinTransformerError|Mixin apply (?:for mod [\w.-]+ )?failed|Critical injection failure|InvalidInjectionException|MixinPreProcessorException/.test(t),
    details: (t) => ({ mods: mixinMods(t) }),
  },
  {
    id: 'wrongModVersion',
    action: 'mods',
    // Mod başka bir Minecraft/loader sürümü için derlenmiş
    test: (t) => /java\.lang\.(?:NoSuchMethodError|NoSuchFieldError|NoClassDefFoundError|AbstractMethodError)|ClassNotFoundException: net\.minecraft/.test(t),
    details: (t, report) => ({ mods: uniq([...suspectedMods(report), ...mixinMods(t)]) }),
  },
  {
    id: 'graphicsDriver',
    action: 'drivers',
    test: (t) => /Pixel format not accelerated|GLFW error 65542|WGL: The driver does not appear to support OpenGL|Failed to create OpenGL context|EXCEPTION_ACCESS_VIOLATION[\s\S]{0,4000}(?:atio6axx|ig[0-9a-z]+icd|nvoglv|amdxc|OpenGL)/i.test(t),
  },
  {
    id: 'corruptFiles',
    action: 'repair',
    test: (t) => /Could not find or load main class|java\.util\.zip\.ZipException|Error: Unable to access jarfile|invalid LOC header|java\.lang\.ClassNotFoundException: net\.(?:fabricmc|minecraftforge|neoforged)/.test(t),
  },
  {
    id: 'manualCrash',
    action: null,
    test: (t) => /Manually triggered debug crash/.test(t),
  },
  {
    id: 'nativeCrash',
    action: 'drivers',
    test: (t) => /EXCEPTION_ACCESS_VIOLATION|SIGSEGV|A fatal error has been detected by the Java Runtime Environment/.test(t),
  },
  {
    id: 'configAccessDenied',
    action: null,
    // Windows'ta antivirüs/Defender veya dosya kilidi NightConfig atomik config yazımını engelledi
    test: (t) =>
      /(?:WritingException:\s*Failed to write \(REPLACE_ATOMIC\) the config to:|java\.nio\.file\.AccessDeniedException:[^\n]*(?:\.toml|\.new\.tmp))/i.test(t),
  },
  {
    id: 'modCrash',
    action: 'mods',
    // Mod adını taşıyan bir rapor ama yukarıdaki türlerden değil
    test: (t, report) => suspectedMods(report).length > 0,
    details: (t, report) => ({ mods: suspectedMods(report) }),
  },
];

/** startedAt'ten sonra yazılmış en yeni dosya (yoksa null) */
async function newestFile(dir, pattern, startedAt) {
  const names = await fsp.readdir(dir).catch(() => []);
  let best = null;
  for (const name of names) {
    if (!pattern.test(name)) continue;
    const full = path.join(dir, name);
    const stat = await fsp.stat(full).catch(() => null);
    if (!stat?.isFile() || stat.mtimeMs < startedAt - 5000) continue;
    if (!best || stat.mtimeMs > best.mtimeMs) best = { name, path: full, mtimeMs: stat.mtimeMs, size: stat.size };
  }
  return best;
}

async function readHead(file) {
  const handle = await fsp.open(file.path, 'r');
  try {
    const length = Math.min(file.size, MAX_REPORT_BYTES);
    const buf = Buffer.alloc(length);
    await handle.read(buf, 0, length, 0);
    return buf.toString('utf8');
  } finally {
    await handle.close();
  }
}

/**
 * @param {{ gameDir: string, startedAt: number, logs: {level:string,text:string}[], code: number }} input
 */
async function analyzeCrash({ gameDir, startedAt, logs, code }) {
  const logTail = logs
    .slice(-LOG_TAIL_LINES)
    .map((l) => l.text)
    .join('\n');

  const reportFile = await newestFile(path.join(gameDir, 'crash-reports'), /^crash-.*\.txt$/i, startedAt);
  const jvmFile = await newestFile(gameDir, /^hs_err_pid\d+\.log$/i, startedAt);
  const report = reportFile ? await readHead(reportFile).catch(() => '') : '';
  const jvm = jvmFile ? await readHead(jvmFile).catch(() => '') : '';

  // Önce log, sonra rapor ve JVM dosyası: hepsi birlikte taranır
  const haystack = `${logTail}\n${report}\n${jvm.slice(0, 16 * 1024)}`;
  const rule = RULES.find((r) => r.test(haystack, report));
  const details = rule?.details ? rule.details(haystack, report) : {};
  if (Array.isArray(details.mods) && details.mods.length > 0) {
    details.modFiles = await resolveModFiles(gameDir, details.mods, report);
  }
  const description = /^Description: (.+)$/m.exec(report)?.[1]?.trim() ?? null;
  // Raporun ilk istisna satırı (kısa özet için)
  const exception = /^((?:[a-z][\w$]*\.)+[A-Z][\w$]*(?:Exception|Error)\b[^\n]*)/m.exec(report || logTail)?.[1]?.slice(0, 300) ?? null;

  return {
    reason: rule?.id ?? 'unknown',
    action: rule?.action ?? null,
    details,
    code,
    description,
    exception,
    crashReport: reportFile ? { name: reportFile.name, path: reportFile.path, text: report } : null,
    jvmReport: jvmFile ? { name: jvmFile.name, path: jvmFile.path } : null,
    logTail,
    at: Date.now(),
  };
}

module.exports = { analyzeCrash, RULES, resolveModFiles };
