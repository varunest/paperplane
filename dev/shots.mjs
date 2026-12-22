// DEV ONLY: deterministic stills of the real game, for looking at visual work.
//   node dev/shots.mjs <outDir> [shot ...] [--size=1280x720] [--port=5300]
// Shots: any name in SHOTS below, or a JSON object:
//   '{"name":"x","start":700,"t":3}'                      flight from guide s=700, 3 s in
//   '{"name":"y","start":700,"t":3,"cam":[dx,dy,dz],"look":[dx,dy,dz],"fov":60}'
//        the same moment from a free camera, offsets in m from the plane
//   '{"name":"z","t":2,"pos":[x,y,z],"look":[x,y,z],"p":0.5}'  a free world camera over the title
//        (p: palette progress 0..1; the world streams around `focus` ?? look)
//   '{"name":"w","launch":2.5}'                           the launch cinematic, 2.5 s in
//   '{"name":"v","start":250,"vignette":"dog","t":2.5}'     a crash ending, t seconds in (add "side":10 to come
//        down that many metres to the right of the street, e.g. at a wall for windowCleaner)
//        ("vignette":"tree" comes down in the nearest crown)
//   "crop":[x,y,w,h] (0..1 of the frame) keeps a part of the picture
//   "quality":0|1|2 renders at that quality tier
//   --city=kyoto flies over that city (src/cities)
//   --dpr=2 a retina screen; --jobs=3 pages at a time; CHROMIUM=/path/to/chrome to use another browser
//   add "seq":4,"every":0.25 for several stills over time (name-0, name-1, ...)
// The page clock is stepped by hand (1/30 s a frame) and only the stills are rendered,
// so it works on machines without a GPU.
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS = {
  title: { t: 1 },
  throw: { launch: 3 },
  release: { launch: 5 },
  golden: { start: 40, t: 2 },
  golden2: { start: 250, t: 3 },
  oldtown: { start: 640, t: 2.5 },
  park: { start: 960, t: 2.5 },
  river: { start: 1090, t: 2.5 },
  downtown: { start: 1420, t: 2.5 },
  cafe: { start: 1760, t: 2.5 },
  plaza: { start: 1900, t: 2.5 },
  plane: { start: 250, t: 3, cam: [1.1, 0.7, 1.6], look: [0, 0, 0], fov: 40 },
  aerial: { t: 0.5, pos: [60, 95, -120], look: [150, 10, -420], p: 0.1 },
  street: { t: 0.5, pos: [4, 2.2, -60], look: [0, 6, -160], p: 0.15 },
};

const args = process.argv.slice(2);
const opt = (k, d) => args.find((a) => a.startsWith(`--${k}=`))?.split('=')[1] ?? d;
const [outDir, ...names] = args.filter((a) => !a.startsWith('--'));
const city = opt('city', ''); // which city (src/cities), else the first
const [W, H] = opt('size', '1280x720').split('x').map(Number);
mkdirSync(outDir, { recursive: true });
const jobs = (names.length ? names : Object.keys(SHOTS)).map((n) => (n.startsWith('{') ? JSON.parse(n) : { name: n, ...SHOTS[n] }));

const server = await createServer({ ...(process.env.VITE_CACHE ? { cacheDir: process.env.VITE_CACHE } : {}), root: ROOT, configFile: resolve(ROOT, 'vite.config.js'), server: { port: Number(opt('port', 5300)), strictPort: false, open: false, hmr: false, watch: null }, logLevel: 'error' });
await server.listen();
const url = server.resolvedUrls.local[0];
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--mute-audio'] });

const initClock = () => {
  let now = 1000, q = [], id = 1;
  performance.now = () => now;
  window.requestAnimationFrame = (cb) => { q.push([id, cb]); return id++; };
  window.cancelAnimationFrame = (i) => { q = q.filter((e) => e[0] !== i); };
  let seed = 7; // the same "random" touches in every still
  Math.random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  window.__step = (ms) => { now += ms; const l = q; q = []; for (const [, cb] of l) cb(now); };
};

async function shoot(job) {
  const t0 = Date.now();
  const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: Number(opt('dpr', 1)) });
  page.on('console', (m) => { if ((m.type() === 'error' || m.type() === 'warning') && !m.text().includes('GPU stall')) console.log(`[${job.name}]`, m.text().slice(0, 1500)); });
  page.on('pageerror', (e) => console.log(`[${job.name}] pageerror`, e.message));
  await page.addInitScript(initClock);
  const query = new URLSearchParams({ ...(job.start != null ? { start: job.start } : {}), ...(city ? { city } : {}) });
  await page.goto(`${url}?${query}`);
  await page.waitForFunction(() => window.__game, null, { timeout: 60000, polling: 100 });
  // stop drawing; keep simulating
  await page.evaluate((quality) => {
    const a = window.__game.modules.atmosphere;
    a.holdQuality(1e9);
    if (quality != null) a.debug.applyQuality(quality);
    window.__render = a.render.bind(a);
    a.render = () => {};
  }, job.quality ?? null);
  // yields to the event loop between frames, so promises and timers run
  const run = (sec) => page.evaluate(async (n) => {
    for (let i = 0; i < n; i++) { window.__step(1000 / 30); await new Promise((r) => setTimeout(r, 0)); }
  }, Math.max(1, Math.round(sec * 30)));
  await run(1);
  if (job.start != null || job.launch != null) {
    await page.evaluate(() => document.querySelector('.pp-throw').click());
    await page.waitForTimeout(50);
    await page.waitForFunction(() => { window.__step(1000 / 30); return ['launch', 'flight'].includes(window.__game.state.name); }, null, { polling: 30 });
    await run(job.launch ?? (job.vignette ? 1.5 : job.t ?? 2));
    if (job.vignette) {
      await page.evaluate(({ id, side, height }) => {
        const g = window.__game, { story, world } = g.modules, play = story.playVignette;
        story.playVignette = (o) => play({ ...o, id });
        const position = g.flight.position.clone(), v = g.flight.velocity;
        const l = Math.hypot(v.x, v.z) || 1;
        position.x -= (v.z / l) * side; position.z += (v.x / l) * side;
        if (!height) position.y = world.groundHeight?.(position.x, position.z) ?? 0;
        let surface = height ? 'balcony' : 'street';
        if (id === 'tree') { // the nearest crown, hit where it faces the street
          scan: for (let r = 2; r < 40; r += 1) for (let a = 0; a < 6.28; a += 1.5 / r) for (const y of [3, 4.5, 6]) {
            const q = position.clone(); q.x += Math.cos(a) * r; q.z += Math.sin(a) * r; q.y += y;
            if (world.collide(q, 0.3)?.tag === 'tree') { position.copy(q); surface = 'tree'; break scan; }
          }
        }
        if (id === 'windowCleaner') { // a real wall: the first one out from the street that has air behind the letter
          const out = position.clone().sub(g.flight.position).setY(0).normalize(), q = position.clone(); q.y = Math.min(q.y, 14);
          for (let i = 0; i < 80; i++) { q.addScaledVector(out, 0.25); if (world.collide(q, 0.3)) { position.copy(q); break; } }
        }
        g.events.emit('run:end', { position, surface });
      }, { id: job.vignette, side: job.side ?? 0, height: job.vignette === 'windowCleaner' });
      // the scene plans and builds over some frames; then its own clock runs
      await page.evaluate(async () => { for (let i = 0; i < 4000 && window.__game.modules.story.vignette?.building !== false; i++) { window.__step(1000 / 30); await new Promise((r) => setTimeout(r, 0)); } });
      await run(job.t ?? 2);
    }
    await page.waitForTimeout(1800); // the title's CSS fade
  } else await run(job.t ?? 1);

  for (let k = 0; k < (job.seq ?? 1); k++) {
    if (k) await run(job.every ?? 0.25);
    const { png, info } = await page.evaluate(async (job) => {
      const g = window.__game, { camera, renderer, modules: { atmosphere, world } } = g;
      const V = camera.position.constructor;
      const plane = g.flight?.position ?? null;
      let pal = g.palette;
      if (job.pos || job.cam) {
        const free = !!job.pos;
        const o = free || !plane ? new V() : plane;
        const pos = new V(...(job.pos ?? job.cam)).add(o), look = new V(...(job.look ?? [0, 0, 0])).add(o);
        const keep = [camera.position.clone(), camera.quaternion.clone(), camera.fov];
        camera.position.copy(pos); camera.up.set(0, 1, 0); camera.lookAt(look);
        camera.fov = job.fov ?? 60; camera.updateProjectionMatrix(); camera.updateMatrixWorld();
        if (free) {
          const { paletteAt } = await import('/src/core/palette.js');
          const { projectToPath } = await import('/src/core/path.js');
          pal = paletteAt(job.p ?? 0);
          const f = new V(...(job.focus ?? job.look));
          for (let i = 0; i < 60; i++) world.update(projectToPath(f).s, pal, i ? 0 : 1 / 30, f);
        }
        atmosphere.update(pal, job.focus ? new V(...job.focus) : free ? look : plane, 1 / 60);
        window.__restore = () => { camera.position.copy(keep[0]); camera.quaternion.copy(keep[1]); camera.fov = keep[2]; camera.updateProjectionMatrix(); };
      }
      renderer.info.reset();
      window.__render(1 / 30);
      let canvas = document.getElementById('game');
      if (job.crop) {
        const [x, y, w, h] = job.crop, c = document.createElement('canvas');
        c.width = Math.round(canvas.width * w); c.height = Math.round(canvas.height * h);
        c.getContext('2d').drawImage(canvas, -x * canvas.width, -y * canvas.height);
        canvas = c;
      }
      const png = canvas.toDataURL('image/jpeg', 0.92);
      const r = renderer.info.render;
      window.__restore?.();
      return { png, info: { calls: r.calls, tris: r.triangles, s: Math.round(g.flight?.s ?? 0), alive: g.flight?.alive, state: g.state.name } };
    }, job);
    const file = resolve(outDir, `${job.name}${job.seq ? `-${k}` : ''}.jpg`);
    writeFileSync(file, Buffer.from(png.split(',')[1], 'base64'));
    console.log(file, JSON.stringify(info), `${Date.now() - t0} ms`);
  }
  await page.close();
}

// a few pages at a time
const queue = [...jobs];
await Promise.all(Array.from({ length: Number(opt('jobs', 3)) }, async () => { while (queue.length) await shoot(queue.shift()); }));
await browser.close();
await server.close();
