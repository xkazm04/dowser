// The app's own build for the camera: the same source and the same bridge stand-ins, with small changes made in memory (no
// app file is touched): the map draws at up to four device pixels per CSS pixel instead of two, so a close-up stays sharp;
// the running map is reachable as window.__map, so the camera can follow an agent; and the player's recording is the one the
// film was built from (FILM_RECORDING). Nothing a viewer sees is different.
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const APP = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', 'forge', 'static', 'app');
const base = (await import(pathToFileURL(resolve(APP, 'vite.config.js')).href)).default;

/** @param {string} code @param {string} from @param {string} to */
const swap = (code, from, to) => { if (!code.includes(from)) throw new Error(`film build: the app no longer has "${from}"`); return code.replace(from, () => to); };

export default (/** @type {any} */ env) => {
  const c = base(env), recording = process.env.FILM_RECORDING;
  c.root = APP;
  c.plugins.push({
    name: 'film-camera', enforce: 'pre',
    transform(/** @type {string} */ code, /** @type {string} */ id) {
      const file = id.replaceAll('\\', '/');
      if (file.endsWith('/field/FieldMap.jsx')) return swap(swap(code, 'Math.min(2, window.devicePixelRatio || 1)', 'Math.min(4, window.devicePixelRatio || 1)'), 'stage.current = s;', 'stage.current = s; window.__map = s;');
      if (recording && file.endsWith('/src/replay/index.js')) return swap(code, "import.meta.glob('./recorded-run.json', { import: 'default' })", `{ './recorded-run.json': async () => (window.__noRecording ? new Promise(() => {}) : ${JSON.stringify(JSON.parse(readFileSync(recording, 'utf8')).recording)}) }`);
      // Jira's answer for a ticket's own text: the local bridge has none, so the page would say Jira did not return it
      if (file.endsWith('/src/dev/http-bridge.js')) return `${code}\nexport async function requestJira(path) { const d = await (await fetch('/stage/data.json')).json(), t = d.issues[/issue\\/([^?]+)/.exec(path)?.[1]]; return new Response(JSON.stringify({ fields: { summary: t?.summary, description: t?.description } }), { status: t ? 200 : 404 }); }\n`;
      return undefined;
    },
  });
  return c;
};
