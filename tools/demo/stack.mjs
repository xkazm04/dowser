// @ts-check
// The demo stack: the real Forge core (tools/local-forge.mjs on a fresh SQLite file, seeded with e2e/local/seed.json)
// behind the Custom UI (vite --mode local-forge). Starts both, writes their URLs to <tmp>/dowser-demo/stack.json for
// the scene files, and runs until Ctrl+C (or SIGTERM), then stops both process trees. DEMO_SEED names another seed
// file (tools/demo/story-seed.json: the Jira projects of the three-project story).
//
//   node tools/demo/stack.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPO, startLocalForge, startVite } from '../../e2e/lib/servers.mjs';

const dir = join(tmpdir(), 'dowser-demo');
mkdirSync(dir, { recursive: true });
const db = join(dir, 'forge.db');
process.env.DOWSER_LOCAL_MCP_URL ??= 'https://mcp.atlassian.com/forge/68371a5c-644f-4311-b1c8-8d9582995796';
const forge = await startLocalForge({ db, seed: process.env.DEMO_SEED || join(REPO, 'e2e', 'local', 'seed.json') });
const ui = await startVite({ mode: 'local-forge', env: { VITE_DOWSER_LOCAL_PORT: String(forge.port) } });
const info = { db, forge: forge.url, ui: ui.url };
writeFileSync(join(dir, 'stack.json'), `${JSON.stringify(info, null, 2)}\n`);
process.stdout.write(`${JSON.stringify(info)}\n`);
const stop = () => { ui.stop(); forge.stop(); process.exit(0); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
setInterval(() => {}, 1 << 30);
