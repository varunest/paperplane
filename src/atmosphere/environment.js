// Image-based light: the palette's sky (no sun disk; the DirectionalLight owns
// the sun) is baked into a small PMREM cube that lights every standard material
// and shows up in glass, water, metal and wet stone. The bake is refreshed only
// when the palette has moved on by a step, or on a jump.
import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { skyVertex, skyFragment } from './shaders/sky.js';
import { atmoSH } from './fog.js';

const STEP = 0.02; // palette progress between bakes (40 m of flight)

const JUMP = 0.05; // a bigger step (a new run): the fit is waited for, not read back later

// Nine texels, one coefficient each: the bake's blurriest level projected on the first
// nine spherical harmonics (the constants fold basis and normalisation together, in
// atmoSkyLight's form, fog.js).
const fitFragment = /* glsl */`
uniform samplerCube env;
float basis(int i, vec3 n) {
  if (i == 0) return 1.0;
  if (i == 1) return n.y;
  if (i == 2) return n.z;
  if (i == 3) return n.x;
  if (i == 4) return n.x * n.y;
  if (i == 5) return n.y * n.z;
  if (i == 6) return 3.0 * n.z * n.z - 1.0;
  if (i == 7) return n.x * n.z;
  return n.x * n.x - n.y * n.y;
}
void main() {
  int i = int(gl_FragCoord.x);
  vec3 sum = vec3(0.0);
  float norm = 0.0;
  for (int k = 0; k < 256; k++) { // an even spread over the sphere
    float y = 1.0 - (float(k) + 0.5) / 128.0, a = float(k) * 2.39996323, r = sqrt(1.0 - y * y);
    vec3 n = vec3(cos(a) * r, y, sin(a) * r);
    float b = basis(i, n);
    sum += textureLod(env, n, 16.0).rgb * b;
    norm += b * b;
  }
  gl_FragColor = vec4(sum / norm, 1.0);
}
`;

export function createEnvironment(renderer, scene, skyUniforms) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  const material = new THREE.ShaderMaterial({
    name: 'AtmosphereEnv',
    defines: { ENV_BAKE: '' },
    uniforms: skyUniforms, // the live sky's own values
    vertexShader: skyVertex,
    fragmentShader: skyFragment,
    side: THREE.BackSide,
    depthWrite: false,
    toneMapped: false,
  });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(50, 32, 24), material);
  dome.frustumCulled = false;
  envScene.add(dome);

  const fitRT = new THREE.WebGLRenderTarget(9, 1, { type: THREE.HalfFloatType, depthBuffer: false });
  const fitMat = new THREE.ShaderMaterial({
    name: 'AtmosphereSkyFit', uniforms: { env: { value: null } }, depthTest: false, depthWrite: false, toneMapped: false,
    vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }', fragmentShader: fitFragment,
  });
  const fitQuad = new FullScreenQuad(fitMat);
  const texels = new Uint16Array(36);
  let reading = false;
  const take = () => {
    for (let i = 0; i < 9; i++) atmoSH.value[i].set(...[0, 1, 2].map((c) => THREE.DataUtils.fromHalfFloat(texels[i * 4 + c])));
  };
  function fit(texture, wait) {
    const prev = renderer.getRenderTarget();
    fitMat.uniforms.env.value = texture;
    renderer.setRenderTarget(fitRT);
    fitQuad.render(renderer);
    renderer.setRenderTarget(prev);
    if (wait) { renderer.readRenderTargetPixels(fitRT, 0, 0, 9, 1, texels); take(); return; }
    if (reading) return; // (the next bake is seconds away)
    reading = true;
    renderer.readRenderTargetPixelsAsync(fitRT, 0, 0, 9, 1, texels).then(take, () => {}).finally(() => { reading = false; });
  }

  let target = null;
  let bakedAt = -1;

  return {
    get texture() { return target?.texture ?? null; },
    /** Call after the sky's uniforms are up to date. */
    update(palette) {
      const p = palette.progress ?? 0;
      scene.environmentIntensity = palette.envIntensity ?? 1;
      if (target && Math.abs(p - bakedAt) < STEP) return false;
      const next = pmrem.fromScene(envScene, 0, 0.1, 100);
      scene.environment = next.texture;
      target?.dispose();
      target = next;
      fit(next.texture, Math.abs(p - bakedAt) > JUMP || bakedAt < 0);
      bakedAt = p;
      return true;
    },
  };
}
