// Atmosphere (Task 5): sky dome with its clouds, sun + hemisphere light with soft
// shadows near the player, palette-driven height fog with sun in-scatter, and
// the post chain (occlusion, bloom, light shafts, tone mapping, vignette, grain), and
// her warm glow on the horizon (sky + fog term, see herGlow.js).
// Interface (Task 2 contract, atmosphere/index.js):
//   createAtmosphere(renderer, scene, camera) => { update(palette, focusPos, dt), render(dt), resize(w, h) }
// main.js owns renderer.setSize / pixel ratio / camera.aspect; resize(w, h) is for composer/targets.
import * as THREE from 'three';
import { installFog, fogUniforms, atmoEco } from './fog.js';
import { createSky, sunDirection, lightDirection } from './sky.js';
import { createClouds } from './clouds.js';
import { createLights } from './lights.js';
import { createPost } from './post.js';
import { createQuality } from './quality.js';
import { createEnvironment } from './environment.js';
import { createHerGlow } from './herGlow.js';

const smooth = THREE.MathUtils.smoothstep;

export function createAtmosphere(renderer, scene, camera) {
  installFog(); // patch fog chunks before any material compiles

  renderer.toneMapping = THREE.AgXToneMapping;
  scene.background = new THREE.Color();
  scene.fog = new THREE.FogExp2(0xffffff, 0.003);

  const clouds = createClouds();
  clouds.init(renderer);
  const sky = createSky(clouds.uniforms);
  const environment = createEnvironment(renderer, scene, sky.uniforms);
  scene.add(sky.mesh);
  const lights = createLights(renderer, scene);
  const post = createPost(renderer, scene, camera);
  const quality = createQuality();
  const herGlow = createHerGlow();
  const herCol = new THREE.Color();

  const sunDir = new THREE.Vector3();
  const lightDir = new THREE.Vector3();
  const scatter = new THREE.Color();
  const camPos = new THREE.Vector3();
  const camFwd = new THREE.Vector3();
  const proj = new THREE.Vector3();
  let height = 720; // css px, for the angular size of a pixel

  function applyQuality(level, renderScale = 1) {
    post.setQuality(level, renderScale);
    sky.setCloudSteps(level + 2);
    lights.setShadowSize(level >= 2 ? 2048 : 1024);
    atmoEco.value.x = 2 - level; // every shader's own savings (fog.js)
  }

  return {
    update(palette, focusPos, dt = 0) {
      const p = palette.progress ?? 0;
      sunDirection(palette, sunDir);
      lightDirection(palette, lightDir);
      camera.getWorldPosition(camPos);

      // Warm in-scatter toward the sun: strong at golden hour, a faint
      // afterglow at blue hour. Shared by fog and sky.
      const sunK = Math.min(1, palette.sunIntensity / 3);
      scatter.copy(palette.sunColor).multiplyScalar(palette.scatter);

      // Fog.
      scene.fog.color.copy(palette.fogColor);
      scene.fog.density = palette.fogDensity;
      scene.background.copy(palette.fogColor);
      fogUniforms.fogSunDir.value.copy(sunDir);
      fogUniforms.fogSunColor.value.set(scatter.r, scatter.g, scatter.b);
      fogUniforms.fogAway.value.set(palette.fogAway.r, palette.fogAway.g, palette.fogAway.b);
      // street light and lit windows bouncing between the walls
      const city = 0.075 * palette.streetLights;
      fogUniforms.fogCity.value.set(city, city * 0.6, city * 0.33);
      // height fog: lighter at golden hour so the first few hundred metres keep their depth
      fogUniforms.fogHeight.value.set(0.5 + 0.15 * smooth(p, 0.1, 0.5), 34, 0);

      // Her glow: sky dome + fog share one direction and color.
      herGlow.update(palette, camPos, dt, sky.uniforms.herDir.value, herCol);
      sky.uniforms.herCol.value.copy(herCol);
      fogUniforms.fogHerDir.value.copy(sky.uniforms.herDir.value);
      fogUniforms.fogHerColor.value.set(herCol.r, herCol.g, herCol.b);

      const pixel = (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov ?? 55) / 2)) / Math.max(1, height * renderer.getPixelRatio());
      clouds.update(palette, camPos, dt, pixel);
      sky.update(palette, sunDir, scatter, camPos, dt);
      environment.update(palette);
      lights.update(palette, lightDir, focusPos ?? camPos, camera, dt);

      // Post.
      renderer.toneMappingExposure = palette.exposure;
      const bloom = post.bloom;
      bloom.strength = palette.bloomStrength;
      bloom.radius = 0.62;
      bloom.threshold = palette.bloomThreshold;

      // Light scatter (god rays) toward the sun's screen position.
      camera.getWorldDirection(camFwd);
      const facing = camFwd.dot(sunDir);
      let shafts = 0;
      if (facing > 0.05) {
        proj.copy(camPos).addScaledVector(sunDir, 1000).project(camera);
        const u = proj.x * 0.5 + 0.5, v = proj.y * 0.5 + 0.5;
        post.final.light.sunUv.set(u, v);
        const off = Math.max(0, Math.abs(u - 0.5) - 0.5, Math.abs(v - 0.5) - 0.5);
        const onScreen = 1 - smooth(off, 0, 0.45);
        const aboveHorizon = smooth(palette.sunElevation, -0.03, 0.06);
        shafts = 0.5 * sunK * onScreen * aboveHorizon * smooth(facing, 0.05, 0.6);
      }
      post.final.uniforms.uScatter.value = shafts;
      post.final.uniforms.uFogDensity.value = palette.fogDensity;
      post.final.uniforms.uScatterTint.value.copy(palette.sunColor).lerp(palette.skyHorizon, 0.3);
      post.final.uniforms.uVignette.value = 0.2 + 0.08 * p;
    },
    render(dt) {
      if (quality.sample(dt)) applyQuality(quality.level, quality.renderScale);
      const frame = post.composer.readBuffer;
      sky.renderClouds(renderer, scene, camera, frame.width, frame.height);
      post.render(dt);
    },
    resize(w, h) {
      height = h;
      post.resize(w, h);
    },
    /** Extra (main.js): the quality monitor ignores frames for the next `seconds`. */
    holdQuality(seconds) {
      quality.hold(seconds);
    },
    /**
     * Extra (main.js): where she is (Vector3), or null to ease her horizon
     * glow out (after delivery, while keep flying).
     */
    setHerTarget(pos) {
      herGlow.setTarget(pos);
    },
    /** Debug handle (not part of the contract). */
    debug: { environment, post, lights, sky, clouds, quality, applyQuality, herGlow },
  };
}
