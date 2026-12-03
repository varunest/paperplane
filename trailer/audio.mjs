// Render a cut's soundtrack (the game's own synth, offline): node trailer/audio.mjs <cut>
// -> trailer/frames/<cut>/soundtrack.wav
import { writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { startServer, openPage, ROOT } from './lib.mjs';
const cut = process.argv[2] ?? '16x9';
const { server, url } = await startServer(5150 + Math.floor(Math.random() * 40));
const { browser, page } = await openPage(url, cut);
const t0 = Date.now();
const b64 = await page.evaluate((c) => window.__trailer.audio(c), cut);
mkdirSync(resolve(ROOT, 'trailer/frames', cut), { recursive: true });
const out = resolve(ROOT, 'trailer/frames', cut, 'soundtrack.wav');
writeFileSync(out, Buffer.from(b64, 'base64'));
console.log(`${out} (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
await browser.close();
await server.close();
