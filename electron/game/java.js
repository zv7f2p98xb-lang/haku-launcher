const { app } = require('electron');
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { managedBinDirs, runtimesDir } = require('./runtimes');

const isWin = process.platform === 'win32';
const JAVA = isWin ? 'java.exe' : 'java';
const JAVAW = isWin ? 'javaw.exe' : 'java';

/** Gereken ana sürüm için Adoptium (Temurin) JRE indirme sayfası */
function adoptiumUrl(major) {
  const os = isWin ? 'windows' : process.platform === 'darwin' ? 'mac' : 'linux';
  const arch = process.arch === 'arm64' ? 'aarch64' : 'x64';
  return `https://adoptium.net/temurin/releases/?version=${major}&os=${os}&arch=${arch}&package=jre`;
}

/** 'version "21.0.2"' → 21, 'version "1.8.0_391"' → 8 */
function parseJavaVersion(output) {
  const m = /version "([^"]+)"/.exec(output);
  if (!m) return null;
  const version = m[1];
  const parts = version.split(/[._+-]/).map(Number);
  const major = parts[0] === 1 ? parts[1] : parts[0];
  if (!Number.isInteger(major)) return null;
  return { version, major, is64Bit: /64-Bit/i.test(output) };
}

/** Aynı klasörde javaw varsa onu tercih et: Windows'ta konsol penceresi açmaz. */
function preferJavaw(javaPath) {
  if (!isWin) return javaPath;
  const w = path.join(path.dirname(javaPath), JAVAW);
  return fs.existsSync(w) ? w : javaPath;
}

/** -version çıktısı için java.exe daha güvenilir (javaw bazı sistemlerde hiçbir şey yazmaz). */
function preferJavaConsole(javaPath) {
  const c = path.join(path.dirname(javaPath), JAVA);
  return fs.existsSync(c) ? c : javaPath;
}

const probeCache = new Map();

/**
 * Verilen Java'yı çalıştırıp sürümünü öğrenir.
 * @returns {Promise<{ path: string, version: string, major: number, is64Bit: boolean } | null>}
 */
async function probeJava(javaPath) {
  let stat;
  try {
    stat = await fsp.stat(javaPath);
    if (!stat.isFile()) return null;
  } catch {
    return null;
  }

  const key = `${javaPath.toLowerCase()}|${stat.mtimeMs}`;
  if (probeCache.has(key)) return probeCache.get(key);

  const result = await new Promise((resolve) => {
    execFile(preferJavaConsole(javaPath), ['-version'], { timeout: 10000, windowsHide: true }, (err, stdout, stderr) => {
      const info = parseJavaVersion(`${stderr}\n${stdout}`);
      resolve(err && !info ? null : info);
    });
  });

  const value = result ? { path: preferJavaw(javaPath), ...result } : null;
  probeCache.set(key, value);
  return value;
}

/** Bir klasörün alt klasörleri (yoksa boş liste) */
async function subdirs(dir) {
  const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => []);
  return entries.filter((e) => e.isDirectory()).map((e) => path.join(dir, e.name));
}

/** Java'nın bulunabileceği yerler: JAVA_HOME, PATH, yaygın kurulum klasörleri, resmi launcher'ın gömülü Java'ları */
async function candidatePaths() {
  const found = new Set();
  const add = (binDir) => found.add(path.join(binDir, JAVAW));

  // Haku'nun indirdiği taşınabilir Java'lar (runtimes/temurin-<n>)
  for (const bin of await managedBinDirs()) add(bin);

  if (process.env.JAVA_HOME) add(path.join(process.env.JAVA_HOME, 'bin'));
  for (const dir of (process.env.PATH ?? '').split(path.delimiter)) if (dir) add(dir);

  if (isWin) {
    const roots = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.ProgramW6432].filter(Boolean);
    const vendors = ['Java', 'Eclipse Adoptium', 'Eclipse Foundation', 'AdoptOpenJDK', 'Temurin', 'Microsoft', 'Zulu', 'Amazon Corretto', 'BellSoft', 'Semeru', 'ojdkbuild'];
    for (const root of new Set(roots)) {
      for (const vendor of vendors) {
        for (const jdk of await subdirs(path.join(root, vendor))) {
          add(path.join(jdk, 'bin'));
          for (const nested of await subdirs(jdk)) add(path.join(nested, 'bin')); // ör. Zulu\zulu-17\bin
        }
      }
    }

    // Resmi Minecraft Launcher'ın indirdiği Java'lar: runtime\<ad>\windows-x64\<ad>\bin
    const runtimeRoots = [
      path.join(app.getPath('appData'), '.minecraft', 'runtime'),
      path.join(process.env.LOCALAPPDATA ?? '', 'Packages', 'Microsoft.4297127D64EC6_8wekyb3d8bbwe', 'LocalCache', 'Local', 'runtime'),
      path.join(process.env['ProgramFiles(x86)'] ?? '', 'Minecraft Launcher', 'runtime'),
    ];
    for (const rr of runtimeRoots) {
      for (const component of await subdirs(rr)) {
        for (const platform of await subdirs(component)) {
          for (const runtime of await subdirs(platform)) add(path.join(runtime, 'bin'));
        }
      }
    }
  } else {
    for (const jdk of await subdirs('/usr/lib/jvm')) add(path.join(jdk, 'bin'));
    for (const jdk of await subdirs('/Library/Java/JavaVirtualMachines')) add(path.join(jdk, 'Contents', 'Home', 'bin'));
  }

  return [...found];
}

/** Sistemdeki tüm çalışan Java kurulumları, yeniden eskiye */
async function findJavaInstallations() {
  const probed = await Promise.all((await candidatePaths()).map(probeJava));
  const unique = new Map();
  const managedRoot = runtimesDir().toLowerCase() + path.sep;
  for (const j of probed) {
    if (j && !unique.has(j.path.toLowerCase())) unique.set(j.path.toLowerCase(), { ...j, managed: j.path.toLowerCase().startsWith(managedRoot) });
  }
  return [...unique.values()].sort((a, b) => b.major - a.major);
}

/**
 * Seçili sürüm için uygun Java'yı bulur.
 * - Ayarlarda yol verilmişse yalnızca o test edilir (kullanıcının seçimi sessizce değiştirilmez).
 * - Verilmemişse gereksinimi karşılayan en düşük ana sürüm seçilir (eski sürümler çok yeni
 *   Java'larda sorun çıkarabildiği için), 64-bit tercih edilir.
 * @returns {Promise<{ ok: true, java, required } | { ok: false, reason: 'notFound' | 'tooOld' | 'customInvalid', java?, required, downloadUrl }>}
 */
async function resolveJava(customPath, required) {
  const fail = (reason, java) => ({ ok: false, reason, java: java ?? null, required, downloadUrl: adoptiumUrl(required) });

  if (customPath) {
    const java = await probeJava(customPath);
    if (!java) return fail('customInvalid');
    if (java.major < required) return fail('tooOld', java);
    return { ok: true, java, required };
  }

  const all = await findJavaInstallations();
  const suitable = all
    .filter((j) => j.major >= required)
    .sort((a, b) => Number(b.is64Bit) - Number(a.is64Bit) || a.major - b.major);

  if (suitable.length) return { ok: true, java: suitable[0], required };
  return all.length ? fail('tooOld', all[0]) : fail('notFound');
}

module.exports = { resolveJava, findJavaInstallations, probeJava, adoptiumUrl };
