const { app, protocol } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { Readable } = require('node:stream');

/**
 * haku-media:// — webSecurity'yi kapatmadan yerel videoları sunan özel protokol.
 *
 * Yalnızca şu dosyalar sunulur:
 *   haku-media://background/<dosya-adı>            → userData/backgrounds
 *   haku-media://gallery/<dosya-adı>               → userData/wallpapers (Haku Galerisi, electron/gallery.js)
 *   haku-media://screenshot/<kapsam>/<dosya-adı>   → oyun klasörlerindeki screenshots (game/screenshots.js)
 * Video ileri sarma ve döngü için HTTP Range (206) istekleri desteklenir.
 */
const MEDIA_SCHEME = 'haku-media';

const MIME_TYPES = {
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
};

const ALLOWED_EXTENSIONS = new Set(Object.keys(MIME_TYPES));

// Sadece harf, rakam, nokta, tire ve alt çizgi: "../" gibi yol kaçışları imkânsız
const SAFE_NAME = /^[A-Za-z0-9._-]+$/;

const backgroundsDir = () => path.join(app.getPath('userData'), 'backgrounds');
const galleryDir = () => path.join(app.getPath('userData'), 'wallpapers');

/** app 'ready' olmadan ÖNCE çağrılmalı. */
function registerMediaScheme() {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: MEDIA_SCHEME,
      privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true },
    },
  ]);
}

const notFound = () => new Response('Not found', { status: 404 });

async function serveMedia(request) {
  const url = new URL(request.url);
  if (url.host === 'screenshot') {
    // Oyun modülleri yalnızca ilk ekran görüntüsü isteğinde yüklenir
    const { serveScreenshot } = require('./game/screenshots');
    return (await serveScreenshot(url)) ?? notFound();
  }
  if (url.host !== 'background' && url.host !== 'gallery') return notFound();

  const name = decodeURIComponent(url.pathname.replace(/^\/+/, ''));
  const mime = MIME_TYPES[path.extname(name).toLowerCase()];
  if (!SAFE_NAME.test(name) || name.startsWith('.') || !mime) return notFound();

  const filePath = path.join(url.host === 'gallery' ? galleryDir() : backgroundsDir(), name);
  let size;
  try {
    const stat = await fs.promises.stat(filePath);
    if (!stat.isFile()) return notFound();
    size = stat.size;
  } catch {
    return notFound();
  }

  // Not: <video loop> döngü noktasındaki takılma bu protokolden kaynaklanmaz (file:// ile de
  // aynı ölçüldü); Chromium'un başa seek etmesinden kaynaklanır. Çözümü LiveBackground.jsx'te.
  const baseHeaders = {
    'Content-Type': mime,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-cache',
  };

  const range = request.headers.get('range');
  if (!range) {
    return new Response(Readable.toWeb(fs.createReadStream(filePath)), {
      status: 200,
      headers: { ...baseHeaders, 'Content-Length': String(size) },
    });
  }

  // "bytes=start-end", "bytes=start-" veya "bytes=-sonEk"
  const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
  let start;
  let end;
  if (match && match[1] !== '') {
    start = Number(match[1]);
    end = match[2] === '' ? size - 1 : Math.min(Number(match[2]), size - 1);
  } else if (match && match[2] !== '') {
    start = Math.max(0, size - Number(match[2]));
    end = size - 1;
  }

  if (start === undefined || start > end || start >= size) {
    return new Response(null, {
      status: 416,
      headers: { ...baseHeaders, 'Content-Range': `bytes */${size}` },
    });
  }

  return new Response(Readable.toWeb(fs.createReadStream(filePath, { start, end })), {
    status: 206,
    headers: {
      ...baseHeaders,
      'Content-Length': String(end - start + 1),
      'Content-Range': `bytes ${start}-${end}/${size}`,
    },
  });
}

/** app 'ready' olduktan SONRA çağrılmalı. */
function handleMediaProtocol() {
  protocol.handle(MEDIA_SCHEME, (request) =>
    serveMedia(request).catch(() => new Response('Internal error', { status: 500 })),
  );
}

module.exports = {
  MEDIA_SCHEME,
  ALLOWED_EXTENSIONS,
  backgroundsDir,
  galleryDir,
  registerMediaScheme,
  handleMediaProtocol,
};
