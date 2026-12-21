// Post chain: RenderPass (HDR + depth, MSAA) -> SoftBloom (reduced resolution) ->
// FinalPass (ambient occlusion, light shafts, tone mapping, grade, grain).
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { Pass, FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { SoftBloomPass } from './bloom.js';
import { createScreenLight } from './screenLight.js';
import { finalVertex, finalFragment } from './shaders/final.js';

// Every pixel past ~1.75 per css px costs as much as the first ones and is close to
// invisible: 2 -> 1.75 is a quarter of the work. The canvas (main.js) stays at
// the screen's own ratio, so the tone mapping and the grain are still native.
const MAX_PIXEL_RATIO = 1.75;

class FinalPass extends Pass {
  constructor(camera, bloom) {
    super();
    // the frame buffer never swaps: one HDR target is enough
    this.needsSwap = false;
    this.camera = camera;
    this.bloom = bloom;
    this.light = createScreenLight();
    this.ao = true;
    this.dense = false; // a retina-like frame, see screenLight.js
    this.uniforms = {
      tDiffuse: { value: null },
      tBloom: { value: null },
      tShafts: { value: null },
      tAO: { value: null },
      tDepth: { value: null },
      uNearFar: { value: new THREE.Vector2(0.1, 3000) },
      uAOTexel: { value: new THREE.Vector2(1, 1) },
      uFogDensity: { value: 0.002 },
      uBloom: { value: 0.4 },
      uScatter: { value: 0 },
      uScatterTint: { value: new THREE.Color(1, 1, 1) },
      uVignette: { value: 0.28 },
      uGrain: { value: 0.016 },
      uTime: { value: 0 },
      uResolution: { value: new THREE.Vector2(1, 1) },
      toneMappingExposure: { value: 1 },
    };
    this.material = new THREE.RawShaderMaterial({
      name: 'AtmosphereFinal',
      uniforms: this.uniforms,
      vertexShader: finalVertex,
      fragmentShader: finalFragment,
    });
    this.fsQuad = new FullScreenQuad(this.material);
    this._key = null;
  }

  setSize(w, h) {
    this.uniforms.uResolution.value.set(Math.max(1, w), Math.max(1, h));
    this.light.setSize(w, h, this.dense);
    this.uniforms.uAOTexel.value.set(1 / this.light.aoSize.x, 1 / this.light.aoSize.y);
  }

  render(renderer, writeBuffer, readBuffer) {
    this.uniforms.tDiffuse.value = readBuffer.texture;
    this.uniforms.tBloom.value = this.bloom.texture;
    this.uniforms.uBloom.value = this.bloom.strength;
    const depth = readBuffer.depthTexture;
    const ao = this.ao && !!depth;
    if (ao) {
      this.light.renderAO(renderer, depth, this.camera);
      this.uniforms.tAO.value = this.light.aoTexture;
      this.uniforms.tDepth.value = depth;
      this.uniforms.uNearFar.value.set(this.camera.near, this.camera.far);
    }
    if (depth && this.uniforms.uScatter.value > 0.001) this.light.renderShafts(renderer, depth);
    this.uniforms.tShafts.value = this.light.shaftTexture;
    this.uniforms.toneMappingExposure.value = renderer.toneMappingExposure;
    const key = `${renderer.outputColorSpace}|${renderer.toneMapping}|${ao}`;
    if (key !== this._key) {
      this._key = key;
      const d = {};
      if (ao) d.USE_AO = '';
      if (THREE.ColorManagement.getTransfer(renderer.outputColorSpace) === THREE.SRGBTransfer) d.SRGB_TRANSFER = '';
      const tm = renderer.toneMapping;
      if (tm === THREE.ACESFilmicToneMapping) d.ACES_FILMIC_TONE_MAPPING = '';
      else if (tm === THREE.AgXToneMapping) d.AGX_TONE_MAPPING = '';
      else if (tm === THREE.NeutralToneMapping) d.NEUTRAL_TONE_MAPPING = '';
      else if (tm === THREE.LinearToneMapping) d.LINEAR_TONE_MAPPING = '';
      this.material.defines = d;
      this.material.needsUpdate = true;
    }
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.fsQuad.render(renderer);
  }

  dispose() { this.light.dispose(); this.material.dispose(); this.fsQuad.dispose(); }
}

// MSAA on the HDR target is costly at retina density (measured ~55 -> ~93 fps
// at DPR 2 with 4x vs none), and at DPR >= 1.5 the pixel density already
// hides most stair-stepping. So: 4x MSAA only at low DPR on full quality.
export function msaaSamples(level, pixelRatio) {
  return level >= 2 && pixelRatio < 1.5 ? 4 : 0;
}

function defaultComposer(renderer) {
  const size = renderer.getSize(new THREE.Vector2());
  const pr = Math.min(renderer.getPixelRatio(), MAX_PIXEL_RATIO);
  const rt = new THREE.WebGLRenderTarget(size.x * pr, size.y * pr, {
    type: THREE.HalfFloatType,
    samples: msaaSamples(2, pr),
    depthTexture: new THREE.DepthTexture(size.x * pr, size.y * pr, THREE.UnsignedIntType),
  });
  return new EffectComposer(renderer, rt);
}

/**
 * createPost(renderer, scene, camera, { makeComposer }) => {
 *   composer, bloom, final, resize(w, h), render(dt), setQuality(level)
 * }
 * makeComposer is injectable for tests.
 */
export function createPost(renderer, scene, camera, { makeComposer = defaultComposer } = {}) {
  const composer = makeComposer(renderer);
  const renderPass = new RenderPass(scene, camera);
  const bloom = new SoftBloomPass();
  const final = new FinalPass(camera, bloom);

  composer.addPass(renderPass);
  composer.addPass(bloom);
  composer.addPass(final);

  let maxPr = MAX_PIXEL_RATIO;
  let level = 2;
  let scale = 1;
  let cssW = 1, cssH = 1;

  function resize(w, h) {
    cssW = w; cssH = h;
    const own = renderer.getPixelRatio?.() ?? 1;
    // a plain 1x screen has no density to give up: level 0 goes a little under it
    const soft = level === 0 && own < 1.5 ? 0.85 : 1;
    const pr = Math.min(own * soft, maxPr) * scale;
    const samples = msaaSamples(level, pr);
    for (const rt of [composer.renderTarget1, composer.renderTarget2]) {
      if (rt && rt.samples !== samples) { rt.samples = samples; rt.dispose(); }
    }
    final.dense = pr >= 1.5;
    composer.setPixelRatio(pr);
    composer.setSize(w, h); // sizes every pass too
    final.setSize(w * pr, h * pr);
  }

  return {
    composer, bloom, final,
    resize,
    render(dt) {
      final.uniforms.uTime.value = (final.uniforms.uTime.value + (dt || 0)) % 1000;
      composer.render(dt);
    },
    /**
     * 2 = full; 1 = no occlusion pass, smaller bloom, pixel ratio up to 1.5;
     * 0 = pixel ratio 1 (0.85 on a 1x screen). renderScale (0.75) is the last resort below 0.
     */
    setQuality(newLevel, renderScale = 1) {
      level = newLevel;
      scale = renderScale;
      final.ao = level >= 2;
      bloom.setScale(level >= 2 ? 0.5 : 0.3);
      maxPr = level >= 2 ? MAX_PIXEL_RATIO : level === 1 ? 1.5 : 1;
      resize(cssW, cssH);
    },
  };
}
