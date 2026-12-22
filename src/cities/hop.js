// Going to another city: the page loads again in it (see index.js), behind a still of its
// opening view, so the start screen seems to stay where it is.
import { cityUrl, keepCity } from './index.js';
import { hangPoster } from '../ui/poster.js';

const FLAG = 'paperplane.hop'; // one visit, though the page loads twice
let hopping = false;
let counted = false;           // this page has counted its visit (or found it counted)

export async function flyTo(id) {
  hopping = true;
  keepCity(id);
  // leaving before the game has loaded: nothing is counted yet, so the next page does it
  if (counted) try { sessionStorage.setItem(FLAG, '1'); } catch { /* storage blocked */ }
  // Back can restore this page as it was left, under the other city's picture: start it afresh
  window.addEventListener('pageshow', (e) => { if (e.persisted) window.location.reload(); });
  await hangPoster(id);
  window.location.assign(cityUrl(id));
}

/** This page is being left for another city, not for good. */
export const isHopping = () => hopping;

/** Did this page load by changing city? (asked once: it clears the mark) */
export function landed() {
  if (hopping) return true; // already on the way out: the next page counts
  counted = true;
  try {
    const was = sessionStorage.getItem(FLAG) === '1';
    sessionStorage.removeItem(FLAG);
    return was;
  } catch { return false; }
}
