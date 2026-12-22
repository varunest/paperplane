// DEV ONLY: contact sheets of one figure in the studio (dev/cast-studio.js).
//   node dev/cast.mjs <module path> <out.jpg> '<json list of stills>' [--cols=4]
// A still: {"t":1.2,"yaw":30,"pitch":10,"dist":1.2,"look":[x,y,z],"w":480,"h":480,"fov":32}, in time order.
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2), cols = Number(args.find((a) => a.startsWith('--cols='))?.slice(7) ?? 4);
const [mod, out, list] = args.filter((a) => !a.startsWith('--'));
const stills = JSON.parse(list ?? '[{"yaw":30},{"yaw":120},{"yaw":210},{"yaw":300}]');
const server = await createServer({ root: ROOT, configFile: resolve(ROOT, 'vite.config.js'), ...(process.env.VITE_CACHE ? { cacheDir: process.env.VITE_CACHE } : {}), server: { fs: { strict: false }, port: 5400 + Math.floor(Math.random() * 400), open: false, hmr: false, watch: null }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
try {
  const page = await browser.newPage({ viewport: { width: 480, height: 480 } });
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type()) && !m.text().includes('GPU stall')) console.log(m.text().slice(0, 1500)); });
  page.on('pageerror', (e) => console.log('pageerror', e.stack));
  await page.goto(`${server.resolvedUrls.local[0]}dev/cast.html?still&mod=${encodeURIComponent('/' + mod.replace(/^\/+/, ''))}`);
  await page.waitForFunction(() => window.__ready, null, { timeout: 60000 });
  const url = await page.evaluate(async ({ stills, cols }) => {
    const shots = [];
    for (const s of stills) { const im = new Image(); im.src = window.__still(s); await im.decode(); shots.push(im); }
    const w = shots[0].width, h = shots[0].height, c = document.createElement('canvas');
    c.width = w * Math.min(cols, shots.length); c.height = h * Math.ceil(shots.length / cols);
    shots.forEach((im, i) => c.getContext('2d').drawImage(im, (i % cols) * w, Math.floor(i / cols) * h));
    return c.toDataURL('image/jpeg', 0.92);
  }, { stills, cols });
  writeFileSync(out, Buffer.from(url.split(',')[1], 'base64'));
  console.log(out, JSON.stringify(await page.evaluate(() => { const r = window.__info(); return { calls: r.calls, tris: r.triangles }; })));
} finally { await browser.close(); await server.close(); }
