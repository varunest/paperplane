// The bloom pass: threshold, 6 levels down, 5 back up (see shaders/bloom.js).
// It leaves the frame alone; the final pass adds `texture` on top.
import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { quadVertex, bloomPrefilter, bloomDown, bloomUp } from './shaders/bloom.js';

const LEVELS = 6;

export class SoftBloomPass extends Pass {
  constructor({ strength = 0.4, radius = 0.6, threshold = 1 } = {}) {
    super();
    this.needsSwap = false;
    this.strength = strength;   // applied by the final pass
    this.radius = radius;       // 0..1, how much of each wider level shows
    this.threshold = threshold;
    this.scale = 0.5;           // first level, as a fraction of the frame
    this.targets = Array.from({ length: LEVELS }, (_, i) => {
      const rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
      rt.texture.name = `bloom${i}`;
      return rt;
    });
    const make = (fragmentShader, uniforms, extra) => new THREE.ShaderMaterial({
      vertexShader: quadVertex, fragmentShader, depthTest: false, depthWrite: false, toneMapped: false, ...extra,
      uniforms: { tMap: { value: null }, uTexel: { value: new THREE.Vector2() }, ...uniforms },
    });
    this.pre = make(bloomPrefilter, { uThreshold: { value: 1 } });
    this.down = make(bloomDown, {});
    this.up = make(bloomUp, { uRadius: { value: 0.6 } }, { transparent: true, blending: THREE.NormalBlending });
    this.quad = new FullScreenQuad(this.pre);
  }

  get texture() { return this.targets[0].texture; }

  setSize(w, h) {
    this._w = w; this._h = h;
    let s = this.scale;
    for (const rt of this.targets) {
      rt.setSize(Math.max(2, Math.round(w * s)), Math.max(2, Math.round(h * s)));
      s *= 0.5;
    }
  }

  setScale(scale) { this.scale = scale; if (this._w) this.setSize(this._w, this._h); }

  _blit(renderer, mat, src, dst) {
    mat.uniforms.tMap.value = src.texture;
    mat.uniforms.uTexel.value.set(1 / src.width, 1 / src.height);
    this.quad.material = mat;
    renderer.setRenderTarget(dst);
    this.quad.render(renderer);
  }

  render(renderer, writeBuffer, readBuffer) {
    const auto = renderer.autoClear;
    renderer.autoClear = false;
    const T = this.targets;
    this.pre.uniforms.uThreshold.value = this.threshold;
    this.up.uniforms.uRadius.value = this.radius;
    this._blit(renderer, this.pre, readBuffer, T[0]);
    for (let i = 1; i < LEVELS; i++) this._blit(renderer, this.down, T[i - 1], T[i]);
    for (let i = LEVELS - 1; i > 0; i--) this._blit(renderer, this.up, T[i], T[i - 1]);
    renderer.autoClear = auto;
  }

  dispose() {
    for (const rt of this.targets) rt.dispose();
    this.pre.dispose(); this.down.dispose(); this.up.dispose(); this.quad.dispose();
  }
}
