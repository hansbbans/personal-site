// Chassis pieces move together, but each finish has its own colour, texture,
// gloss and lights. Put those properties on the vertices and keep Three's
// normal and colour transforms. Glass, eyes and livery keep their original
// textures, so repainting the eyes never means uploading a whole car atlas.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const MAPS = 5;

// Sample the painted environment once. The base colour and clear coat
// share the reflected ray and the moving glint from the directional sun.
const paintLight = `
  vec3 V = normalize(vViewPosition);
  vec3 L = directionalLights[0].direction;
  vec3 R = reflect(-V, normal);
  vec3 n = transformNormalByInverseViewMatrix(normal, viewMatrix);
  float lit = max(dot(L, normal), 0.0);
  float facingSun = max(0.0, dot(R, L));
  vec3 sky = getIBLRadiance(V, normal, roughnessFactor);
  vec3 sun = directionalLights[0].color * RECIPROCAL_PI;
  vec3 ambient = vec3(0.515, 0.422, 0.380) + vec3(0.020, 0.103, 0.208) * n.y;
  vec3 base = diffuseColor.rgb * (1.0 - metalnessFactor) * (ambient + sun * lit);
  vec3 specular = mix(vec3(0.04), diffuseColor.rgb, metalnessFactor);
  float edge = 1.0 - clamp(dot(V, normal), 0.0, 1.0);
  float gloss = 1.0 - roughnessFactor;
  float fresnel = edge * edge * edge * edge * edge * gloss;
  float coat = 1.0 - smoothstep(0.25, 0.5, roughnessFactor);
  float width = max(0.055, roughnessFactor * roughnessFactor);
  float h = 1.0 - facingSun + width * width * 1.9;
  float glint = lit * width * width / (h * h);
  vec3 finish = mix(specular, vec3(1.0), fresnel);
  finish += coat * (0.035 + 0.45 * fresnel);
  vec3 shine = finish * (sky + sun * glint);
  vec3 outgoingLight = base + shine + totalEmissiveRadiance;
  #include <opaque_fragment>
`;

function finishMaterial(maps, brake, beacon, decals) {
  if (!maps.length) throw new Error('Missing paint texture');
  if (maps.length > MAPS) throw new Error('Too many textures in a car finish');
  while (maps.length < MAPS) maps.push(maps[0]);
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true, transparent: decals, depthWrite: !decals,
    polygonOffset: decals, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
  });
  material.addEventListener('dispose', () => {
    for (const map of new Set(maps)) map.dispose();
  });
  material.customProgramCacheKey = () => 'car-panels';
  material.onBeforeCompile = sh => {
    sh.uniforms.uPaint = { value: maps };
    sh.uniforms.uBrake = brake;
    sh.uniforms.uBeacon = beacon;
    const varyings = 'varying vec2 vPaintUV; varying vec4 vFinish; varying vec3 vGlow;\n';
    sh.vertexShader = varyings + `
      attribute vec4 aFinish;
      attribute vec3 aGlow;
      uniform float uBrake, uBeacon;
    ` + sh.vertexShader.replace('#include <uv_vertex>', `#include <uv_vertex>
      vPaintUV = uv;
      vFinish = aFinish;
      // Light channels 0 and 1 are steady and brake. The light bar
      // alternates between channels 2 and 3 in the same body draw.
      float intensity = aFinish.z < 1.5 ? mix(1.0, uBrake, aFinish.z)
        : 1.6 + (aFinish.z - 2.5) * 2.8 * uBeacon;
      vGlow = aGlow * intensity;
    `);
    // Sampler array indices in WebGL must be compile-time constants.
    const lookup = maps.map((_, i) =>
      `${i ? 'else ' : ''}if (vFinish.w < ${i + 1}.5) ink = texture2D(uPaint[${i}], vPaintUV);`).join('\n');
    sh.fragmentShader = varyings + `uniform sampler2D uPaint[${MAPS}];\n` + sh.fragmentShader
      .replace('#include <map_fragment>', `
        vec4 ink = vec4(1.0);
        if (vFinish.w > 0.5) { ${lookup} }
        diffuseColor *= ink;
        totalEmissiveRadiance = vGlow * ink.rgb;
      `)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vFinish.x;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vFinish.y;')
      .replace(/#include <lights_physical_fragment>[\s\S]*?#include <opaque_fragment>/, paintLight);
  };
  return material;
}

function panel(part, inverse, maps, tail) {
  const m = part.material;
  let g = part.geometry.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(inverse, part.matrixWorld));
  if (m.flatShading) {
    if (g.index) g = g.toNonIndexed();
    g.computeVertexNormals();
  }
  const n = g.attributes.position.count;
  if (!g.index) g.setIndex(Array.from({ length: n }, (_, i) => i));
  if (m.map && !maps.includes(m.map)) maps.push(m.map);
  const color = g.attributes.color?.array || new Float32Array(n * 3).fill(1);
  const finish = new Float32Array(n * 4), glow = new Float32Array(n * 3);
  const light = m.emissive.clone().multiplyScalar(m === tail ? 1 : m.emissiveIntensity);
  const channel = m.userData.beacon ? (m.userData.beacon < 0 ? 2 : 3) : (m === tail ? 1 : 0);
  const properties = [m.roughness, m.metalness, channel, maps.indexOf(m.map) + 1];
  for (let i = 0; i < n; i++) {
    color[3 * i] *= m.color.r;
    color[3 * i + 1] *= m.color.g;
    color[3 * i + 2] *= m.color.b;
    finish.set(properties, 4 * i);
    light.toArray(glow, 3 * i);
  }
  g.setAttribute('color', new THREE.BufferAttribute(color, 3));
  g.setAttribute('aFinish', new THREE.BufferAttribute(finish, 4));
  g.setAttribute('aGlow', new THREE.BufferAttribute(glow, 3));
  return g;
}

// Build after the shadow proxy, before moving the car. Draw the cabin last
// in each index buffer so the driver's view can stop at the hood.
export function batchPanels(car) {
  const inverse = car.shell.matrixWorld.clone().invert();
  const body = [], cabin = [], stickers = [], roof = [];
  car.chassis.traverse(part => {
    if (!part.isMesh || !part.layers.isEnabled(0) || part === car.mudMesh) return;
    const above = car.cabinParts.includes(part);
    const parts = part.material.transparent ? (above ? roof : stickers) : (above ? cabin : body);
    parts.push(part);
  });
  const brake = { value: car.tailMat.emissiveIntensity };
  const beacon = { value: 0 };
  if (car.spec.body === 'police') car.beacon = beacon;
  const combine = (lower, upper, decals) => {
    const maps = [], parts = [...lower, ...upper];
    const pieces = parts.map(part => panel(part, inverse, maps, car.tailMat));
    const count = pieces.slice(0, lower.length).reduce((n, part) => n + part.index.count, 0);
    const mesh = new THREE.Mesh(mergeGeometries(pieces), finishMaterial(maps, brake, beacon, decals));
    for (const part of parts) part.removeFromParent();
    return { mesh, count };
  };
  const panels = [combine(body, cabin, false), combine(stickers, roof, true)];
  panels[0].mesh.geometry.computeBoundingBox();
  car.height = panels[0].mesh.geometry.boundingBox.max.y * car.shell.scale.y;
  car.shell.clear(); // also remove the empty spare wheel pivot
  car.shell.add(panels[0].mesh, panels[1].mesh, car.mudMesh);
  panels[0].mesh.onBeforeRender = () => { brake.value = car.tailMat.emissiveIntensity; };
  car.cabinParts.length = 0;
  return cockpit => {
    for (const { mesh, count } of panels) mesh.geometry.setDrawRange(0, cockpit ? count : Infinity);
  };
}
