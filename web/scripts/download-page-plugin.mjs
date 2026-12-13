import { cpSync, existsSync, readFileSync, statSync } from 'node:fs';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const webRoot = resolve(here, '..');
const downloadSourceDir = resolve(webRoot, '../deploy/frontend/download');

const LINK_PREVIEW_UA =
  /WhatsApp|facebookexternalhit|Facebot|TelegramBot|Twitterbot|LinkedInBot|Slackbot|Discordbot|SkypeUriPreview|line-poker/i;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.json': 'application/json; charset=utf-8',
  '.apk': 'application/vnd.android.package-archive',
};

function attachDownloadMiddleware(middlewares) {
  middlewares.use((req, res, next) => {
    const rawUrl = req.url ?? '';
    const [pathname, query = ''] = rawUrl.split('?');
    if (pathname === '/download') {
      res.statusCode = 308;
      res.setHeader('Location', query ? `/download/?${query}` : '/download/');
      res.end();
      return;
    }
    if (!pathname.startsWith('/download/')) {
      next();
      return;
    }
    const ua = String(req.headers['user-agent'] ?? '');
    const isRoot = pathname === '/download/' || pathname === '/download/index.html';
    const rel = isRoot ? (LINK_PREVIEW_UA.test(ua) ? 'preview.html' : 'index.html') : pathname.slice('/download/'.length);
    const target = resolve(downloadSourceDir, rel);
    if (target !== downloadSourceDir && !target.startsWith(downloadSourceDir + sep)) {
      res.statusCode = 404;
      res.end('Not found');
      return;
    }
    if (!existsSync(target) || !statSync(target).isFile()) {
      res.statusCode = 404;
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.end('Not found');
      return;
    }
    const ext = extname(target).toLowerCase();
    res.statusCode = 200;
    res.setHeader('Content-Type', MIME[ext] ?? 'application/octet-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Vary', 'User-Agent');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (ext === '.apk') {
      res.setHeader('Content-Disposition', 'attachment; filename="masterdriver.apk"');
    }
    res.end(readFileSync(target));
  });
}

/**
 * Serves `/download/` as an independent static page in local Vite dev/preview and copies
 * `deploy/frontend/download` into `web/dist/download` for the production web nginx image.
 * Skipped during native Capacitor builds (`vite build --mode app` -> `web/dist-app`).
 */
export function downloadPagePlugin() {
  return {
    name: 'masterdriver-download-page',
    configureServer(server) {
      attachDownloadMiddleware(server.middlewares);
    },
    configurePreviewServer(server) {
      attachDownloadMiddleware(server.middlewares);
    },
    closeBundle() {
      const destDir = resolve(webRoot, 'dist/download');
      cpSync(downloadSourceDir, destDir, { recursive: true });
    },
  };
}
