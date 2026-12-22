// Shared helpers for the trailer scripts: a Vite dev server and a Chromium page
// on trailer.html at an exact viewport.
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { existsSync } from 'node:fs';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export async function startServer(port = 5199) {
  const server = await createServer({ root: ROOT, configFile: resolve(ROOT, 'vite.config.js'), server: { port, strictPort: false, open: false, hmr: false, watch: null }, logLevel: 'error' });
  await server.listen();
  const url = server.resolvedUrls.local[0];
  return { server, url };
}

// ffmpeg: Homebrew's on a Mac, else the one on the PATH (or FFMPEG=/path/to/ffmpeg)
export const FFMPEG = process.env.FFMPEG || (existsSync('/opt/homebrew/bin/ffmpeg') ? '/opt/homebrew/bin/ffmpeg' : 'ffmpeg');
// the city a cut is filmed in (src/cities); the first city unless listed
const CITY = { newyork: 'newyork' };
const GL = process.platform === 'darwin' ? ['--use-angle=metal', '--enable-gpu'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'];

export const SIZES = { newyork: [1920, 1080], '16x9': [1920, 1080], '9x16': [1080, 1920], loop: [1920, 1080] };

export async function openPage(url, aspect = '16x9', { headless = true } = {}) {
  const browser = await chromium.launch({
    headless, executablePath: process.env.CHROMIUM || undefined,
    args: [...GL, '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required', '--disable-renderer-backgrounding', '--disable-background-timer-throttling'],
  });
  const [w, h] = SIZES[aspect];
  const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.log('[page]', m.type(), m.text()); });
  page.on('pageerror', (e) => console.log('[pageerror]', e.message));
  await page.goto(`${url}trailer.html${CITY[aspect] ? `?city=${CITY[aspect]}` : ''}`);
  await page.waitForFunction(() => window.__trailer?.ready, null, { timeout: 120000 });
  return { browser, page };
}
