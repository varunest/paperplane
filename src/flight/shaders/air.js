// GLSL for the visible air (windVisuals.js). There is no "wind effect" here, only
// matter that the air carries: motes, seeds, mist and leaves all ask one function,
// airPath(), where the air of their source has taken them by now. So everything in
// a stream curls together, and a gust reaches all of it at the same moment.
//
// Each wind source is a record in one small float texture (uPath, see windVisuals.js):
//   H0: kind, point count, radius, speed (m/s)
//   H1: stream: total length, -, -, seed      others: centre xyz (base / top / middle), seed
//   H2: stream: strength                      columns: height, strength
//       cross: dir.x, dir.z, half length along the flow, half width across it; H3.x half height
//   P0..Pn-1 (streams only): the centreline, one point every STEP m
import { BREEZE_GLSL } from '../../core/breeze.js';

export const HEAD_TEXELS = 4;
export const PATH_W = 1024;
export const STEP = 3.5; // m between centreline points

export const AIR_PATH_GLSL = BREEZE_GLSL + /* glsl */`
uniform highp sampler2D uPath;
uniform float uTime;
vec4 airTexel(float i) { int k = int(i + 0.5); return texelFetch(uPath, ivec2(k % ${PATH_W}, k / ${PATH_W}), 0); }
float airHash(float n) { return fract(sin(n * 91.345 + 47.853) * 4375.85); }
vec2 airGauss(float a, float b) { return vec2(cos(a * 6.2832), sin(a * 6.2832)) * sqrt(-2.0 * log(max(b, 0.02))); }

struct Air { vec3 p; vec3 flow; float speed; float life; float kind; float gust; float r; };

// rnd: four fixed random numbers of the particle. spread: 1 = motes gather in soft
// braids, 0 = they sit on the braid itself (mist).
Air airPath(float head, vec4 rnd, float spread) {
  Air A;
  vec4 h0 = airTexel(head), h1 = airTexel(head + 1.0), h2 = airTexel(head + 2.0);
  A.kind = h0.x; A.r = h0.z; A.speed = h0.w; A.gust = 0.0; A.life = 0.0;
  A.p = h1.xyz; A.flow = vec3(0.0, 1.0, 0.0);
  if (A.kind > 0.5 && distance(h1.xz, cameraPosition.xz) > 285.0) return A; // far beyond what you can see of it
  float seed = h1.w, r = h0.z;
  float loose = fract(rnd.w * 7.13);
  if (A.kind < 0.5) {
    // --- a street: along the centreline, in four braids that wander and cross
    float L = h1.x, n = h0.y;
    float v = h0.w * (0.8 + 0.4 * rnd.y);
    float x = mod(rnd.x * L + uTime * v, L);
    float f = clamp(x / ${STEP.toFixed(1)}, 0.0, n - 1.001);
    float i = floor(f), u = f - i;
    vec3 a = airTexel(head + ${HEAD_TEXELS}.0 + max(i - 1.0, 0.0)).xyz;
    vec3 b = airTexel(head + ${HEAD_TEXELS}.0 + i).xyz;
    vec3 c = airTexel(head + ${HEAD_TEXELS}.0 + i + 1.0).xyz;
    vec3 d = airTexel(head + ${HEAD_TEXELS}.0 + min(i + 2.0, n - 1.0)).xyz;
    vec3 T = normalize(mix(c - a, d - b, u) + vec3(1e-5, 0.0, 0.0));
    vec3 S = normalize(vec3(-T.z, 0.0, T.x) + vec3(1e-5, 0.0, 0.0));
    vec3 C = mix(b, c, u);
    if (distance(C, cameraPosition) > 285.0) return A;
    A.gust = breezeAt(C.xz, uTime).w;
    float k = floor(rnd.w * 4.0), ph = seed * 6.2832 + k * 2.1;
    float w1 = x * 0.085 - uTime * 0.28 + ph, w2 = x * 0.24 - uTime * 0.85 + ph * 1.7;
    vec2 o = vec2((k - 1.5) * 0.3 + 0.2 * sin(w1) + 0.07 * sin(w2),
                  0.2 * cos(w1 * 1.3 + k) + 0.06 * cos(w2 * 1.1) + 0.1 * (airHash(k + seed * 9.0) - 0.5));
    o += airGauss(rnd.y, rnd.z) * mix(0.035, 0.24, loose * loose) * spread * vec2(1.0, 0.75);
    // the little eddies each mote rides on
    o += 0.035 * spread * vec2(sin(x * 0.9 + rnd.z * 40.0), cos(x * 0.75 + rnd.y * 40.0));
    // a gust gathers the braids, lifts them a little and pushes ahead
    o *= 1.0 - 0.18 * A.gust;
    A.p = C + S * o.x * r + vec3(0.0, (o.y + 0.08 * A.gust) * r, 0.0);
    A.flow = normalize(T + S * (0.017 * cos(w1) + 0.017 * cos(w2)) * r + vec3(0.0, -0.022 * r * sin(w1 * 1.3 + k), 0.0));
    float e = min(12.0, L * 0.25);
    A.life = smoothstep(0.0, e, x) * smoothstep(0.0, e, L - x);
    A.speed *= 1.0 + 0.45 * A.gust;
  } else if (A.kind < 1.5) {
    // --- a crosswind: low quick sweeps straight through the gap
    float along = h2.z * 1.15, across = h2.w, hy = airTexel(head + 3.0).x;
    vec3 D = vec3(h2.x, 0.0, h2.y), P = vec3(-h2.y, 0.0, h2.x);
    A.gust = breezeAt(h1.xz, uTime).w;
    float x = mod(rnd.x * 2.0 * along + uTime * h0.w * (0.8 + 0.4 * rnd.y), 2.0 * along);
    float k = floor(rnd.w * 3.0);
    float w1 = x * 0.16 - uTime * 0.7 + k * 2.0 + seed * 6.0;
    vec2 g = airGauss(rnd.y, rnd.z) * mix(0.05, 0.3, loose) * spread;
    float lat = (k - 1.0) * 0.45 + 0.14 * sin(w1) + g.x;
    float ver = -0.25 + 0.3 * (airHash(k + seed) - 0.5) + 0.16 * cos(w1 * 1.2) + g.y * 0.8;
    A.p = h1.xyz + D * (x - along) + P * lat * across + vec3(0.0, ver * hy, 0.0);
    A.flow = normalize(D + P * 0.022 * cos(w1) * across - vec3(0.0, 0.03 * sin(w1 * 1.2) * hy, 0.0));
    A.life = smoothstep(0.0, 7.0, x) * smoothstep(0.0, 7.0, 2.0 * along - x);
    A.speed *= 1.0 + 0.45 * A.gust;
  } else if (A.kind < 2.5) {
    // --- a thermal: three loose arms winding lazily up, opening as they climb
    float h = h2.x;
    float y = mod(rnd.x * h + uTime * h0.w * (0.65 + 0.7 * rnd.y), h), f = y / h;
    float k = floor(rnd.w * 3.0);
    vec2 g = airGauss(rnd.y, rnd.z) * mix(0.05, 0.28, loose) * spread;
    float turn = sign(seed - 0.5 + 1e-4);
    float ang = turn * (k * 2.0944 + y * 0.075 + uTime * 0.32) + seed * 6.2832 + g.x * 1.3;
    float rr = r * clamp(0.2 + 0.45 * sqrt(f) + 0.08 * sin(y * 0.21 - uTime * 0.4 + k * 2.0) + g.y * 0.8, 0.03, 0.95);
    vec4 br = breezeAt(h1.xz, uTime);
    vec3 rad = vec3(cos(ang), 0.0, sin(ang)), tang = vec3(-rad.z, 0.0, rad.x) * turn;
    A.p = h1.xyz + rad * rr + vec3(br.x, 0.0, br.y) * 1.6 * f * f * br.z + vec3(0.0, y, 0.0);
    A.flow = normalize(tang * rr * 0.4 + vec3(0.0, h0.w, 0.0));
    A.life = smoothstep(0.0, 0.1, f) * (1.0 - smoothstep(0.7, 1.0, f));
  } else {
    // --- sinking air in the lee of a tower
    float h = h2.x;
    float y = mod(rnd.x * h + uTime * h0.w * (0.7 + 0.6 * rnd.y), h), f = y / h;
    float ang = rnd.w * 6.2832 - y * 0.05 + seed * 6.0;
    float rr = r * (0.25 + 0.6 * sqrt(rnd.z)) * (1.0 - 0.2 * f);
    A.p = h1.xyz + vec3(cos(ang) * rr, -y, sin(ang) * rr);
    A.flow = vec3(0.0, -1.0, 0.0);
    A.life = smoothstep(0.0, 0.15, f) * (1.0 - smoothstep(0.8, 1.0, f));
  }
  return A;
}
`;

// Light on airborne matter. The scene's own fog and sun decide everything: haze hides
// it with the same curve as the buildings, and the shadow map says whether it hangs in
// a shaft of sun or in the shade of a house (one tap per particle, in the vertex shader).
export const AIR_LIGHT_GLSL = /* glsl */`
uniform float uFog; uniform vec3 fogHeight; uniform vec3 fogSunDir;
uniform vec3 uSunCol; uniform vec3 uSkyCol; uniform vec3 uLampCol;
uniform highp sampler2DShadow uShadow; uniform mat4 uShadowM; uniform float uShadowOn;
float airClear(vec3 p) { // what is left after the haze between here and the camera
  vec3 v = p - cameraPosition;
  float h = fogHeight.x > 0.0 ? (1.0 - 0.5 * fogHeight.x) + fogHeight.x * exp(-max(p.y - fogHeight.z, 0.0) / max(fogHeight.y, 1.0)) : 1.0;
  float d = uFog * h * length(v);
  return exp(-d * d);
}
float airSun(vec3 p) {
  if (uShadowOn < 0.5) return 1.0;
  vec4 c = uShadowM * vec4(p, 1.0);
  c.xyz /= c.w;
  vec2 e = abs(c.xy - 0.5);
  float s = textureLod(uShadow, vec3(c.xy, c.z - 0.001), 0.0);
  return mix(s, 1.0, smoothstep(0.42, 0.5, max(max(e.x, e.y), abs(c.z - 0.5))));
}
// bright, never burnt out, and without the hue shift of a per-channel clamp
vec3 airCap(vec3 c, float top) { return c * min(1.0, top / max(max(c.r, c.g), max(c.b, 1e-4))); }
// forward scattering: matter between us and the low sun lights up
float airPhase(vec3 toP) {
  float m = max(dot(toP, fogSunDir), 0.0), m2 = m * m, m4 = m2 * m2;
  return 0.42 + 0.5 * m2 + 1.4 * m4 * m4 + 2.5 * pow(m, 40.0);
}
`;

// The silhouette of a soft ellipsoid with half-axes (la along \`axis\`, lb around it):
// long seen from the side, round seen end-on, so nothing ever shows a ribbon's edge.
const BILLBOARD_GLSL = /* glsl */`
vec3 airQuad(vec3 c, vec3 axis, float la, float lb, vec2 q, out float endOn) {
  vec3 v = normalize(c);
  vec3 a = (viewMatrix * vec4(axis, 0.0)).xyz;
  vec3 ap = a - v * dot(a, v);
  float s = length(ap);
  vec3 e1 = s > 0.02 ? ap / s : normalize(cross(v, vec3(0.31, 0.95, 0.05)));
  endOn = 1.0 - s;
  return c + e1 * q.x * sqrt(la * la * s * s + lb * lb * (1.0 - s * s)) + cross(e1, v) * q.y * lb;
}
`;

// ------------------------------------------------------------------ motes and seeds
export const moteVertex = AIR_PATH_GLSL + AIR_LIGHT_GLSL + BILLBOARD_GLSL + /* glsl */`
attribute float aHead; attribute vec4 aRnd;
uniform float uPx; uniform vec3 uPlane; uniform float uRide; uniform float uLift; uniform float uThermal;
varying vec2 vQ; varying vec3 vCol; varying float vA; varying float vBokeh; varying float vSeed; varying float vAa;
void main() {
  vQ = position.xy; vA = 0.0; vCol = vec3(0.0); vBokeh = 0.0; vSeed = 0.0; vAa = 0.0;
  gl_Position = vec4(0.0, 0.0, 2.0, 1.0); // clipped, unless it turns out to be worth drawing
  Air A = airPath(aHead, aRnd, 1.0);
  vec4 mv = viewMatrix * vec4(A.p, 1.0);
  float depth = -mv.z;
  if (depth < 0.35 || depth > 270.0 || A.life < 0.004) return;

  float rank = fract(aRnd.x * 13.7 + aRnd.z * 5.3), pick = fract(aRnd.y * 17.9 + aRnd.w * 3.1);
  bool column = A.kind > 1.5;
  // the air you ride comes alive: more of its matter catches the light around you
  float near = 1.0 - smoothstep(5.0, 38.0, distance(A.p, uPlane));
  float ride = near * (column ? uLift : uRide);
  float shown = smoothstep(rank - 0.12, rank, 0.62 + 0.4 * A.gust + 0.45 * ride);
  float a = A.life * shown * (column ? uThermal : 1.0);
  if (a < 0.004) return;

  // mostly pollen and dust, some fluff, a few dandelion seeds
  float seed = step(0.945, pick), fluff = step(0.8, pick) * (1.0 - seed);
  float size = seed > 0.5 ? 0.085 + 0.035 * rank : (fluff > 0.5 ? 0.055 + 0.04 * rank : 0.022 + 0.034 * pick);
  if (seed > 0.5) { A.p += vec3(sin(uTime * 0.7 + rank * 40.0), 0.6 * sin(uTime * 0.9 + rank * 70.0), cos(uTime * 0.6 + rank * 50.0)) * 0.22; mv = viewMatrix * vec4(A.p, 1.0); }

  float m2px = uPx * 0.5 / depth, px = size * m2px; // radius in pixels
  // very near the lens a mote opens into a soft disc
  float blur = clamp((3.6 - depth) / 3.0, 0.0, 1.0);
  float hs = max(size, 1.3 / m2px) + 0.05 * blur * blur;
  float keep = size / hs;                 // the same light, spread wider
  a *= pow(keep, 0.9) * smoothstep(0.35, 1.0, depth);
  vBokeh = blur;
  float drawn = seed * smoothstep(4.0, 8.0, hs * m2px) * (1.0 - blur);
  vSeed = drawn; vAa = 1.0 / max(hs * m2px, 1.0);

  // the shutter: quick air draws a mote out a little along its way, never into a line
  float streak = clamp(A.speed * 0.014 / hs, 0.0, 1.5) * (1.0 - drawn) * (1.0 - blur) * (column ? 0.35 : 1.0);
  vec3 axis = drawn > 0.0 ? normalize(vec3(0.35 * sin(uTime * 0.8 + rank * 60.0), 1.0, 0.35 * cos(uTime * 0.63 + rank * 30.0))) : A.flow;
  float endOn;
  vec3 P = airQuad(mv.xyz, axis, hs * (1.0 + streak), hs, position.xy, endOn);

  float sun = airSun(A.p);
  vec3 dir = normalize(A.p - cameraPosition);
  // a slow glint as it turns
  float tw = 0.5 + 0.5 * sin(uTime * (0.7 + 1.5 * pick) + rank * 80.0);
  float glint = 0.45 + 1.3 * tw * tw * tw;
  vec3 c = uSunCol * airPhase(dir) * glint * mix(0.22, 1.0, sun) + uSkyCol * (0.3 + 0.65 * glint);
  // at blue hour a few of them drift through lamplight
  c += uLampCol * step(0.8, rank) * (0.25 + tw * tw) * (1.0 - smoothstep(6.0, 26.0, A.p.y));
  if (column) c *= 1.35 + 0.35 * uSunCol / (1.0 + uSunCol);   // warm, rising
  if (A.kind > 2.5) c = c * 0.45 + uSkyCol * 0.25;
  c *= 1.0 + 0.7 * A.gust + 0.9 * ride;
  vCol = airCap(c, 3.0);
  vA = min(1.0, a * airClear(A.p) * mix(1.0, 0.75, fluff));
  gl_Position = projectionMatrix * vec4(P, 1.0);
}`;

export const moteFragment = /* glsl */`
varying vec2 vQ; varying vec3 vCol; varying float vA; varying float vBokeh; varying float vSeed; varying float vAa;
void main() {
  float r = length(vQ);
  if (r > 1.0) discard;
  float soft = exp(-r * r * 4.5) * (1.0 - r * r);
  float disc = (1.0 - smoothstep(0.72, 1.0, r)) * (0.75 + 0.35 * r * r); // a lens blurs to a flat disc, a touch brighter at its rim
  float m = mix(soft, disc, vBokeh);
  vec3 col = vCol;
  if (vSeed > 0.01) {
    // a dandelion seed: a parasol of fine hairs, a thread, a small brown fruit
    vec2 p = vec2(vQ.y, vQ.x) - vec2(0.0, 0.05);
    float d = length(p), ang = atan(p.x, p.y);
    float hair = abs(fract(ang * 3.5) - 0.5) * 2.0 * d / 3.5 * 3.14;
    float aa = max(vAa, 0.012);
    float fan = 1.0 - smoothstep(1.25, 1.5, abs(ang));
    float rim = 0.78 + 0.08 * sin(ang * 9.0);
    float hairs = (1.0 - smoothstep(aa * 0.6, aa * 1.7, hair)) * smoothstep(rim, rim - 0.35, d) * 0.45;
    float fuzz = smoothstep(rim + 0.08, 0.3, d) * (0.2 + 0.25 * smoothstep(0.3, 0.75, d));
    float stem = (1.0 - smoothstep(aa * 0.5, aa * 1.6, abs(p.x))) * step(p.y, 0.0) * smoothstep(-0.78, -0.7, p.y) * 0.55;
    float fruit = 1.0 - smoothstep(0.6, 1.0, length((p + vec2(0.0, 0.76)) / vec2(0.05, 0.12)));
    float s = max(max(hairs, fuzz) * fan, max(stem, fruit));
    m = mix(m, s, vSeed);
    col = mix(col, col * vec3(0.3, 0.2, 0.12), fruit * vSeed);
  }
  float a = m * vA;
  if (a < 0.003) discard;
  gl_FragColor = vec4(col * a, a * 0.55);
}`;

// ------------------------------------------------------------------ mist
export const wispVertex = AIR_PATH_GLSL + AIR_LIGHT_GLSL + BILLBOARD_GLSL + /* glsl */`
attribute float aHead; attribute vec4 aRnd;
uniform vec3 uPlane; uniform float uRide; uniform float uLift; uniform float uThermal; uniform vec2 uMist; // mist opacity: (streets, columns)
varying vec2 vQ; varying vec3 vCol; varying float vA; varying vec4 vN; varying float vEnd;
void main() {
  vQ = position.xy; vA = 0.0; vCol = vec3(0.0); vN = vec4(0.0); vEnd = 0.0;
  gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
  Air A = airPath(aHead, aRnd, 0.35);
  vec4 mv = viewMatrix * vec4(A.p, 1.0);
  float depth = -mv.z;
  if (depth < 5.0 || depth > 240.0 || A.life < 0.01) return;
  bool column = A.kind > 1.5;
  float lb = A.r * (column ? 0.36 + 0.2 * aRnd.z : 0.2 + 0.18 * aRnd.z);
  float la = lb * (column ? 2.1 : 4.2);
  // the camera flies through: a puff opens out and is gone long before it reaches the lens
  float a = A.life * mix(0.35, 1.0, smoothstep(20.0, 55.0, depth)) * smoothstep(5.0, 24.0, depth - la * 0.5) * airClear(A.p) * (1.0 - smoothstep(190.0, 240.0, depth));
  a *= smoothstep(0.5, 1.0 + lb, A.p.y);            // never cut by the road
  float near = 1.0 - smoothstep(8.0, 45.0, distance(A.p, uPlane));
  a *= 1.0 + 0.9 * A.gust + 0.5 * near * (column ? uLift : uRide);
  a *= column ? uThermal * uMist.y : uMist.x;
  float sun = airSun(A.p);
  vec3 dir = normalize(A.p - cameraPosition);
  float endOn;
  vec3 P = airQuad(mv.xyz, A.flow, la, lb, position.xy, endOn);
  a *= mix(1.0, 0.55, endOn * endOn);               // end-on a puff would pile up
  vCol = uSunCol * (0.28 + 0.24 * airPhase(dir)) * mix(0.3, 1.0, sun) + uSkyCol * 0.8;
  if (A.kind > 2.5) vCol = uSkyCol;
  vCol = airCap(vCol, 1.25);
  vA = min(a * mix(0.6, 1.0, sun), 0.42); // always see-through: haze, never smoke
  vEnd = endOn;
  // its own patch of the noise, slowly evolving
  vN = vec4(aRnd.xy * 7.0 + uTime * vec2(0.004, 0.011), aRnd.zw * 5.0 - uTime * vec2(0.013, 0.006));
  gl_Position = projectionMatrix * vec4(P, 1.0);
}`;

export const wispFragment = /* glsl */`
uniform sampler2D uNoise;
varying vec2 vQ; varying vec3 vCol; varying float vA; varying vec4 vN; varying float vEnd;
void main() {
  float r2 = dot(vQ, vQ);
  if (r2 > 1.0 || vA < 0.002) discard;
  float body = 1.0 - r2;
  vec2 q = vQ * vec2(mix(0.2, 0.07, vEnd), 0.085);   // drawn out along the flow
  float big = texture2D(uNoise, q * 0.8 + vN.xy).r;
  float fine = texture2D(uNoise, q.yx * 2.1 + vN.zw + big * 0.18).r;
  float d = body * body * body * smoothstep(0.1, 1.05, big * 0.62 + fine * 0.46);
  float a = d * vA;
  if (a < 0.002) discard;
  // mostly light added to the scene, little cover: lit haze, not a smudge on the lens
  gl_FragColor = vec4(vCol * a * 0.8, a * 0.35);
}`;
