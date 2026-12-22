// The still of a city's opening view (public/start/<id>.webp), over the canvas and under
// the UI. index.html puts the first one up before any script has loaded.
//   liftPoster()    fade it away: the real view is drawn behind it
//   hangPoster(id)  fade another city's in; resolves when it covers the view
//   warmPosters(ids) fetch them ahead of a choice
const src = (id) => `/start/${id}.webp`;
const FADE = 350;

export function liftPoster() {
  const img = document.getElementById('poster');
  if (!img) return;
  img.style.opacity = '0';
  setTimeout(() => img.remove(), 800);
}

export async function hangPoster(id) {
  const img = new Image();
  img.src = src(id);
  // a slow network must not hold the choice up: go on without the picture
  await Promise.race([img.decode().catch(() => {}), new Promise((r) => setTimeout(r, 600))]);
  img.alt = '';
  const under = document.getElementById('poster');
  if (under) under.id = '';
  img.id = 'poster';
  img.style.cssText = `opacity:0;transition-duration:${FADE}ms`;
  (under ?? document.getElementById('game')).after(img);
  void img.offsetWidth;
  img.style.opacity = '1';
  await new Promise((r) => setTimeout(r, FADE));
}

export function warmPosters(ids) {
  for (const id of ids) new Image().src = src(id);
}
