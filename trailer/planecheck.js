(names) => { const info = window.__trailer.setup({ aspect: window.__aspect || '16x9' }); const E = window.__trailer.engine; const out = {};
  for (const n of names) { const sh = info.shots.find((s) => s.name === n); const res = [];
    for (let f = 0; f < sh.frames; f++) { window.__trailer.frame(sh.start + f); if (f % 20 === 0 || f === sh.frames - 1) { const v = E.flight.plane.position.clone().project(E.camera); res.push([f, +v.x.toFixed(2), +v.y.toFixed(2), E.flight.plane.visible, +E.camera.position.distanceTo(E.flight.plane.position).toFixed(1)]); } }
    out[n] = res; }
  return out; }
