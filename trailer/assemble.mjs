// Join a cut's rendered shot segments with its soundtrack into the deliverables.
//   node trailer/assemble.mjs 16x9 | 9x16 | newyork | loop | poster
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, writeFileSync, mkdirSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { ROOT, FFMPEG as FF } from './lib.mjs';

const cut = process.argv[2] ?? '16x9';
const dir = resolve(ROOT, 'trailer/frames', cut);
const out = resolve(ROOT, 'trailer/out');
mkdirSync(out, { recursive: true });
const run = (args) => execFileSync(FF, ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: ['ignore', 'pipe', 'inherit'] });

const info = JSON.parse(readFileSync(resolve(dir, 'timeline.json'), 'utf8'));
const segs = readdirSync(dir).filter((f) => /^\d\d_.*\.mkv$/.test(f)).sort();
if (segs.length !== info.shots.length) throw new Error(`${cut}: ${segs.length} segments for ${info.shots.length} shots`);
const list = resolve(dir, 'concat.txt');
writeFileSync(list, segs.map((f) => `file '${resolve(dir, f)}'`).join('\n'));
const joined = resolve(dir, 'joined.mkv');
run(['-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', joined]);

if (cut === '16x9' || cut === '9x16' || cut === 'newyork') {
  const wav = resolve(dir, 'soundtrack.wav');
  // measure, then normalise linearly with the measured values
  const r = spawnSync(FF, ['-hide_banner', '-i', wav, '-af', 'loudnorm=I=-14:TP=-1.5:LRA=11:print_format=json', '-f', 'null', '-'], { encoding: 'utf8' }).stderr;
  const j0 = r.lastIndexOf('{'); const meas = JSON.parse(r.slice(j0, r.indexOf('}', j0) + 1));
  const af = `loudnorm=I=-14:TP=-1.5:LRA=11:measured_I=${meas.input_i}:measured_TP=${meas.input_tp}:measured_LRA=${meas.input_lra}:measured_thresh=${meas.input_thresh}:offset=${meas.target_offset}:linear=true,aresample=48000`;
  const name = `paperplane-trailer-${cut}.mp4`;
  run(['-i', joined, '-i', wav, '-map', '0:v', '-map', '1:a',
    '-c:v', 'libx264', '-preset', 'slow', ...(cut === 'newyork' ? ['-crf', '18', '-maxrate', '16M', '-bufsize', '32M'] : ['-crf', '16']),
    '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-r', '60',
    '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
    '-af', af, '-c:a', 'aac', '-b:a', '256k', '-ar', '48000', '-shortest', '-movflags', '+faststart', resolve(out, name)]);
  console.log('wrote', name);
  if (cut !== 'newyork') { // that one is made for sharing already
  // a lighter share encode (same picture source, same normalised audio, copied
  // from the master): the lowest CRF from 21 up that fits the size target
  const share = `paperplane-trailer-${cut}-share.mp4`, cap = (cut === '16x9' ? 60 : 35) * 1e6;
  for (let crf = 21; crf <= 26; crf++) {
    run(['-i', joined, '-i', resolve(out, name), '-map', '0:v', '-map', '1:a',
      '-c:v', 'libx264', '-preset', 'slow', '-crf', String(crf), '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-r', '60',
      '-c:a', 'copy', '-shortest', '-movflags', '+faststart', resolve(out, share)]);
    const size = statSync(resolve(out, share)).size;
    console.log(`wrote ${share} crf ${crf}: ${(size / 1e6).toFixed(1)} MB`);
    if (size < cap) break;
  }
  }
} else if (cut === 'loop') {
  // seamless: the last second dissolves into the first; 12 s at 30 fps, 1920x1080, silent
  const D = info.frames / info.fps, X = 1;
  // A = 1 s .. end; its last second dissolves into B = the first second, so the
  // loop's last frame flows into its first (A starts where B ends)
  const fc = `[0:v]fps=60,split[a][b];[a]trim=${X}:${D},setpts=PTS-STARTPTS,fps=60[A];[b]trim=0:${X},setpts=PTS-STARTPTS,fps=60[B];`
    + `[A][B]xfade=transition=fade:duration=${X}:offset=${D - 2 * X},fps=30,scale=1920:1080:flags=lanczos,format=yuv420p[o]`;
  const tmp = resolve(dir, 'loop.mkv');
  run(['-i', joined, '-filter_complex', fc, '-map', '[o]', '-c:v', 'libx264', '-crf', '4', '-preset', 'fast', tmp]);
  run(['-i', tmp, '-an', '-c:v', 'libx264', '-preset', 'slow', '-crf', '24', '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', resolve(out, 'paperplane-trailer-web.mp4')]);
  run(['-i', tmp, '-an', '-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', '36', '-row-mt', '1', '-deadline', 'good', '-cpu-used', '2', resolve(out, 'paperplane-trailer-web.webm')]);
  console.log('wrote web loop');
} else if (cut === 'poster') {
  run(['-i', joined, '-frames:v', '1', '-q:v', '2', resolve(out, 'poster.jpg')]);
  console.log('wrote poster.jpg');
}
for (const f of readdirSync(out)) if (!statSync(resolve(out, f)).isDirectory()) console.log(' ', f, (statSync(resolve(out, f)).size / 1e6).toFixed(2), 'MB');
