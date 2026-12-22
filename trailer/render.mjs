// Render a trailer cut, shot by shot, from the real game (trailer.html).
//
//   node trailer/render.mjs <cut> [--only a,b] [--stills] [--jobs N]
//     cut: 16x9 | 9x16 | newyork | loop | poster
//     --only   re-render just these shots (the other segments are reused)
//     --stills three JPEG stills per shot into trailer/frames/<cut>/stills (fast preview)
//     --jpeg   hand frames to ffmpeg as JPEG 97 instead of PNG (three times as fast without a GPU)
//     --jobs   shots rendered in parallel (separate browser pages), default 2
//
// Every shot renders in a fresh page, so a shot looks the same whether it is
// rendered alone or in the whole cut (the city's life is seeded per page load).
// Each shot becomes a lossless-ish segment (trailer/frames/<cut>/NN_name.mkv);
// assemble.mjs joins them with the audio into the deliverables.
import { spawn } from 'node:child_process';
import { mkdirSync, existsSync, writeFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { startServer, openPage, ROOT, SIZES, FFMPEG } from './lib.mjs';

const args = process.argv.slice(2);
const cut = args[0] ?? '16x9';
const opt = (k, d = null) => { const i = args.indexOf(k); return i >= 0 ? (args[i + 1] ?? true) : d; };
const only = opt('--only') ? String(opt('--only')).split(',') : null;
const jpeg = args.includes('--jpeg');
const stills = args.includes('--stills');
const jobs = Number(opt('--jobs', 2));
const dir = resolve(ROOT, 'trailer/frames', cut);
mkdirSync(dir, { recursive: true });
if (stills) mkdirSync(resolve(dir, 'stills'), { recursive: true });

const { server, url } = await startServer(5196 + Math.floor(Math.random() * 50));
const first = await openPage(url, cut === 'poster' ? '16x9' : cut);
const info = await first.page.evaluate((c) => window.__trailer.setup({ aspect: c }), cut);
await first.browser.close();
writeFileSync(resolve(dir, 'timeline.json'), JSON.stringify(info, null, 1));
console.log(`${cut}: ${info.frames} frames (${(info.frames / info.fps).toFixed(2)} s), ${info.shots.length} shots`);

const pad = (n) => String(n).padStart(2, '0');
const todo = info.shots.map((s, k) => ({ ...s, k })).filter((s) => !only || only.includes(s.name));

async function renderShot(s) {
  const t0 = Date.now();
  const { browser, page } = await openPage(url, cut === 'poster' ? '16x9' : cut);
  await page.evaluate((c) => window.__trailer.setup({ aspect: c }), cut);
  const [w, h] = SIZES[cut] ?? SIZES['16x9'];
  if (stills) {
    const picks = [0, Math.floor(s.frames / 2), s.frames - 1];
    for (const f of picks) {
      await page.evaluate((i) => window.__trailer.frame(i), s.start + f);
      await page.screenshot({ path: resolve(dir, 'stills', `${pad(s.k)}_${s.name}_${f}.jpg`), type: 'jpeg', quality: 85 });
    }
  } else {
    const out = resolve(dir, `${pad(s.k)}_${s.name}.mkv`);
    const ff = spawn(FFMPEG, ['-loglevel', 'error', '-y', '-f', 'image2pipe', '-framerate', '60', '-c:v', jpeg ? 'mjpeg' : 'png', '-i', '-',
      // HD players read BT.709: convert to it, whatever the frames came in as
      '-vf', `scale=${w}:${h}:${jpeg ? 'in_color_matrix=bt601:in_range=full:' : ''}out_color_matrix=bt709:out_range=limited`, '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
      '-c:v', 'libx264', '-preset', 'fast', '-crf', '6', '-pix_fmt', 'yuv444p', out], { stdio: ['pipe', 'inherit', 'inherit'] });
    const done = new Promise((r) => ff.on('close', r));
    for (let f = 0; f < s.frames; f++) {
      // the first frame: what leads up to it is simulated, not drawn
      const r = await page.evaluate(([i, first]) => window.__trailer[first ? 'still' : 'frame'](i), [s.start + f, f === 0]);
      const pic = await page.screenshot(jpeg ? { type: 'jpeg', quality: 97, timeout: 0 } : { type: 'png', timeout: 0 });
      if (!ff.stdin.write(pic)) await new Promise((r2) => ff.stdin.once('drain', r2));
      if (f % 60 === 0) process.stdout.write(`  ${s.name} ${f}/${s.frames} calls=${r.calls}\n`);
    }
    ff.stdin.end();
    await done;
  }
  await browser.close();
  console.log(`shot ${pad(s.k)} ${s.name}: ${s.frames} frames in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
}

const queue = [...todo];
await Promise.all(Array.from({ length: Math.max(1, jobs) }, async () => {
  while (queue.length) await renderShot(queue.shift());
}));
await server.close();
console.log('done');
