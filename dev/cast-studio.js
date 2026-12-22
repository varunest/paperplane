// DEV ONLY: a plain daylight studio for one figure of the cast, away from the city, so
// it loads in a second or two. dev/cast.mjs drives it for stills; in a browser:
//   /dev/cast.html?mod=/src/story/cast/dog.js   (the module's `studio(ctx)` export)
// studio({scene, THREE, soft}) builds the figure and returns {update(t, dt), focus:[x,y,z], dist}.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { makeSoftMaterial } from '../src/story/characterMaterial.js';

const q = new URLSearchParams(location.search);
const canvas = document.getElementById('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.shadowMap.enabled = true;
renderer.setSize(innerWidth, innerHeight);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0xa9b4bd);
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.55;
const sun = new THREE.DirectionalLight(0xffd9ae, 3.2);
sun.position.set(2.5, 3, 2);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -1.5, right: 1.5, top: 2.2, bottom: -1.5, far: 9 });
scene.add(sun);
const floor = new THREE.Mesh(new THREE.CircleGeometry(4, 48).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x8d8a84, roughness: 0.95 }));
floor.receiveShadow = true;
scene.add(floor);
const camera = new THREE.PerspectiveCamera(32, innerWidth / innerHeight, 0.02, 50);
const mod = await import(/* @vite-ignore */ q.get('mod'));
const fig = await mod.studio({ scene, THREE, soft: makeSoftMaterial() });
const focus = new THREE.Vector3(...(fig.focus ?? [0, 0.2, 0]));
let time = 0;
function to(t) { while (time < t - 1e-6) { const dt = Math.min(1 / 60, t - time); time += dt; fig.update?.(time, dt); } }
/** One still: t seconds in, yaw/pitch in degrees about the focus, at `dist` m. */
window.__still = ({ t = 0, yaw = 30, pitch = 12, dist = fig.dist ?? 1.5, look, w = 480, h = 480, fov = 32 }) => {
  to(t);
  renderer.setSize(w, h, false);
  const f = look ? new THREE.Vector3(...look) : focus, a = yaw * Math.PI / 180, p = pitch * Math.PI / 180;
  camera.fov = fov; camera.aspect = w / h; camera.updateProjectionMatrix();
  camera.position.set(f.x + Math.sin(a) * Math.cos(p) * dist, f.y + Math.sin(p) * dist, f.z + Math.cos(a) * Math.cos(p) * dist);
  camera.lookAt(f);
  renderer.render(scene, camera);
  return canvas.toDataURL('image/jpeg', 0.92);
};
window.__info = () => renderer.info.render;
window.__ready = true;
if (!q.has('still')) {
  const orbit = new OrbitControls(camera, canvas);
  camera.position.copy(focus).add(new THREE.Vector3(0.5, 0.3, 0.9).multiplyScalar(fig.dist ?? 1.5));
  orbit.target.copy(focus); orbit.update();
  const clock = new THREE.Timer();
  renderer.setAnimationLoop((ms) => { clock.update(ms); to(time + Math.min(0.05, clock.getDelta())); renderer.render(scene, camera); });
}
