// @ts-check
// The stage of the backlog check film: the app built for the camera, and one small server for it and for the stand-in Jira
// pages (stage/*.html), on one origin so a page can hold the app's own surfaces in frames.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const HERE = dirname(fileURLToPath(import.meta.url));
export const ROOT = resolve(HERE, '..', '..');
const APP = join(ROOT, 'forge', 'static', 'app');
const TYPES = /** @type {Record<string, string>} */ ({ '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png' });

/**
 * Builds the UI. `fixture` = the scripted shop (drafts only); `local` = the real core behind http-bridge.js.
 * @param {'fixture' | 'local'} mode @param {number} [port] the local Forge's port
 */
export function buildUi(mode, port) {
  const dist = join(tmpdir(), `dowser-film-ui-${mode}`);
  execFileSync(process.execPath, [join(APP, 'node_modules', 'vite', 'bin', 'vite.js'), 'build', '--config', join(HERE, 'vite.config.mjs'),
    '--mode', mode === 'local' ? 'local-forge' : 'fixture', '--outDir', dist, '--emptyOutDir', '--logLevel', 'error'],
  { cwd: APP, stdio: 'inherit', env: { ...process.env, ...(port ? { VITE_DOWSER_LOCAL_PORT: String(port), FILM_RECORDING: join(HERE, 'out', 'facts.json') } : {}) } });
  return dist;
}

/**
 * @param {string} dist @param {() => Record<string, unknown>} data what the stand-in pages show, served at /stage/data.json
 * @returns {Promise<{url: string, stop: () => void}>}
 */
export async function serve(dist, data) {
  const pages = join(HERE, 'stage');
  const server = createServer((q, s) => {
    const p = decodeURIComponent(new URL(q.url ?? '/', 'http://x').pathname);
    const send = (/** @type {string} */ type, /** @type {string | Buffer} */ body) => { s.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' }); s.end(body); };
    if (p === '/stage/data.json') { send(TYPES['.json'], JSON.stringify(data())); return; }
    const [root, rel] = p.startsWith('/stage/') ? [pages, p.slice(7)] : [dist, p.slice(1) || 'index.html'];
    const file = resolve(root, rel);
    if (!file.startsWith(root + sep) || !existsSync(file)) { s.writeHead(404); s.end(); return; }
    send(TYPES[extname(file)] ?? 'application/octet-stream', readFileSync(file));
  });
  await new Promise((r) => { server.listen(0, '127.0.0.1', () => r(undefined)); });
  const { port } = /** @type {import('node:net').AddressInfo} */ (server.address());
  return { url: `http://127.0.0.1:${port}`, stop: () => { server.closeAllConnections(); server.close(); } };
}
