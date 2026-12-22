// The page's entry point: the start screen first, on its own, then the game behind it.
// Nothing here may import three.js or the world, or the cities to choose from would wait
// for them again (tests/ui/start.test.js checks).
import { CITIES, CITY } from './cities/index.js';
import { flyTo } from './cities/hop.js';
import { loadProgress } from './ui/storage.js';
import { startTitle } from './ui/title.js';
import { warmPosters } from './ui/poster.js';

const title = startTitle(document.getElementById('ui'));
title.paint({ ...loadProgress(), cities: CITIES, city: CITY.id, onCity: flyTo });

// one frame for the start screen to be seen (a hidden tab draws none: do not wait for it)
await Promise.race([
  new Promise((r) => requestAnimationFrame(() => setTimeout(r))),
  new Promise((r) => setTimeout(r, 150)),
]);
warmPosters(CITIES.filter((c) => c !== CITY).map((c) => c.id));
try {
  await import('./main.js');
} catch (err) {
  console.error('[boot] the game did not load', err);
  title.fail('The city could not be drawn. Reload the page, or try a browser with WebGL turned on.');
}
