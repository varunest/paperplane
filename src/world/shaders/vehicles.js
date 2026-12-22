// Vehicles: one physical material for every car and the tram, plus the ground
// decals (contact shadows, headlight pools, wakes) for everything that moves.
//
// A car is one lofted body mesh. Its panels, glass, lamps, grille, seams and
// plates are drawn in the fragment shader from the loft's own coordinates
// (aBody.y = station along the car, aBody.z = height up the section), so the
// mesh stays light and every edge is anti-aliased by its pixel footprint.
// The body types share the topology: aP1/aN1 and aP2/aN2 are the hatchback and
// the van, position/normal the saloon; aCar.x picks one per instance.
//
//   aBody = (part, s, v)   part: 0 body, 1 wheel face, 2 dark underbody, 3 mirror,
//                          4 taxi sign, 5 tram body, 6 tram ironwork, 7 tread
//   aCar  = (type 0 saloon / 1 hatch / 2 van / 3 taxi, wheel turn, lamps 0 off 1 on 2 braking, steer)
import {
  MeshPhysicalMaterial, MeshDepthMaterial, RGBADepthPacking, ShaderMaterial,
  CustomBlending, AddEquation, OneFactor, OneMinusSrcAlphaFactor,
} from 'three';
import { noiseTexture } from '../../core/noiseTex.js';

/** Wheel centres (front z, rear z) and radius per body type: the geometry and the shader's arches agree on these. */
export const WHEELS = [[-1.38, 1.36, 0.325], [-1.22, 1.33, 0.315], [-1.42, 1.5, 0.33]];

const g3 = (a) => `vec3(${a.map((v) => v.toFixed(4)).join(', ')})`;

const CAR_ATTR = /* glsl */`
attribute vec3 aBody;
attribute vec3 aP1;
attribute vec3 aP2;
attribute vec4 aCar;
const vec3 PP_WH[3] = vec3[3](${WHEELS.map(g3).join(', ')});
int ppShape() { return aCar.x > 2.5 ? 0 : int(aCar.x + 0.5); }
vec3 ppCarPos(vec3 p) {
  int t = ppShape();
  bool car = aBody.x < 4.5 || aBody.x > 6.5;
  if (car && t == 1) p = aP1; else if (car && t == 2) p = aP2;
  if (aBody.x > 3.5 && aBody.x < 4.5 && aCar.x < 2.5) p *= 0.0;   // only a taxi wears the sign
  if ((aBody.x > 0.5 && aBody.x < 1.5 || aBody.x > 6.5) && p.z < 0.0) {
    // the front wheels steer about their own centre
    vec3 c = vec3(sign(p.x) * 0.76, 0.0, PP_WH[t].x);
    vec3 q = p - c;
    float cs = cos(aCar.w), sn = sin(aCar.w);
    p = c + vec3(q.x * cs + q.z * sn, q.y, q.z * cs - q.x * sn);
  }
  return p;
}`;

const VEHICLE_FRAG = /* glsl */`
uniform float uLights;
uniform float uTime;
uniform sampler2D uNoise;
varying vec3 vBody;
varying vec3 vOP;
varying vec3 vOV;
varying vec3 vVW;
varying vec3 vON;
varying vec4 vCar;
const vec3 PP_WH[3] = vec3[3](${WHEELS.map(g3).join(', ')});
// a..b with edges as soft as the pixel is wide
float ppB(float x, float a, float b, float f) { return smoothstep(a - f, a + f, x) * (1.0 - smoothstep(b - f, b + f, x)); }
// a hairline that keeps its total darkness as it shrinks below a pixel
float ppLn(float x, float w, float f) { return clamp(w / max(f, w), 0.0, 1.0) * (1.0 - smoothstep(w, w + max(f, w * 0.5), abs(x))); }
float ppRo = 0.4, ppMe = 0.0, ppCo = 0.0;
vec3 ppEm = vec3(0.0);
void ppMat(inout vec3 c, float m, vec3 col, float ro, float me, float co) {
  c = mix(c, col, m); ppRo = mix(ppRo, ro, m); ppMe = mix(ppMe, me, m); ppCo = mix(ppCo, co, m);
}
void ppCarPaint(inout vec3 c) {
  int t = vCar.x > 2.5 ? 0 : int(vCar.x + 0.5);
  vec3 p = vOP, ap = abs(vOP);
  float s = vBody.y, v = vBody.z;
  float fs = fwidth(s) * 0.7 + 1e-4, fv = fwidth(v) * 0.7 + 1e-4;
  float fx = fwidth(p.x) * 0.7 + 1e-4, fy = fwidth(p.y) * 0.7 + 1e-4, fz = fwidth(p.z) * 0.7 + 1e-4;
  float on = step(0.5, vCar.z), brake = step(1.5, vCar.z);
  ppRo = 0.42; ppMe = 0.22; ppCo = 1.0;
  vec3 paint = c;
  vec3 wh = PP_WH[t];
  float da = min(length(vec2(p.y - wh.z, p.z - wh.x)), length(vec2(p.y - wh.z, p.z - wh.y)));
  float R = wh.z + 0.045;
  if (v < 5.0 && ap.x > 0.62 && da < R) discard;                       // the wheel openings
  // road dust climbs the lower panels
  float dust = texture2D(uNoise, p.zy * vec2(0.21, 0.5) + vCar.x * 0.37).r;
  float low = (1.0 - smoothstep(0.22, 0.75, p.y)) * (0.25 + 0.6 * dust);
  ppMat(c, low * 0.45, vec3(0.13, 0.115, 0.1), 0.8, 0.0, 0.25);
  // seams: doors, bonnet, boot, bumpers
  float side = ppB(v, 1.1, 4.95, fv), top = smoothstep(5.0 - fv, 5.0 + fv, v);
  bool van = t == 2;
  float seam = side * (ppLn(s - 6.05, 0.018, fs) + ppLn(s - 8.7, 0.018, fs) + ppLn(s - (van ? 11.4 : 10.95), 0.018, fs));
  seam += top * (ppLn(s - 4.95, 0.03, fs) + (t == 0 ? ppLn(s - 13.05, 0.025, fs) : 0.0));
  seam += ppLn(v - 4.72, 0.05, fv) * (ppB(s, 1.2, 4.95, fs) + (t == 0 ? ppB(s, 13.05, 16.2, fs) : 0.0));
  seam += side * (ppLn(s - 2.75, 0.02, fs) + ppLn(s - 14.2, 0.02, fs)) * step(p.y, 0.62) ;
  c *= 1.0 - 0.78 * clamp(seam, 0.0, 1.0);
  ppCo *= 1.0 - 0.8 * clamp(seam, 0.0, 1.0);
  // door handles
  float hnd = ppB(v, 3.0, 3.22, fv) * (ppB(s, 7.95, 8.4, fs) + ppB(s, 10.2, 10.65, fs));
  c = mix(c, c * 0.45, hnd * step(0.6, ap.x));
  // sills, arch lips, lower valances: textured black plastic
  float plast = max(1.0 - smoothstep(1.0 - fv, 1.0 + fv, v), step(0.62, ap.x) * step(v, 5.0) * (1.0 - smoothstep(R + 0.022 - fz, R + 0.022 + fz, da)));
  plast = max(plast, 1.0 - smoothstep(-fy, fy, p.y - 0.30 + 0.11 * smoothstep(1.4, 3.2, s) * smoothstep(16.4, 14.6, s)));
  ppMat(c, clamp(plast, 0.0, 1.0), vec3(0.022), 0.72, 0.0, 0.0);
  // glass: a dark cabin behind a clean pane
  float sEnd = t == 0 ? 11.9 : t == 1 ? 11.75 : 12.4;
  float gl = ppB(v, 5.14, 5.9, fv) * ppB(s, 6.4, sEnd, fs) * (1.0 - ppB(s, 8.58, 8.8, fs)) * (1.0 - ppB(s, t == 0 ? 11.1 : 11.0, t == 0 ? 11.22 : 11.12, fs));
  float scr = smoothstep(6.28 - fv, 6.28 + fv, v);
  gl = max(gl, scr * ppB(s, 5.12, 6.9, fs));
  vec2 rs = t == 0 ? vec2(11.1, 12.85) : t == 1 ? vec2(12.12, 12.98) : vec2(14.02, 14.93);
  gl = max(gl, scr * ppB(s, rs.x, rs.y, fs));
  // a rubber and bright trim line round the side glass
  float trim = ppLn(v - 5.06, 0.05, fv) * ppB(s, 6.1, sEnd + 0.2, fs);
  ppMat(c, trim * (1.0 - gl), vec3(0.05), 0.35, 0.4, 0.3);
  vec3 vd = normalize(vOV);
  // through the pane: seat backs and the light of the far windows, a little darker low down
  float hr = p.y + vd.y * 0.7 / max(abs(vd.x) + abs(vd.z) * 0.6, 0.35);
  vec3 cab = vec3(0.016, 0.017, 0.019) + vec3(0.05, 0.046, 0.042) * smoothstep(0.95, 1.35, hr) * (0.5 + 0.5 * smoothstep(0.0, 0.25, abs(fract(p.z * 0.95) - 0.5)));
  ppMat(c, gl, cab, 0.045, 0.0, 0.0);

  // ---- the face
  float yl = t == 0 ? 0.605 : t == 1 ? 0.665 : 0.755;
  float fr = 1.0 - smoothstep(1.5, 1.7, s);
  float gr = fr * ppB(ap.x, -1.0, 0.36 + (p.y - yl) * 0.5, fx) * ppB(p.y, yl - 0.055, yl + 0.035, fy);
  float slat = mix(0.55, 0.25 + 0.75 * smoothstep(0.3, 0.6, abs(fract(p.y * 34.0) - 0.5) * 2.0), 1.0 - smoothstep(0.15, 0.6, fwidth(p.y * 34.0)));
  ppMat(c, gr, vec3(0.05) * slat, 0.4, 0.5, 0.2);
  ppMat(c, fr * ppB(ap.x, -1.0, 0.52, fx) * ppB(p.y, 0.3, 0.375, fy), vec3(0.012), 0.8, 0.0, 0.0);
  float hx = ap.x - 0.43, hl = step(s, 2.9) * smoothstep(-fx, fx, hx) * ppB(p.y, yl - 0.052 + hx * 0.06, yl + 0.03 + hx * 0.07, fy);
  float bulb = exp(-pow((ap.x - 0.62) * 9.0, 2.0) - pow((p.y - yl) * 26.0, 2.0));
  ppMat(c, hl, vec3(0.3) + 0.5 * bulb - 0.2 * ppLn(hx - 0.02, 0.012, fx), 0.1, 0.25, 1.0);
  ppEm += hl * vec3(1.0, 0.9, 0.74) * on * ((0.10 + 1.6 * uLights) + bulb * (0.6 + 5.5 * uLights));
  // ---- the tail
  float rr = smoothstep(t == 0 ? 14.6 : 13.6, t == 0 ? 14.8 : 13.8, s);
  float ty = t == 0 ? 0.775 : t == 1 ? 0.83 : 0.95, th = t == 0 ? 0.055 : t == 1 ? 0.095 : 0.17, tx = t == 0 ? 0.40 : t == 1 ? 0.56 : 0.73;
  // shut lines round the boot or tailgate and along the bumper, a bright strip over the plate
  float back = smoothstep(14.9, 15.1, s);
  float shut = back * (ppLn(p.y - 0.47, 0.006, fy) + ppLn(ap.x - (tx + 0.13 - 0.1 * (p.y - 0.47)), 0.005, fx) * step(0.47, p.y) * step(v, 7.0));
  c *= 1.0 - 0.7 * clamp(shut, 0.0, 1.0);
  ppMat(c, back * ppB(ap.x, -1.0, 0.3, fx) * ppB(p.y, 0.655, 0.675, fy), vec3(0.4), 0.2, 0.9, 0.3);
  // the lamp: a rounded lens, a clear reversing segment, a ribbed inner edge
  vec2 lq = vec2(max(tx + 0.05 - ap.x, 0.0), max(abs(p.y - ty) - th + 0.035, 0.0));
  float tl = rr * (1.0 - smoothstep(0.045 - fx, 0.045 + fx, length(lq * vec2(0.9, 1.2))));
  float core = 0.35 + 0.65 * (1.0 - smoothstep(0.35, 0.95, abs(p.y - ty) / th));
  float clr = ppB(ap.x, tx + 0.02, tx + 0.09, fx) * ppB(p.y, ty - th * 0.55, ty + th * 0.1, fy);
  ppMat(c, tl, mix(vec3(0.17, 0.010, 0.009) * (0.55 + 0.9 * core), vec3(0.42, 0.40, 0.38), clr), 0.12, 0.0, 1.0);
  core *= 1.0 - 0.85 * clr;
  ppEm += tl * vec3(1.0, 0.05, 0.025) * core * on * (0.05 + uLights * 0.9 + brake * (0.7 + 1.1 * uLights));
  // plates
  float rear = smoothstep(15.0, 15.2, s);
  float py = s < 8.0 ? 0.45 : t == 0 ? 0.565 : 0.6;
  float pl = (fr + rear) * ppB(ap.x, -1.0, 0.245, fx) * ppB(p.y, py - 0.05, py + 0.05, fy);
  float ch = ppB(abs(p.y - py), -1.0, 0.027, fy) * step(ap.x, 0.21) * step(0.25 + 0.4 * fract(sin(floor(p.x * 17.0 + 0.2) * 7.3 + vCar.x * 3.1 + floor(vCar.w * 40.0)) * 91.7), fract(p.x * 17.0 + 0.2)) * (1.0 - smoothstep(0.004, 0.02, fx));
  ppMat(c, clamp(pl, 0.0, 1.0), mix(vec3(0.62, 0.61, 0.56), vec3(0.03), ch * 0.85), 0.5, 0.0, 0.0);
  ppEm += pl * rear * vec3(1.0, 0.9, 0.75) * 0.12 * uLights * on;
  // a taxi: a quiet dark band along the doors
  if (vCar.x > 2.5) c = mix(c, vec3(0.02), ppB(v, 2.35, 2.8, fv) * ppB(s, 6.05, 10.95, fs) * 0.9 * step(0.6, ap.x));
}
void ppWheel(inout vec3 c) {
  vec2 q = vBody.yz;
  float r = length(q), f = fwidth(r) + 1e-4;
  float a = atan(q.y, q.x) + vCar.y * sign(vOP.x);
  float det = 1.0 - smoothstep(0.12, 0.45, f);
  c = vec3(0.02); ppRo = 0.88; ppMe = 0.0; ppCo = 0.0;
  float rim = 1.0 - smoothstep(0.70 - f, 0.70 + f, r);
  // five split spokes; behind them the dark disc
  float sp = abs(sin(a * 2.5)), cut = smoothstep(0.42, 0.42 + 0.1 + f * 2.0, sp + 0.25 * (r - 0.35)) * smoothstep(0.17, 0.21, r) * (1.0 - smoothstep(0.58, 0.62, r));
  cut = mix(0.42 * smoothstep(0.2, 0.4, r) * (1.0 - smoothstep(0.55, 0.65, r)), cut, det);
  ppMat(c, rim, vec3(0.46, 0.46, 0.47), 0.38, 0.45, 0.0);
  ppMat(c, rim * cut, vec3(0.018), 0.8, 0.0, 0.0);
  c *= 0.82 + 0.18 * smoothstep(0.98, 0.9, r);
}
void ppTram(inout vec3 c) {
  vec3 p = vOP, ap = abs(vOP);
  float zc = ap.z - 4.7;                                    // each car's own length
  float fy = fwidth(p.y) * 0.7 + 1e-4, fz = fwidth(p.z) * 0.7 + 1e-4, fx = fwidth(p.x) * 0.7 + 1e-4;
  float sideF = smoothstep(0.35, 0.75, abs(vON.x)), endF = 1.0 - smoothstep(0.9, 1.6, vBody.y), roof = smoothstep(2.9, 2.98, p.y);
  vec3 green = vec3(0.022, 0.075, 0.06), cream = vec3(0.62, 0.56, 0.44);
  c = mix(green, cream, smoothstep(1.13 - fy, 1.13 + fy, p.y));
  ppRo = 0.4; ppMe = 0.05; ppCo = 0.9;
  float dust = texture2D(uNoise, p.zy * vec2(0.13, 0.3)).r;
  c = mix(c, vec3(0.12, 0.105, 0.09), (1.0 - smoothstep(0.3, 1.0, p.y)) * dust * 0.6);
  // a gilt coachline and the panel joints
  c = mix(c, vec3(0.45, 0.32, 0.12), ppLn(p.y - 1.1, 0.012, fy) * 0.8);
  float bay = 1.1, zb = (zc + 4.4) / bay, iz = floor(zb), u = fract(zb) - 0.5, fu = fz / bay;
  float dr = (iz == 1.0 || iz == 5.0) ? 1.0 : 0.0;           // doors in two bays
  float joint = ppLn(abs(u) - 0.5, 0.006, fu) * step(p.y, 1.1) * sideF * step(p.y, 2.5);
  // windows: a ribbon between slim posts; doors glazed to the knee
  float y0 = mix(1.32, 0.72, dr);
  float w = sideF * ppB(p.y, y0, 2.38, fy) * (1.0 - smoothstep(0.455 - fu, 0.455 + fu, abs(u))) * step(abs(zc), 4.1);
  w *= 1.0 - dr * ppLn(u, 0.02, fu);
  float ws = endF * ppB(p.y, 1.24, 2.4, fy) * ppB(ap.x, -1.0, 1.0, fx); // the driver's screen
  joint = max(joint, dr * sideF * ppLn(abs(u) - 0.48, 0.012, fu) * ppB(p.y, 0.42, 2.45, fy));
  c *= 1.0 - 0.6 * joint;
  ppMat(c, roof, vec3(0.19, 0.185, 0.175) * (0.75 + 0.4 * dust), 0.75, 0.0, 0.0);
  ppMat(c, 1.0 - smoothstep(0.42 - fy, 0.42 + fy, p.y), vec3(0.03), 0.8, 0.0, 0.0);
  float glz = max(w, ws);
  // the saloon behind the glass: follow the ray to the far side, the ceiling or the floor
  vec3 rd = normalize(vOV);
  vec3 lit = vec3(0.0), day = vec3(0.012, 0.013, 0.014);
  if (glz > 0.0) {
    float tx = 2.4 / max(abs(rd.x), 0.08), tc = rd.y > 0.02 ? (2.62 - p.y) / rd.y : 1e3, tf = rd.y < -0.02 ? (0.55 - p.y) / rd.y : 1e3;
    float th = min(tx, min(tc, tf));
    vec3 h = p + rd * th;
    vec3 wall = h.y > 1.32 && h.y < 2.38 ? vec3(0.09, 0.1, 0.13) : vec3(0.62, 0.5, 0.36);
    lit = tc < min(tx, tf) ? vec3(1.0, 0.86, 0.62) * (0.75 + 1.1 * ppB(abs(h.x), 0.35, 0.6, 0.06)) : tf < tx ? vec3(0.16, 0.12, 0.09) : wall;
    // passengers and seat backs in the near half
    vec3 m = p + rd * (0.55 / max(abs(rd.x), 0.3));
    float cz = m.z / 0.78, id = floor(cz), q = fract(cz) - 0.5;
    float rn = fract(sin(id * 12.99 + floor(p.x + 0.5) * 3.7) * 437.5);
    float seat = step(m.y, 1.52) * (1.0 - smoothstep(0.28, 0.34, abs(q)));
    float who = step(0.45, rn) * max(1.0 - smoothstep(0.095, 0.115, length(vec2(q * 0.86, (m.y - 1.76 - 0.1 * rn) * 0.85))), 1.0 - smoothstep(0.10, 0.125, length(max(vec2(abs(q) * 0.78 - 0.10, m.y - 1.44 - 0.1 * rn), 0.0))));
    lit = mix(lit, vec3(0.16, 0.05, 0.035), seat);
    lit = mix(lit, mix(vec3(0.05, 0.05, 0.07), vec3(0.14, 0.09, 0.07), rn), who);
    lit = mix(lit, vec3(0.1, 0.08, 0.06) + lit * 0.12, ws);
    day += lit * 0.05;
  }
  ppMat(c, glz, day, 0.05, 0.0, 0.0);
  ppEm += glz * lit * vec3(1.0, 0.84, 0.62) * (0.04 + 0.5 * uLights);
  // the ends: a lit destination box, lamps, a bumper
  float e = endF;
  float sign_ = e * ppB(p.y, 2.52, 2.78, fy) * ppB(ap.x, -1.0, 0.62, fx);
  float txt = step(0.35, fract(p.x * 7.0)) * ppB(abs(p.y - 2.65), -1.0, 0.07, fy) * step(ap.x, 0.48) * (1.0 - smoothstep(0.01, 0.04, fx));
  ppMat(c, sign_, vec3(0.02), 0.3, 0.0, 0.0);
  ppEm += sign_ * vec3(1.0, 0.66, 0.28) * (0.12 + 0.88 * txt) * (0.35 + 0.9 * uLights);
  float fwd = step(p.z, 0.0);
  float ld = length(vec2(ap.x - 0.78, p.y - 0.82)), lamp = e * (1.0 - smoothstep(0.1 - fx, 0.1 + fx, ld));
  ppMat(c, e * (1.0 - smoothstep(0.125 - fx, 0.125 + fx, ld)), vec3(0.35), 0.25, 0.9, 0.0);
  ppMat(c, lamp, mix(vec3(0.2, 0.01, 0.01), vec3(0.6), fwd), 0.1, 0.0, 1.0);
  ppEm += lamp * mix(vec3(1.0, 0.06, 0.03) * (0.05 + uLights), vec3(1.0, 0.88, 0.68) * (0.35 + 3.4 * uLights), fwd);
}
void ppVehicle(inout vec3 c) {
  float part = floor(vBody.x + 0.5);
  if (part < 0.5) ppCarPaint(c);
  else if (part < 1.5) ppWheel(c);
  else if (part < 2.5) { c = vec3(0.008); ppRo = 0.95; }
  else if (part < 3.5) { ppRo = 0.4; ppMe = 0.2; ppCo = 1.0; if (vON.z > 0.7) { c = vec3(0.25); ppRo = 0.05; ppMe = 1.0; ppCo = 0.0; } }
  else if (part < 4.5) { c = vec3(0.7, 0.62, 0.42); ppRo = 0.4; ppEm = vec3(1.0, 0.78, 0.4) * (0.08 + 1.1 * uLights); }
  else if (part < 5.5) ppTram(c);
  else if (part < 6.5) { c = vec3(0.045, 0.043, 0.042); ppRo = 0.55; ppMe = 0.5; }
  else { c = vec3(0.018); ppRo = 0.92; }
}
`;

export function vehicleMaterial(U) {
  const m = new MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.4, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.09 });
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { uLights: U.uLights, uTime: U.uTime, uNoise: { value: noiseTexture() } });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
${CAR_ATTR}
attribute vec3 aN1;
attribute vec3 aN2;
varying vec3 vBody;
varying vec3 vOP;
varying vec3 vOV;
varying vec3 vVW;
varying vec3 vON;
varying vec4 vCar;`)
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
{
  int t = ppShape();
  bool car = aBody.x < 4.5 || aBody.x > 6.5;
  if (car && t == 1) objectNormal = aN1; else if (car && t == 2) objectNormal = aN2;
  vON = objectNormal;
}`)
      .replace('#include <begin_vertex>', `vec3 transformed = ppCarPos(position);
vBody = aBody; vOP = transformed; vCar = aCar;`)
      .replace('#include <fog_vertex>', `#include <fog_vertex>
{
  mat4 om = modelMatrix;
#ifdef USE_INSTANCING
  om = om * instanceMatrix;
#endif
  vVW = (om * vec4(transformed, 1.0)).xyz - cameraPosition;
  vOV = transpose(mat3(om)) * vVW;   // rigid poses: the transpose is the inverse
}`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
${VEHICLE_FRAG}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
ppVehicle(diffuseColor.rgb);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
if (vBody.x < 0.5 && abs(vOP.x) > 0.6) {
  // pressed panels: a waistline crease that catches the sky, the door skin turning in below it
  float cv = vBody.z, up_ = 0.30 * (smoothstep(2.55, 3.3, cv) - smoothstep(3.3, 3.48, cv)) - 0.16 * (smoothstep(3.3, 3.5, cv) - smoothstep(3.5, 4.0, cv)) - 0.14 * (smoothstep(1.0, 1.6, cv) - smoothstep(1.6, 2.4, cv));
  normal = normalize(normal + (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz * up_);
}`)
      .replace('#include <clearcoat_normal_fragment_begin>', `#ifdef USE_CLEARCOAT
vec3 clearcoatNormal = normal;
#endif`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = ppRo;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = ppMe;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
totalEmissiveRadiance += ppEm;`)
      .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
material.clearcoat *= ppCo;`)
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>
{
  // the sky bake knows no houses: a car in a street mirrors sky only above a ragged
  // roofline, dark walls below it and the road underneath
  vec3 rw = reflect(normalize(vVW), inverseTransformDirection(normal, viewMatrix));
  vec3 wp = vVW + cameraPosition;
  float az = atan(rw.z, rw.x) * 0.95493 + (wp.x + wp.z) * 0.011;
  float line = 0.34 + 0.32 * texture2D(uNoise, vec2(floor(az * 7.0) * 0.137, 0.37), 0.0).r;
  float sky = smoothstep(line - 0.07, line + 0.07, rw.y);
  // along the street itself the gap between the houses reaches the horizon
  float gap = smoothstep(0.93, 0.985, max(abs(rw.x), abs(rw.z)) / max(length(rw.xz), 1e-3));
  sky = max(sky, gap * smoothstep(0.0, 0.12, rw.y));
  float k = mix(0.16, 1.0, sky);
  reflectedLight.indirectSpecular *= k;
#ifdef USE_CLEARCOAT
  clearcoatSpecularIndirect *= k;
#endif
}`);
  };
  m.customProgramCacheKey = () => 'pp-vehicle-1';
  return m;
}

/** Shadows of the right body type (the default depth pass would cast the saloon for all). */
export function vehicleDepthMaterial() {
  const m = new MeshDepthMaterial({ depthPacking: RGBADepthPacking });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
${CAR_ATTR}`)
      .replace('#include <begin_vertex>', 'vec3 transformed = ppCarPos(position);');
  };
  m.customProgramCacheKey = () => 'pp-vehicle-depth-1';
  return m;
}

/**
 * Ground decals: one instanced quad per moving thing. Premultiplied blending lets
 * the same quad darken (alpha: contact shadow) and lighten (rgb: lamp pools, wakes).
 *   aDecal = (kind, half width, half length, light)
 *   kind 0 a person / bike, 1 a car, 2 the tram, 3 a boat (light = wake strength)
 */
export function decalMaterial(U) {
  const m = new ShaderMaterial({
    uniforms: {
      uLights: U.uLights, uFogDensity: U.uFogDensity, uSky: U.uSky, uSkyTop: U.uSkyTop, uTime: U.uTime, uNoise: { value: noiseTexture() },
    },
    transparent: true, depthWrite: false,
    blending: CustomBlending, blendEquation: AddEquation, blendSrc: OneFactor, blendDst: OneMinusSrcAlphaFactor,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    vertexShader: /* glsl */`
attribute vec4 aDecal;
uniform float uLights;
varying vec2 vM;
varying vec4 vD;
varying vec3 vDW;
void main() {
  // the quad covers only what this thing needs right now (lamps off: just its shadow)
  float k = aDecal.x, lit = step(0.02, uLights) * step(0.5, aDecal.w);
  float x = aDecal.y + 0.5, z0 = -aDecal.z - 0.5, z1 = aDecal.z + 0.5;
  if (k > 0.5 && k < 1.5) { x = mix(x, 3.4, lit); z0 = mix(z0, -aDecal.z - 13.0, lit); z1 = mix(z1, aDecal.z + 3.2, lit); }
  else if (k > 1.5 && k < 2.5) { x = mix(x, 5.2, lit); z0 = mix(z0, -aDecal.z - 11.0, lit); }
  else if (k > 2.5) { x = 4.5; z1 = 9.0; z0 = -4.0; }
  vM = vec2(position.x * x, mix(z0, z1, position.z + 0.5));
  if (k > 0.5) vM.x = position.x * 2.0 * x;
  vD = aDecal;
  vec4 wp = modelMatrix * instanceMatrix * vec4(vM.x, 0.0, vM.y, 1.0);
  vDW = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`,
    fragmentShader: /* glsl */`
uniform float uLights, uFogDensity, uTime;
uniform vec3 uSky, uSkyTop;
uniform sampler2D uNoise;
varying vec2 vM;
varying vec4 vD;
varying vec3 vDW;
void main() {
  vec3 add = vec3(0.0);
  float a = 0.0;
  float grit = 0.8 + 0.4 * texture2D(uNoise, vDW.xz * 0.9).g;
  if (vD.x < 0.5) {
    vec2 q = vM / (vD.yz + 0.12);
    a = 0.62 * exp(-dot(q, q) * 2.4) * smoothstep(1.0, 0.7, max(abs(q.x), abs(q.y)));
  } else if (vD.x < 2.5) {
    // a rounded box: deep under the sills, soft at its edge
    vec2 b = abs(vM) - (vD.yz - 0.25);
    float d = length(max(b, 0.0)) + min(max(b.x, b.y), 0.0) - 0.2;
    a = 0.86 * (1.0 - smoothstep(-0.3, 0.38, d));
    float on = step(0.5, vD.w), brake = step(1.5, vD.w);
    float front = -vM.y - vD.z, w = 0.34 + 0.15 * max(front, 0.0);
    float bx = vD.x > 1.5 ? 0.78 : 0.62;
    float l = exp(-pow((vM.x - bx) / w, 2.0)) + exp(-pow((vM.x + bx) / w, 2.0));
    l *= smoothstep(0.1, 2.2, front) * exp(-max(front, 0.0) * 0.17) * (1.0 - smoothstep(8.0, 12.5, front)) * (1.0 - smoothstep(2.4, 3.3, abs(vM.x)));
    add += vec3(1.0, 0.83, 0.58) * l * (bx > 0.7 ? 0.11 : 0.16) * on * grit;
    if (vD.x < 1.5) {
      float back = vM.y - vD.z;
      float g = exp(-dot(vec2(vM.x * 0.75, back - 0.7), vec2(vM.x * 0.75, back - 0.7)) * 0.9) * smoothstep(-0.2, 0.3, back) * (1.0 - smoothstep(2.0, 3.1, back));
      add += vec3(1.0, 0.09, 0.04) * g * (0.03 + 0.045 * brake) * on * grit;
    } else {
      // the tram's windows, spilt along the road on both sides
      float o = abs(vM.x) - vD.y;
      float g = smoothstep(0.0, 0.5, o) * exp(-max(o, 0.0) * 0.75) * (1.0 - smoothstep(3.0, 3.9, o)) * (1.0 - smoothstep(vD.z - 1.0, vD.z + 0.4, abs(vM.y)));
      add += vec3(1.0, 0.72, 0.42) * g * 0.13 * (0.75 + 0.25 * cos(vM.y * 5.71)) * grit;
    }
    add *= uLights;
  } else {
    // a boat: its dark reflection, a soft V of ripples astern, the lantern on the water
    vec2 q = vec2(vM.x / 1.15, vM.y / 2.9);
    a = 0.5 * exp(-dot(q, q) * 1.6);
    float s = vM.y + 1.6, arm = abs(vM.x) - 0.3 - 0.34 * s;
    float rip = 0.5 + 0.5 * sin(arm * 9.0 + s * 1.2 - uTime * 1.5 + 3.0 * texture2D(uNoise, vDW.xz * 0.11).r);
    float v = exp(-arm * arm * (3.5 / (1.0 + 0.25 * max(s, 0.0)))) * smoothstep(0.0, 1.5, s) * (1.0 - smoothstep(4.0, 10.0, s));
    add += mix(uSkyTop, uSky, 0.6) * v * rip * 0.16 * vD.w;
    a += v * (1.0 - rip) * 0.16;
    vec2 lp = vM - vec2(0.0, 2.0);
    add += vec3(1.0, 0.6, 0.26) * uLights * exp(-dot(lp, lp) * 0.42) * 0.3 * (0.7 + 0.5 * rip);
    float e = (1.0 - smoothstep(3.2, 4.4, abs(vM.x))) * (1.0 - smoothstep(6.5, 8.8, vM.y)) * smoothstep(-3.9, -2.8, vM.y);
    add *= e; a *= e;
  }
  float fd = uFogDensity * length(vDW - cameraPosition), fk = exp(-fd * fd);
  gl_FragColor = vec4(add * fk, clamp(a, 0.0, 1.0) * fk);
}`,
  });
  return m;
}
