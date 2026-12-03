// A subtle airflow streak on the plane while it rides moving air: a few hair-thin
// streamlines that flow back over the top of each wing and trail off behind the
// tips, with soft light pulses running along them. Additive, palette-tinted
// (windRibbon), invisible in still air. One draw call. It is a scene SIBLING of the
// plane (never a child: story measures and scales the plane group); flight/index.js
// copies the plane's transform onto it each frame. planeMesh.js is not touched.
//
//   createAirflow() => { object: Mesh, update(dt, palette, {level 0..1, speed m/s}) , dispose() }
import * as THREE from 'three';

// The dart in plane-local space (forward -Z, up +Y; see planeMesh.js, SCALE 1.4):
// nose z -0.91, leading-edge corner at x ±0.60 z +0.22, trailing edge z ~ +0.55.
const NOSE_Z = -0.91, LE_X = 0.6, LE_Z = 0.22, TE_Z = 0.55;
const LINES = [ // [x (abs), trail length behind the trailing edge, width]
  [0.13, 0.7, 0.014], [0.27, 0.9, 0.013], [0.41, 1.0, 0.012], [0.55, 2.2, 0.016],
];
const SEG = 18;

function buildGeometry() {
  const pos = [], uv = [], seed = [], wid = [], idx = [];
  let v = 0;
  LINES.forEach(([ax, trail, width], li) => {
    for (const side of [-1, 1]) {
      const x = side * ax;
      const z0 = NOSE_Z + (ax / LE_X) * (LE_Z - NOSE_Z) + 0.02; // on the leading edge
      const z1 = TE_Z + trail;
      const s = ((li * 0.37 + (side > 0 ? 0.5 : 0)) % 1);
      for (let i = 0; i <= SEG; i++) {
        const u = i / SEG;
        const z = z0 + (z1 - z0) * u;
        // ride just over the dihedral top surface, then drift up a touch behind the wing
        const behind = Math.max(0, z - TE_Z);
        const y = 0.34 * ax + 0.03 + behind * 0.06;
        const xx = x * (1 + behind * 0.08); // and spread a little in the wake
        for (const e of [-1, 1]) {
          pos.push(xx, y, z); // centre; widened toward the camera in the shader
          uv.push(u, e);
          seed.push(s);
          wid.push(width);
        }
        if (i < SEG) idx.push(v, v + 1, v + 2, v + 1, v + 3, v + 2);
        v += 2;
      }
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('aSeed', new THREE.Float32BufferAttribute(seed, 1));
  g.setAttribute('aWidth', new THREE.Float32BufferAttribute(wid, 1));
  g.setIndex(idx);
  return g;
}

export function createAirflow() {
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 }, uLevel: { value: 0 }, uColor: { value: new THREE.Color(1, 0.95, 0.85) },
      uFlow: { value: 1 },
    },
    vertexShader: /* glsl */`
      attribute float aSeed; attribute float aWidth;
      varying vec2 vUv; varying float vSeed;
      void main() {
        vUv = uv; vSeed = aSeed;
        // camera-facing strip: the chase camera sees the wings almost edge-on
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vec3 t = normalize((modelViewMatrix * vec4(0.0, 0.0, 1.0, 0.0)).xyz);
        vec3 side = cross(t, normalize(-mv.xyz));
        side = dot(side, side) > 1e-8 ? normalize(side) : vec3(1.0, 0.0, 0.0);
        mv.xyz += side * uv.y * aWidth;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */`
      uniform float uTime; uniform float uLevel; uniform vec3 uColor; uniform float uFlow;
      varying vec2 vUv; varying float vSeed;
      void main() {
        float across = 1.0 - vUv.y * vUv.y;
        // light pulses flowing back over the wing (comet: bright head, soft tail)
        float f = fract(vUv.x * 2.2 - uTime * uFlow + vSeed);
        float comet = pow(f, 4.0) * (1.0 - smoothstep(0.9, 1.0, f));
        float ends = smoothstep(0.0, 0.12, vUv.x) * (1.0 - smoothstep(0.55, 1.0, vUv.x));
        float a = across * ends * (0.25 + 0.75 * comet) * uLevel * 1.5;
        if (a < 0.002) discard;
        gl_FragColor = vec4(uColor * a, a);
      }`,
    transparent: true, depthWrite: false, depthTest: false, // drawn over the paper: it hugs the wing
    blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(buildGeometry(), mat);
  mesh.name = 'plane-airflow';
  mesh.frustumCulled = false;
  mesh.renderOrder = 4;
  mesh.visible = false;
  let level = 0, time = 0;
  const white = new THREE.Color(1, 1, 1);

  return {
    object: mesh,
    update(dt, palette, { level: target = 0, speed = 11 } = {}) {
      time += dt || 0;
      level += (THREE.MathUtils.clamp(target, 0, 1) - level) * (1 - Math.exp(-(dt || 0) / 0.35));
      mesh.visible = level > 0.01;
      mat.uniforms.uLevel.value = level;
      mat.uniforms.uTime.value = time;
      mat.uniforms.uFlow.value = 0.9 + 0.12 * speed; // the air streams past faster when fast
      if (palette?.windRibbon) mat.uniforms.uColor.value.copy(palette.windRibbon).lerp(white, 0.25);
    },
    dispose() {
      mesh.parent?.remove(mesh);
      mesh.geometry.dispose();
      mat.dispose();
    },
  };
}
