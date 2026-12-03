// Post chain: RenderPass (HDR, MSAA) -> UnrealBloom (reduced resolution) ->
// FinalPass (light scatter + tone mapping/exposure + sRGB + vignette + grain).
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { Pass, FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { finalVertex, finalFragment } from './shaders/final.js';

const MAX_PIXEL_RATIO = 2;

class FinalPass extends Pass {
  constructor() {
    super();
    this.uniforms = {
      tDiffuse: { value: null },
      tBloom: { value: null },
      uSunUv: { value: new THREE.Vector2(0.5, 0.5) },
      uScatter: { value: 0 },
      uScatterTint: { value: new THREE.Color(1, 1, 1) },
      uVignette: { value: 0.28 },
      uGrain: { value: 0.035 },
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
    this.bloomTexture = null;
    this._key = null;
  }

  setSize(w, h) { this.uniforms.uResolution.value.set(Math.max(1, w), Math.max(1, h)); }

  render(renderer, writeBuffer, readBuffer) {
    this.uniforms.tDiffuse.value = readBuffer.texture;
    this.uniforms.tBloom.value = this.bloomTexture ?? readBuffer.texture;
    this.uniforms.toneMappingExposure.value = renderer.toneMappingExposure;
    const key = `${renderer.outputColorSpace}|${renderer.toneMapping}`;
    if (key !== this._key) {
      this._key = key;
      const d = {};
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

  dispose() { this.material.dispose(); this.fsQuad.dispose(); }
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
  const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.4, 0.55, 0.85);
  bloom.highPassUniforms.smoothWidth.value = 0.35;
  // Bloom runs at a fraction of the composer resolution (it is blurry anyway).
  let bloomScale = 0.5;
  let lastW = 1, lastH = 1;
  const bloomSetSize = bloom.setSize.bind(bloom);
  bloom.setSize = (w, h) => {
    lastW = w; lastH = h;
    bloomSetSize(Math.max(2, Math.round(w * bloomScale)), Math.max(2, Math.round(h * bloomScale)));
  };
  const final = new FinalPass();
  final.bloomTexture = bloom.renderTargetsHorizontal?.[0]?.texture ?? null;

  composer.addPass(renderPass);
  composer.addPass(bloom);
  composer.addPass(final);

  let maxPr = MAX_PIXEL_RATIO;
  let level = 2;
  let cssW = 1, cssH = 1;

  function resize(w, h) {
    cssW = w; cssH = h;
    const pr = Math.min(renderer.getPixelRatio?.() ?? 1, maxPr);
    const samples = msaaSamples(level, pr);
    for (const rt of [composer.renderTarget1, composer.renderTarget2]) {
      if (rt && rt.samples !== samples) { rt.samples = samples; rt.dispose(); }
    }
    composer.setPixelRatio(pr);
    composer.setSize(w, h);
    final.setSize(w * pr, h * pr);
  }

  return {
    composer, bloom, final,
    resize,
    render(dt) {
      final.uniforms.uTime.value = (final.uniforms.uTime.value + (dt || 0)) % 1000;
      composer.render(dt);
    },
    /** 2 = full, 1 = reduced, 0 = minimal. */
    setQuality(newLevel) {
      level = newLevel;
      bloomScale = level >= 2 ? 0.5 : 0.3;
      maxPr = level >= 1 ? MAX_PIXEL_RATIO : 1;
      resize(cssW, cssH);
    },
  };
}
