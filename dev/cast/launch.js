// DEV ONLY: the throw, acted in the studio (his window's sill drawn as a bar), seen from anywhere.
import { preloadCast } from '../../src/story/cast/assets.js';
import { createThrower, tintSoftMaterial } from '../../src/story/characters.js';
import { createLaunch } from '../../src/story/launch.js';
export async function studio({ scene, THREE }) {
  await preloadCast('thrower');
  let seed = 7; Math.random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const paper = new THREE.BufferGeometry(), z = 0.5, v = [[0, 0, -z], [0.42, 0.06, z], [0.04, 0.05, z], [0, -0.16, z], [-0.04, 0.05, z], [-0.42, 0.06, z]];
  paper.setAttribute('position', new THREE.Float32BufferAttribute([0, 1, 2, 0, 2, 3, 0, 3, 4, 0, 4, 5].flatMap((i) => v[i]), 3)); paper.computeVertexNormals();
  const plane = new THREE.Mesh(paper, new THREE.MeshStandardMaterial({ color: 0xffffff, side: THREE.DoubleSide }));
  scene.add(plane);
  const sill = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.05, 0.3), new THREE.MeshStandardMaterial({ color: 0xcfc6b8 }));
  sill.position.set(0, 0.675, 0.7); scene.add(sill);
  const planeCtl = { plane, length: 1, take() {}, show() {}, set(p, q, len, wing) { plane.position.copy(p); plane.quaternion.copy(q); plane.scale.set(len * wing, len, len); } };
  const launch = createLaunch({
    scene, planeCtl, camera: null, director: { set() {} }, cast: { thrower: createThrower },
    world: { apartmentAnchor: () => ({ windowPos: new THREE.Vector3(0.2, 1.4, 0.5), facing: new THREE.Vector3(0, 0, 1), floorY: 0, sillY: 0.7 }) },
  });
  launch.ensureThrower();
  launch.thrower.material.userData.room?.set(0, 0, 1, 0);
  launch.play();
  return { focus: [0, 1.1, 0.1], dist: 2.6, update(t, dt) { launch.update(dt, { planeFree: true, cameraNear: true }); } };
}
