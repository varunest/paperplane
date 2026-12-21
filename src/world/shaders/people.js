// People and birds in motion, all in the vertex shader (aPed / aBird carry each
// one's own pace and phase, so nothing is animated on the CPU).
//
// PEOPLE_GLSL: ppPerson(position, normal) poses a figure built standing at rest
// (forward -Z, hip joint at y 0.90, knee 0.50, shoulder 1.42, elbow 1.14).
//   aPed = (variant 0 none / 1 bag / 2 umbrella / 3 riding a bike, phase, speed m/s, look)
//   aPart: 0 top, 1 bag, 2 umbrella, 3/4 legs, 5 skin, 6 hair, 7 own colour, 8 legwear, 9 long hair,
//          10 skirt, 11 scarf, 12 coat, 13 bun, 14/15 sleeves, 16/17 hands
import { MeshDepthMaterial, RGBADepthPacking } from 'three';

export const PEOPLE_GLSL = /* glsl */`
// rotate (y, z) of p about a joint; a > 0 carries what hangs below it forward (-Z)
void ppHinge(inout vec3 p, inout vec3 n, vec2 j, float a) {
  float c = cos(a), s = sin(a);
  vec2 q = p.yz - j;
  p.yz = j + vec2(q.x * c - q.y * s, q.y * c + q.x * s);
  n.yz = vec2(n.y * c - n.z * s, n.z * c + n.y * s);
}
bool ppShown() {
  // aPed.w: the walker's look, packed: skin (2 bits), hair colour (2), legwear (2), style (2), scarf (1)
  float style = mod(floor(aPed.w / 64.0), 4.0);
  if (aPart < 2.5) return aPart < 0.5 || abs(aPart - aPed.x) < 0.1;      // a bag or an umbrella: this one carries it?
  if (aPart > 8.5 && aPart < 9.5) return style > 0.5 && style < 2.5;       // long hair
  if (aPart > 9.5 && aPart < 10.5) return style > 1.5 && style < 2.5;      // a skirt
  if (aPart > 10.5 && aPart < 11.5) return mod(floor(aPed.w / 256.0), 2.0) > 0.5; // a scarf
  if (aPart > 11.5 && aPart < 13.5) return style > 2.5;                    // a long coat, a bun
  return true;
}
void ppPerson(inout vec3 p, inout vec3 n, float time) {
  if (!ppShown()) { p *= 0.0; return; }
  bool bike = aPed.x > 2.5;
  float v = aPed.z, go = smoothstep(0.02, 0.3, v);
  // stride grows with pace; the cadence follows, so the planted foot does not slide
  float cycle = 0.95 + 0.38 * v;
  float A = go * clamp(cycle / 3.45, 0.0, 0.5);
  float phi = time * 6.2832 * v / cycle + aPed.y;
  bool leg = aPart > 2.5 && aPart < 4.5, arm = aPart > 13.5;
  float sgn = leg ? (aPart < 3.5 ? 1.0 : -1.0) : arm ? (mod(aPart, 2.0) < 0.5 ? 1.0 : -1.0) : 0.0;
  if (leg) {
    float hip, knee;
    if (bike) {
      // two-bone reach from the saddle to a pedal going round
      float ps = time * v * 1.75 + aPed.y;
      vec2 P = vec2(0.40, 0.05) + 0.16 * sgn * vec2(cos(ps), -sin(ps)), H = vec2(1.0, 0.2);
      vec2 D = P - H;
      float d = clamp(length(D), 0.2, 0.835), b = acos(d / 0.84);
      hip = atan(-D.y, -D.x) + b; knee = 2.0 * b;
    } else {
      float ph = phi + (sgn < 0.0 ? 3.14159 : 0.0);
      hip = A * sin(ph) + 0.05 * go + (1.0 - go) * sgn * 0.05;
      // the knee folds as the leg swings through, and gives a little as it takes the weight
      float sw = max(0.0, cos(ph + 0.55));
      knee = 0.05 + go * (0.95 * sw * sw + 0.12 * max(0.0, sin(ph - 0.4)));
    }
    ppHinge(p, n, vec2(0.5, 0.0), -knee * smoothstep(0.58, 0.44, p.y));
    ppHinge(p, n, vec2(0.92, 0.0), hip);
    if (bike) p.yz += vec2(0.08, 0.2);
  } else if (arm && !bike) {
    float hold = aPed.x > 1.5 && sgn < 0.0 ? 1.0 : 0.0;                    // the umbrella hand
    float ph = phi + (sgn < 0.0 ? 0.0 : 3.14159);
    float sh = mix(A * 0.85 * sin(ph) - 0.03, 0.35, hold);
    float el = mix(0.2 + go * 0.22 * (1.0 + sin(ph)), 1.75, hold);
    if (aPed.x > 0.5 && aPed.x < 1.5 && sgn < 0.0) sh *= 0.35;               // the arm over the bag
    ppHinge(p, n, vec2(1.14, 0.0), el * smoothstep(1.2, 1.08, p.y));
    ppHinge(p, n, vec2(1.42, 0.0), sh);
  }
  if (bike) return;
  if ((aPart > 9.5 && aPart < 10.5) || (aPart > 11.5 && aPart < 12.5)) {
    // cloth below the hip follows the legs, front with one and back with the other
    float low = smoothstep(0.98, 0.5, p.y);
    p.z += low * (0.1 * A * 2.0 * sin(phi) * sign(p.x + 0.001) - 0.012) ;
    p.z *= 1.0 + low * A * 0.7 * abs(sin(phi));
  }
  // shoulders and hips counter-rotate a little, the body rises over the planted leg
  float up = smoothstep(0.85, 1.3, p.y);
  float tw = A * (leg ? 0.12 : mix(0.16, -0.2, up)) * sin(phi);
  p.xz += vec2(p.z, -p.x) * tw;
  p.y += go * (0.018 * cos(2.0 * phi) - 0.03);
  p.x += go * 0.014 * cos(phi) * (leg ? smoothstep(0.1, 0.9, p.y) : 1.0) + (1.0 - go) * 0.012 * sin(time * 0.5 + aPed.y) * up;
  p.z -= go * 0.035 * up;
}
`;

/** Real walkers' shadows: the depth pass poses them and hides what they do not carry. */
export function peopleDepthMaterial(U) {
  const m = new MeshDepthMaterial({ depthPacking: RGBADepthPacking });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = U.uTime;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
uniform float uTime;
attribute float aPart;
attribute vec4 aPed;
${PEOPLE_GLSL}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
{ vec3 pn = vec3(0.0, 1.0, 0.0); ppPerson(transformed, pn, uTime); }`);
  };
  m.customProgramCacheKey = () => 'pp-people-depth-1';
  return m;
}

/**
 * Birds. Geometry: wings spread along x; aWing = (0 body / 1 wing / 2 leg, sheen mask).
 * aBird = (phase, wing beats rad/s, how much it glides 0..1, half span).
 * aRest: 1 = perched (wings folded, still), 0 = flying (the default).
 */
export const BIRD_VERT_PARS = /* glsl */`
uniform float uTime;
attribute vec4 aBird;
attribute vec2 aWing;
attribute float aRest;
varying float vSheen;
varying float vWingT;`;

export const BIRD_VERT = /* glsl */`
vec3 ppBirdN = vec3(normal);
vec3 ppBirdP = position;
vSheen = aWing.y; vWingT = 0.0;
{
  float ph = uTime * aBird.y + aBird.x * 6.2832;
  // the downstroke is the slow, strong half
  ph += 0.38 * cos(ph);
  float glide = aBird.z * smoothstep(-0.25, 0.45, sin(uTime * 0.31 + aBird.x * 11.0) + 0.35 * sin(uTime * 0.83 + aBird.x * 5.0));
  float beat = (1.0 - glide) * (1.0 - aRest);
  float raise = max(0.0, cos(ph)) * beat;                 // the upstroke: the hand folds and trails
  float sd = sign(ppBirdP.x), root = 0.035, span = max(aBird.w, 0.05), wrist = span * 0.44;
  if (aWing.x > 0.5 && aWing.x < 1.5) {
    float x = max(abs(ppBirdP.x) - root, 0.0), inn = min(x, wrist), out_ = max(x - wrist, 0.0);
    vWingT = x / span;
    float t1 = 0.13 * glide + beat * (0.08 + 0.62 * sin(ph));
    float t2 = t1 * 0.75 - 0.10 * glide + beat * 0.6 * sin(ph - 0.95) - 0.35 * raise;
    vec3 fly = vec3(root + inn * cos(t1) * (1.0 - 0.14 * raise) + out_ * cos(t2) * (1.0 - 0.38 * raise),
                    ppBirdP.y + inn * sin(t1) + out_ * sin(t2),
                    ppBirdP.z - inn * 0.22 * raise + out_ * 0.75 * raise);
    // folded: the wing wraps the flank, wrist low and forward, its tip over the tail
    float al = -0.045 + vWingT * 0.17 + ppBirdP.z * 0.22, h = 0.03 + ppBirdP.z * 0.28 - vWingT * 0.012;
    float gx = 0.066 * sqrt(max(0.0, 1.0 - h * h / 0.0049)) * (1.0 - 0.6 * smoothstep(0.02, 0.16, al)) + 0.005;
    vec3 fold = vec3(gx, 0.117 + h, al);
    ppBirdP = mix(fly, fold, aRest);
    ppBirdP.x *= sd;
    float tn = x > wrist ? t2 : t1;
    ppBirdN = mix(vec3(-sd * sin(tn), cos(tn), 0.0), vec3(sd * 0.85, 0.5, 0.1), aRest);
  } else if (aWing.x > 1.5) {
    ppBirdP = mix(ppBirdP * 0.0, ppBirdP, aRest);         // legs only when standing
  }
  // the body answers each beat, and sits up when perched
  ppBirdP.y -= 0.05 * span * sin(ph) * beat;
  if (aRest > 0.0 && aWing.x < 1.5) {
    float up = 0.42 * aRest, c = cos(up), s = sin(up);
    vec2 q = ppBirdP.yz - vec2(0.115, 0.03);
    ppBirdP.yz = vec2(0.115, 0.03) + vec2(q.x * c - q.y * s, q.y * c + q.x * s);
    ppBirdN.yz = vec2(ppBirdN.y * c - ppBirdN.z * s, ppBirdN.z * c + ppBirdN.y * s);
    // now and then the head looks about
    float hd = step(0.5, aWing.y) * aRest * 0.018 * sin(uTime * 1.7 + aBird.x * 17.0) * smoothstep(0.2, 0.9, sin(uTime * 0.6 + aBird.x * 29.0));
    ppBirdP.x += hd; ppBirdP.z += hd * 0.7;
  }
}`;
