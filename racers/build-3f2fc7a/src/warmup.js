import * as THREE from 'three';
import { bridgeMaterial, bridgeUniforms } from './night.js';
import { Snowfall } from './effects.js';
import { flagMaterial } from './speedway.js';
import { lightScenery } from './lighting.js';

// Some finishes exist on just one track. Give each a permanent, tiny sample
// so the first lap doesn't have to link them, whatever the starting track.
// These samples never keep a level's textures, geometry or light field alive.
export function themeSamples() {
  const group = new THREE.Group();
  const white = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  white.needsUpdate = true;
  const plane = new THREE.PlaneGeometry();
  plane.setAttribute('color', new THREE.BufferAttribute(new Float32Array(12).fill(1), 3));
  const sample = (opts, instances = false, tint = false) => {
    const material = opts.isMaterial ? opts : new THREE.MeshStandardMaterial(opts);
    const mesh = instances ? new THREE.InstancedMesh(plane, material, 1) : new THREE.Mesh(plane, material);
    if (tint) mesh.setColorAt(0, new THREE.Color());
    group.add(mesh);
    return mesh;
  };
  sample({ roughness: 1 }, true).castShadow = true; // posts and the hairpin boards' depth pass
  sample({ flatShading: true }, true); // cactus flowers
  sample({ flatShading: true, vertexColors: true, roughness: 0.75 }, true, true); // pines
  sample({ flatShading: true, vertexColors: true, side: THREE.DoubleSide, roughness: 0.85 }); // oval seats
  sample({ flatShading: true, roughness: 0.92 }); // fallen branches
  lightScenery(group, white);
  sample({ alphaMap: white, alphaTest: 0.35, side: THREE.DoubleSide, metalness: 0.6 }); // fence
  sample(flagMaterial(), true, true);
  sample({ map: white, emissiveMap: white, roughness: 0.5 }, true); // hairpins
  sample({ map: white, emissiveMap: white, roughness: 0.5 }, true, true); // night reflectors
  const bridge = bridgeUniforms();
  plane.setAttribute('lamp', new THREE.BufferAttribute(new Float32Array(12), 3));
  sample(bridgeMaterial(false, bridge));
  sample(bridgeMaterial(true, bridge));
  group.add(new Snowfall(1).mesh);
  return group;
}

// The renderer prepares each mesh independently even if thousands of them
// share a material. Compile one example per material and instancing mode.
// This acquires the incoming programs before the previous track is disposed.
export function bindTrack(renderer, group, camera, scene) {
  if (!renderer.compile) return;
  const samples = new THREE.Group();
  const seen = new Set();
  group.traverse(o => {
    if (!o.material) return;
    const mode = o.isInstancedMesh ? (o.instanceColor ? 2 : 1) : 0;
    for (const material of Array.isArray(o.material) ? o.material : [o.material]) {
      const key = 3 * material.id + mode;
      if (seen.has(key)) continue;
      seen.add(key);
      if (mode) {
        const mesh = new THREE.InstancedMesh(o.geometry, material, 0);
        mesh.instanceColor = o.instanceColor;
        samples.add(mesh);
      } else {
        samples.add(o.isPoints ? new THREE.Points(o.geometry, material) : new THREE.Mesh(o.geometry, material));
      }
    }
  });
  renderer.compile(samples, camera, scene);
}

// Three r187 also compiles hidden meshes. Shadow variants, texture uploads
// and the driver's pipelines need a real draw. Use the same framebuffer as
// the race but only cover one pixel and submit one copy of each instance.
export function warmScene(renderer, scene, camera, ...extras) {
  if (!renderer.compile) return;
  const viewport = renderer.getViewport?.(new THREE.Vector4());
  const restore = [];
  for (const extra of extras) scene.add(extra);
  try {
    renderer.compile(scene, camera);
    if (!viewport) return;
    scene.traverse(o => {
      if (!o.material) return;
      restore.push([o, o.visible, o.frustumCulled, o.count, o.boundingSphere]);
      o.visible = true;
      o.frustumCulled = false;
      if (o.isInstancedMesh && o.instanceMatrix.count) o.count = 1;
    });
    renderer.setViewport(0, 0, 1, 1);
    renderer.render(scene, camera);
  } finally {
    for (const [o, visible, cull, count, bounds] of restore) {
      o.visible = visible;
      o.frustumCulled = cull;
      if (o.isInstancedMesh) {
        o.count = count;
        // Sorting may have computed bounds for just the first instance.
        o.boundingSphere = bounds;
      }
    }
    if (viewport) renderer.setViewport(viewport);
    for (const extra of extras) scene.remove(extra);
  }
}
