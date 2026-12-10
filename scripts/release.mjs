// Yeni sürüm yayınlar: sürümü artırır, kurulumu derler, commit + push yapar ve
// özel GitHub reposunda bir Release oluşturur. Kurulu Haku bu Release'i görüp kendini günceller.
//
// Kullanım:  npm run release -- patch "Değişiklik notları"
//            npm run release -- minor
//            npm run release -- 1.4.0 "Notlar"
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
// Windows'ta .cmd dosyaları (npm, npx) yalnızca kabukla çalışır; onların argümanlarında boşluk yok.
// git ve gh ise kabuksuz çalıştırılır: boşluklu argümanlar (notlar, başlık, yol) doğru aktarılır.
const isWin = process.platform === 'win32';
const run = (cmd, args) => execFileSync(cmd, args, { cwd: root, stdio: 'inherit' });
const runShell = (cmd, args) => execFileSync(cmd, args, { cwd: root, stdio: 'inherit', shell: isWin });
const out = (cmd, args) => execFileSync(cmd, args, { cwd: root, encoding: 'utf8' }).trim();

const ghPaths = ['gh', 'C:\\Program Files\\GitHub CLI\\gh.exe'];
const gh = ghPaths.find((p) => {
  try {
    execFileSync(p, ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
});
if (!gh) {
  console.error('GitHub CLI bulunamadı. Kur: winget install --id GitHub.cli -e');
  process.exit(1);
}

const [bump = 'patch', ...noteParts] = process.argv.slice(2);
const notes = noteParts.join(' ') || 'Haku Launcher güncellemesi.';

if (out('git', ['status', '--porcelain'])) {
  console.error('Commit edilmemiş değişiklikler var. Önce commit et, sonra yayınla.');
  process.exit(1);
}

// 1) Sürümü artır (git etiketi gh release ile oluşur)
if (!/^(patch|minor|major|\d+\.\d+\.\d+)$/.test(bump)) {
  console.error(`Geçersiz sürüm: ${bump} (patch | minor | major | 1.2.3)`);
  process.exit(1);
}
runShell('npm', ['version', bump, '--no-git-tag-version']);
const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const tag = `v${version}`;
console.log(`\n>> Haku ${version} derleniyor…\n`);

// 2) Kurulum dosyasını derle (yayınlamayı electron-builder'a bırakmıyoruz)
runShell('npx', ['vite', 'build']);
runShell('npx', ['electron-builder', '--win', '--publish', 'never']);

const releaseDir = path.join(root, 'release');
const exe = `Haku-Launcher-Setup-${version}.exe`;
const files = [exe, `${exe}.blockmap`, 'latest.yml'].map((f) => path.join(releaseDir, f));
for (const f of files) {
  if (!fs.existsSync(f)) {
    console.error(`Beklenen dosya yok: ${f}`);
    process.exit(1);
  }
}

// 3) Sürüm değişikliğini commit et ve gönder
run('git', ['add', 'package.json', 'package-lock.json']);
run('git', ['commit', '-m', `Sürüm ${version}`]);
run('git', ['push']);

// 4) Release oluştur ve dosyaları yükle
run(gh, ['release', 'create', tag, ...files, '--title', `Haku ${version}`, '--notes', notes, '--target', out('git', ['rev-parse', 'HEAD'])]);
console.log(`\n>> Yayınlandı: ${tag}. Kurulu Haku birkaç saniye içinde (ya da Ayarlar → Updates'ten) güncellemeyi bulur.`);
