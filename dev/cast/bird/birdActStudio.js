// DEV ONLY: the pigeon's scene in the studio, with a slip of paper for the letter (lands at 1.1 s).
import * as THREE from 'three';
import { preloadCast } from '../../../src/story/cast/assets.js';
import { createModelBird } from '../../../src/story/cast/bird.js';
import { createPigeonAct } from '../../../src/story/cast/pigeonAct.js';

export async function studio({ scene, soft }) {
  const bird = createModelBird(await preloadCast('pigeon'), { soft });
  scene.add(bird.root);
  const paper = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.004, 0.3), new THREE.MeshStandardMaterial({ color: 0xf4efe4 }));
  paper.castShadow = true; scene.add(paper);
  const rest = new THREE.Vector3(0.08, 0.012, 0.02), quat = new THREE.Quaternion();
  const act = createPigeonAct(bird, { to: new THREE.Vector3(-0.2, 0, 0), land: 1.1, letter: { rest, quat, grip: new THREE.Vector3(0, 0.014, 0.03) }, flyEnd: new THREE.Vector3(3.5, 7.5, -5), eye: new THREE.Vector3(0.2, 0.4, 1.5) });
  return { focus: [-0.12, 0.13, 0], dist: 1.1, act, update(t, dt) { act.step(t, dt); paper.position.copy(act.letterAt); paper.quaternion.copy(act.letterQ); } };
}
