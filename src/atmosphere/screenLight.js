// Half-resolution (a third on dense screens) ambient occlusion and quarter-resolution light shafts, from the
// frame's depth texture (see shaders/ao.js). The final pass composites both.
import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { quadVertex } from './shaders/bloom.js';
import { aoFragment, aoBlurFragment, shaftFragment, shaftBlurFragment } from './shaders/ao.js';

const target = (name, format) => {
  const rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, format, depthBuffer: false });
  rt.texture.name = name;
  return rt;
};
const V2 = (x = 1, y = 1) => ({ value: new THREE.Vector2(x, y) });

export function createScreenLight() {
  const aoA = target('ao', THREE.RGFormat), aoB = target('ao-blur', THREE.RGFormat);
  const shA = target('shafts', THREE.RedFormat), shB = target('shafts-blur', THREE.RedFormat);
  const nearFar = V2(0.1, 3000), sunUv = V2(0.5, 0.5);
  const make = (fragmentShader, uniforms) => new THREE.ShaderMaterial({
    vertexShader: quadVertex, fragmentShader, uniforms, depthTest: false, depthWrite: false, toneMapped: false,
  });
  const ao = make(aoFragment, { tDepth: { value: null }, uNearFar: nearFar, uTexel: V2(), uProj: V2(), uFogDensity: { value: 0 } });
  const aoBlur = make(aoBlurFragment, { tMap: { value: null }, uStep: V2() });
  const shaft = make(shaftFragment, { tDepth: { value: null }, uNearFar: nearFar, uSunUv: sunUv, uAspect: { value: 1 } });
  const shaftBlur = make(shaftBlurFragment, { tMap: { value: null }, uSunUv: sunUv });
  const quad = new FullScreenQuad(ao);
  let W = 1, H = 1;
  const draw = (renderer, mat, dst) => { quad.material = mat; renderer.setRenderTarget(dst); quad.render(renderer); };

  return {
    aoTexture: aoB.texture, shaftTexture: shB.texture, sunUv: sunUv.value,
    aoSize: new THREE.Vector2(1, 1),
    /** dense: more than ~1.5 pixels per css px; occlusion is soft, a third of them will do. */
    setSize(w, h, dense = false) {
      W = Math.max(1, w); H = Math.max(1, h);
      const f = dense ? 3 : 2;
      const hw = Math.max(1, Math.round(W / f)), hh = Math.max(1, Math.round(H / f));
      aoA.setSize(hw, hh); aoB.setSize(hw, hh); this.aoSize.set(hw, hh);
      const qw = Math.max(1, Math.round(W / 4)), qh = Math.max(1, Math.round(H / 4));
      shA.setSize(qw, qh); shB.setSize(qw, qh);
    },
    renderAO(renderer, depth, camera) {
      nearFar.value.set(camera.near, camera.far);
      const e = camera.projectionMatrix.elements;
      ao.uniforms.tDepth.value = depth;
      ao.uniforms.uTexel.value.set(1 / W, 1 / H);
      ao.uniforms.uProj.value.set(1 / e[0], 1 / e[5]);
      draw(renderer, ao, aoA);
      aoBlur.uniforms.tMap.value = aoA.texture;
      aoBlur.uniforms.uStep.value.set(1 / aoA.width, 0);
      draw(renderer, aoBlur, aoB);
      aoBlur.uniforms.tMap.value = aoB.texture;
      aoBlur.uniforms.uStep.value.set(0, 1 / aoA.height);
      draw(renderer, aoBlur, aoA);
      this.aoTexture = aoA.texture;
    },
    renderShafts(renderer, depth) {
      shaft.uniforms.tDepth.value = depth;
      shaft.uniforms.uAspect.value = W / H;
      draw(renderer, shaft, shA);
      shaftBlur.uniforms.tMap.value = shA.texture;
      draw(renderer, shaftBlur, shB);
    },
    dispose() {
      for (const rt of [aoA, aoB, shA, shB]) rt.dispose();
      for (const m of [ao, aoBlur, shaft, shaftBlur]) m.dispose();
      quad.dispose();
    },
  };
}
