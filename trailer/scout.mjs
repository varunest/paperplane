// Layout scouting: node trailer/scout.mjs views.json [aspect]
// views.json: [{name, pos:[x,y,z], look:[x,y,z], p, fov, focus?}]
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { startServer, openPage, ROOT } from './lib.mjs';

const views = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const aspect = process.argv[3] ?? '16x9';
const { server, url } = await startServer(5198);
const { browser, page } = await openPage(url, aspect);
for (const v of views) {
  const t0 = Date.now();
  const r = await page.evaluate((v) => window.__trailer.scout(v), v);
  await page.screenshot({ path: resolve(ROOT, 'trailer/scout', `${v.name}.jpg`), type: 'jpeg', quality: 80 });
  console.log(v.name, JSON.stringify(r), `${Date.now() - t0} ms`);
}
await browser.close();
await server.close();
