// The plane's own air while it rides the wind: two faint threads of condensed vapour
// that curl off the wingtips, widen and are gone within a couple of metres, and a little
// dust stirred up by the slipstream, streaming back past the wings and closing in behind
// the tail. Barely there; invisible in still air. One draw call, no lines.
// It is a scene SIBLING of the plane (never a child: story measures and scales the plane
// group); flight/index.js copies the plane's transform onto it each frame.
//
//   createAirflow() => { object: Mesh, update(dt, palette, {level 0..1, speed m/s}) , dispose() }
import * as THREE from 'three';
import { noiseTexture } from '../core/noiseTex.js';
import { fogUniforms } from '../atmosphere/fog.js';

// The dart in plane-local space (forward -Z, up +Y; see planeMesh.js, SCALE 1.4):
// nose z -0.91, leading-edge corner at x ±0.60 z +0.22, wingtips about x ±0.62 z +0.5.
const TIP = [0.62, 0.2, 0.5];
const PUFFS = 9;      // per wingtip, evenly spaced in age and overlapping: they read as one wisp
const DUST = 44;
const TRAIL = 2.6;    // m of vapour behind the tips

function buildGeometry() {
  const quad = new THREE.PlaneGeometry(2, 2);
  const g = new THREE.InstancedBufferGeometry();
  g.index = quad.index;
  g.setAttribute('position', quad.attributes.position);
  const n = PUFFS * 2 + DUST;
  const a = new Float32Array(n * 4); // phase, x (side for vapour, -1..1 for dust), y, kind (0 vapour, 1 dust)
  for (let i = 0; i < PUFFS * 2; i++) a.set([Math.floor(i / 2) / PUFFS, i % 2 ? 1 : -1, 0, 0], i * 4);
  for (let i = 0; i < DUST; i++) {
    // golden-ratio sequences: even, never a grid
    const p = (i * 0.7549) % 1, x = ((i * 0.618) % 1) * 2 - 1, y = ((i * 0.5698) % 1) * 2 - 1;
    a.set([p, x, y, 1], (PUFFS * 2 + i) * 4);
  }
  g.setAttribute('aP', new THREE.InstancedBufferAttribute(a, 4));
  g.instanceCount = n;
  return g;
}

export function createAirflow() {
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uFlow: { value: 0 }, uTime: { value: 0 }, uLevel: { value: 0 }, uNoise: { value: noiseTexture() },
      uSun: { value: new THREE.Color(1, 0.8, 0.6) }, uSky: { value: new THREE.Color(0.3, 0.3, 0.3) },
      fogSunDir: fogUniforms.fogSunDir,
    },
    vertexShader: /* glsl */`
      attribute vec4 aP;
      uniform float uFlow; uniform float uTime; uniform vec3 fogSunDir; uniform vec3 uSun; uniform vec3 uSky;
      varying vec2 vQ; varying float vA; varying vec3 vCol; varying vec3 vN; varying float vDust;
      void main() {
        vQ = position.xy; vDust = aP.w;
        float turn = aP.x + uFlow * (aP.w > 0.5 ? 0.3 + 0.2 * fract(aP.x * 7.0) : 0.42);
        float f = fract(turn), gen = floor(turn);
        vec3 p; float la, lb;
        if (aP.w < 0.5) {
          // rolled up behind the tip: a slow corkscrew that opens as it ages
          float roll = aP.y * (f * 5.0 - uTime * 0.9);
          float rr = 0.02 + 0.1 * f;
          p = vec3(aP.y * (${TIP[0]} - 0.05 * f) + cos(roll) * rr, ${TIP[1]} + sin(roll) * rr + 0.05 * f, ${TIP[2]} + f * ${TRAIL.toFixed(1)});
          lb = 0.022 + 0.13 * f; la = lb + 0.26;
          vA = smoothstep(0.0, 0.08, f) * (1.0 - f) * (1.0 - f) * 0.5;
        } else {
          // dust parts around the wings, quickens, and closes in the wake behind the tail
          float z = mix(-1.7, 3.0, f);
          float open = exp(-z * z * 0.7), wake = smoothstep(0.4, 2.6, z);
          float ang = aP.y * 2.6 + wake * 1.6 * sign(aP.y);
          float r = (0.35 + 0.5 * abs(aP.z)) * (1.0 + 0.35 * open) * (1.0 - 0.35 * wake) + 0.1;
          p = vec3(sin(ang) * r * 1.15, cos(ang) * r * 0.6 + 0.1, z);
          p.xy += 0.05 * vec2(sin(uTime * 1.7 + aP.x * 50.0), cos(uTime * 1.3 + aP.x * 70.0));
          lb = 0.007 + 0.007 * fract(aP.x * 23.0); la = lb * 2.0;
          vA = smoothstep(0.0, 0.2, f) * (1.0 - smoothstep(0.6, 1.0, f)) * 0.55;
        }
        vec4 wp = modelMatrix * vec4(p, 1.0);
        vec3 c = (viewMatrix * wp).xyz, v = normalize(c);
        vec3 a = normalize((modelViewMatrix * vec4(0.0, 0.0, 1.0, 0.0)).xyz + vec3(1e-6, 0.0, 0.0));
        vec3 ap = a - v * dot(a, v);
        float s = length(ap);
        vec3 e1 = s > 0.02 ? ap / s : vec3(1.0, 0.0, 0.0);
        // a soft ellipsoid's silhouette: long from the side, round from behind
        c += e1 * vQ.x * sqrt(la * la * s * s + lb * lb * (1.0 - s * s)) + cross(e1, v) * vQ.y * lb;
        float m = max(dot(normalize(wp.xyz - cameraPosition), fogSunDir), 0.0);
        vCol = uSun * (0.35 + 1.2 * m * m * m * m) + uSky;
        vCol *= min(1.0, 1.4 / max(max(vCol.r, vCol.g), max(vCol.b, 1e-4)));
        if (aP.w < 0.5) vA *= 0.3 + 0.7 * s; // seen from behind, the puffs line up: keep the sum faint
        vN = vec3(fract(gen * 0.37 + aP.x) * 5.0, fract(gen * 0.61 + aP.y * 0.3) * 5.0, 0.0);
        gl_Position = projectionMatrix * vec4(c, 1.0);
      }`,
    fragmentShader: /* glsl */`
      uniform float uLevel; uniform sampler2D uNoise;
      varying vec2 vQ; varying float vA; varying vec3 vCol; varying vec3 vN; varying float vDust;
      void main() {
        float r2 = dot(vQ, vQ);
        if (r2 > 1.0) discard;
        float d = (1.0 - r2) * (1.0 - r2);
        if (vDust < 0.5) d *= smoothstep(0.25, 0.75, texture2D(uNoise, vQ * vec2(0.1, 0.06) + vN.xy).r);
        float a = d * vA * uLevel;
        if (a < 0.002) discard;
        gl_FragColor = vec4(vCol * a, a * 0.7);
      }`,
    transparent: true, depthWrite: false,
    // premultiplied: vapour both veils what is behind it and catches the light
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
  });
  const mesh = new THREE.Mesh(buildGeometry(), mat);
  mesh.name = 'plane-airflow';
  mesh.frustumCulled = false;
  mesh.renderOrder = 4;
  mesh.visible = false;
  let level = 0, time = 0, flow = 0;

  return {
    object: mesh,
    update(dt, palette, { level: target = 0, speed = 11 } = {}) {
      time += dt || 0;
      level += (THREE.MathUtils.clamp(target, 0, 1) - level) * (1 - Math.exp(-(dt || 0) / 0.35));
      // integrated, so a change of speed never makes the vapour jump
      flow += (dt || 0) * (0.6 + 0.07 * speed);
      mesh.visible = level > 0.01;
      const U = mat.uniforms;
      U.uLevel.value = level; U.uTime.value = time; U.uFlow.value = flow;
      if (palette?.windRibbon) {
        U.uSun.value.copy(palette.sunColor).lerp(palette.windRibbon, 0.4).multiplyScalar((palette.sunIntensity ?? 3) / Math.PI);
        U.uSky.value.copy(palette.windRibbon).multiplyScalar(0.3);
      }
    },
    dispose() {
      mesh.parent?.remove(mesh);
      mesh.geometry.dispose();
      mat.dispose();
    },
  };
}
