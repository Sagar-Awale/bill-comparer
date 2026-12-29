import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('.', import.meta.url)));
const publicDir = resolve(root, 'public');
const srcDir = resolve(root, 'src');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.pdf': 'application/pdf',
  '.json': 'application/json; charset=utf-8',
};

function resolveRequestPath(urlPathname) {
  const clean = decodeURIComponent(urlPathname.split('?')[0]);
  if (clean === '/' || clean === '/index.html') {
    return resolve(publicDir, 'index.html');
  }
  if (clean.startsWith('/src/')) {
    const target = resolve(srcDir, normalize(clean.slice('/src/'.length)).replace(/^(\.\.(\/|\\|$))+/, ''));
    if (target.startsWith(srcDir)) return target;
    return null;
  }
  const target = resolve(publicDir, normalize(clean.slice(1)).replace(/^(\.\.(\/|\\|$))+/, ''));
  if (target.startsWith(publicDir)) return target;
  return null;
}

export function startServer(port = Number(process.env.PORT) || 4173) {
  const server = createServer(async (req, res) => {
    const filePath = resolveRequestPath(req.url || '/');
    if (!filePath) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Forbidden');
      return;
    }

    try {
      const content = await readFile(filePath);
      const mime = MIME_TYPES[extname(filePath)] || 'application/octet-stream';
      res.writeHead(200, {
        'Content-Type': mime,
        'Cache-Control': 'no-store',
      });
      res.end(content);
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
    }
  });

  return new Promise((resolvePromise) => {
    server.listen(port, '127.0.0.1', () => {
      const address = server.address();
      resolvePromise({ server, port: address.port });
    });
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { port } = await startServer();
  console.log(`Bill comparer running locally at http://127.0.0.1:${port}`);
  console.log('All PDF reading and comparison stays in your browser (offline, no network calls).');
}
