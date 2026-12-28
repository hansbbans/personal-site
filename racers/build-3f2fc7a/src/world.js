import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { nightSkyMaterial, nightClock, buildBridge, BRIDGE_START, BRIDGE_END } from './night.js';
import { ROAD_HALF, sandTexture, checkerTexture } from './track.js';
import { mulberry32, makeNoise2D, fbm, smoothstep, lerp, makeCanvas, TAU } from './util.js';
import { buildCrowd } from './crowd.js';
import { buildSpeedway, SPEEDWAY_BAND } from './speedway.js';
import { LANE_COUNT, PIT_S } from './course.js';
import { BOX_GAP, LANE_FROM } from './pitlane.js';

const Y = new THREE.Vector3(0, 1, 0);
const FONT = '"Arial Rounded MT Bold", "Avenir Next", "Helvetica Neue", Arial, sans-serif';

// Sky, sun and reflections: built once, shared by every track.
export function buildSky(scene, renderer) {
  const sky = {};
  const el = THREE.MathUtils.degToRad(24);
  const az = THREE.MathUtils.degToRad(64);
  const sunDir = new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
  sky.sunDir = sunDir;

  const dome = new Sky();
  dome.scale.setScalar(9000);
  const u = dome.material.uniforms;
  u.turbidity.value = 4.2;
  u.rayleigh.value = 1.9;
  u.mieCoefficient.value = 0.004;
  u.mieDirectionalG.value = 0.84;
  u.sunPosition.value.copy(sunDir);
  // The sun and exposure are fixed. Evaluate the atmosphere, tone map and
  // display transfer once into the cube, including after context restoration.
  // Keep it separate from the linear environment used for reflections.
  dome.material.toneMapped = false;
  dome.material.uniforms.toneMappingExposure = { value: renderer.toneMappingExposure };
  dome.material.fragmentShader = '#include <tonemapping_pars_fragment>\n' + dome.material.fragmentShader
    .replace('#include <tonemapping_fragment>', 'gl_FragColor.rgb = NeutralToneMapping(gl_FragColor.rgb);')
    .replace('#include <colorspace_fragment>', 'gl_FragColor = sRGBTransferOETF(gl_FragColor);');
  const atmosphere = new THREE.Scene();
  atmosphere.add(dome);
  const skyMap = new THREE.WebGLCubeRenderTarget(512, { depthBuffer: false });
  const skyCamera = new THREE.CubeCamera(1, 10000, skyMap);
  // Draw at the far plane after the opaque objects. Depth testing skips
  // every sky fragment covered by terrain, grandstands or cars.
  const background = new THREE.Mesh(dome.geometry, new THREE.ShaderMaterial({
    uniforms: { uSky: { value: skyMap.texture } }, depthWrite: false, side: THREE.BackSide,
    vertexShader: `
      varying vec3 dir;
      void main() {
        dir = position;
        vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
        gl_Position = p.xyww;
      }`,
    fragmentShader: `
      uniform samplerCube uSky;
      varying vec3 dir;
      void main() {
        gl_FragColor = textureCube(uSky, dir);
      }`,
  }));
  background.renderOrder = 100;
  background.frustumCulled = false;
  const night = new THREE.Mesh(dome.geometry, nightSkyMaterial(background.material.vertexShader));
  night.frustumCulled = false;
  night.renderOrder = background.renderOrder;
  night.visible = false;
  sky.updateNight = nightClock(night.material.uniforms);
  scene.add(background, night);
  // Reflections come from a simple painted sky rather than the physical one:
  // the real sun is thousands of times brighter than the sky and would turn
  // every glossy car into a white blob.
  sky.refreshReflections = () => {
    if (renderer.isWebGLRenderer) skyCamera.update(renderer, atmosphere);
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envScene = new THREE.Scene();
    const geo = new THREE.SphereGeometry(50, 48, 24);
    const p = geo.attributes.position;
    const col = new Float32Array(p.count * 3);
    const zenith = new THREE.Color(0.22, 0.42, 0.95), horizon = new THREE.Color(1.5, 1.05, 0.72), ground = new THREE.Color(0.5, 0.33, 0.2);
    const c = new THREE.Color(), d = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) {
      d.fromBufferAttribute(p, i).normalize();
      if (d.y >= 0) c.copy(horizon).lerp(zenith, Math.pow(d.y, 0.55));
      else c.copy(horizon).lerp(ground, smoothstep(0, 0.12, -d.y));
      // warm glow around the sun
      const glow = Math.pow(Math.max(0, d.dot(sunDir)), 6);
      c.r += glow * 1.6; c.g += glow * 1.1; c.b += glow * 0.6;
      col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    envScene.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })));
    const sunBall = new THREE.Mesh(new THREE.SphereGeometry(3.2, 16, 12), new THREE.MeshBasicMaterial({ color: new THREE.Color(26, 20, 13) }));
    sunBall.position.copy(sunDir).multiplyScalar(45);
    envScene.add(sunBall);
    scene.environment = pmrem.fromScene(envScene, 0, 0.1, 100).texture;
    pmrem.dispose();
    envScene.children.forEach(o => { o.geometry.dispose(); o.material.dispose(); });
  };
  sky.refreshReflections();

  scene.fog = new THREE.Fog(0xf0c8a0, 260, 2600);

  const sun = new THREE.DirectionalLight(0xffdcae, 3.4);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  const sc = sun.shadow.camera;
  sc.left = -42; sc.right = 42; sc.top = 42; sc.bottom = -42; sc.near = 20; sc.far = 420;
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 0.06;
  sun.shadow.radius = 1.5;
  scene.add(sun, sun.target);
  const hemi = new THREE.HemisphereLight(0xcfe2ff, 0xc28a5c, 0.75);
  scene.add(hemi);
  sky.sun = sun;
  sky.releaseBuffers = () => {
    skyMap.dispose();
    dome.material.dispose();
    scene.environment.renderTarget?.dispose();
    sun.shadow.dispose();
  };
  sky.setTheme = (theme) => {
    sky.updateNight(0, null);
    night.visible = !!theme.night;
    background.visible = !night.visible;
    scene.environmentIntensity = night.visible ? 0.21 : 0.55;
    sun.color.set(theme.night ? 0x99bbff : 0xffdcae);
    sun.intensity = theme.night ? 2.15 : 3.4;
    hemi.color.set(theme.night ? 0x829cff : 0xcfe2ff);
    scene.fog.far = theme.night ? 1650 : 2600;
    scene.fog.color.set(theme.fog);
    hemi.groundColor.set(theme.hemiGround);
  };
  // Snap the moving shadow box in the light's plane, so the sampling
  // grid stays still on the road while the camera follows the cars.
  const side = new THREE.Vector3().crossVectors(Y, sunDir).normalize();
  const up = new THREE.Vector3().crossVectors(sunDir, side);
  const texel = (sc.right - sc.left) / sun.shadow.mapSize.x;
  const snap = d => Math.round(d / texel) * texel - d;
  sky.update = focus => {
    sun.target.position.copy(focus)
      .addScaledVector(side, snap(side.dot(focus))).addScaledVector(up, snap(up.dot(focus)));
    sun.position.copy(sun.target.position).addScaledVector(sunDir, 190);
  };
  return sky;
}

const STAND_S = [-34, -6, 34, 62]; // where along the lap the grandstands by the start stand (both sides)

// Terrain coordinates are relative to each course centre. All five courses
// use the same seeded land, then vary the height, tint and cut for the road.
// Reuse only three floats per grid point, never a track or its GPU resources.
const SIZE = 4200, SEG = 250, step = SIZE / SEG;
const terrainNoise = makeNoise2D(77);
const hills = (x, z) => fbm(terrainNoise, x * 0.0035, z * 0.0035, 4) * 16;
const detail = (x, z) => fbm(terrainNoise, x * 0.021 + 40, z * 0.021, 2) * 1.3 +
  smoothstep(820, 1750, Math.hypot(x, z)) * 120 - 3;
let relief;
function landGrid() {
  if (relief) return relief;
  const grid = new Float32Array(3 * (SEG + 1) ** 2);
  for (let row = 0, i = 0; row <= SEG; row++) {
    const z = row * step - SIZE / 2;
    for (let column = 0; column <= SEG; column++) {
      const x = column * step - SIZE / 2;
      grid[i++] = hills(x, z);
      grid[i++] = detail(x, z);
      grid[i++] = fbm(terrainNoise, x * 0.006 + 9, z * 0.006 - 4, 3) * 0.5 + 0.5;
    }
  }
  relief = grid;
  return grid;
}

// Everything that belongs to one track: terrain, rocks, plants, grandstands,
// gantry, billboards, balloons, clouds. All of it goes into `scene` (a group
// for this track), so switching tracks is remove-and-dispose.
// keepOut: [{x, z, r}] spots that scattered scenery must stay clear of.
// lane: [from, to] along the lap where the pit lane runs down the right-hand
// side (no posts, tyres or plants there), or null.
export function buildWorld(scene, track, theme, { keepOut = [], lane = null, pitS = null } = {}) {
  const inLane = (s, side) => !!lane && side < 0 && s > lane[0] - 2 && s < lane[1] + 2;
  // Where nothing may grow: [{x, z, r}], filled in below (pit lane, grandstands).
  // A plant that lands there is still made (so every other one falls exactly
  // where it always has) but is put out of sight under the ground.
  const cleared = [];
  const rnd = mulberry32(20261110);
  const noise = makeNoise2D(77);
  const F = track.constructor.frame();
  const world = {};
  const fixtures = new Map();
  // Keep the authored transforms for placement and clearance checks. Once the
  // layout is complete, combine fixed copies sharing geometry and finish.
  function fixture(mesh) {
    if (!fixtures.has(mesh.geometry)) fixtures.set(mesh.geometry, []);
    fixtures.get(mesh.geometry).push(mesh);
  }
  world.batchFixtures = () => {
    scene.updateMatrixWorld(true);
    for (const [geometry, parts] of fixtures) {
      const copies = new THREE.InstancedMesh(geometry, parts[0].material, parts.length);
      parts.forEach((part, i) => {
        copies.setMatrixAt(i, part.matrixWorld);
        part.removeFromParent();
      });
      copies.matrixAutoUpdate = false;
      scene.add(copies);
    }
    fixtures.clear();
  };
  let bx0 = Infinity, bx1 = -Infinity, bz0 = Infinity, bz1 = -Infinity;
  for (const p of track.pts) {
    bx0 = Math.min(bx0, p.x); bx1 = Math.max(bx1, p.x);
    bz0 = Math.min(bz0, p.z); bz1 = Math.max(bz1, p.z);
  }
  const centre = { x: (bx0 + bx1) / 2, z: (bz0 + bz1) / 2 };
  // +1 if the outside of the loop is left of the road at s, else -1
  const outside = (s, f = track.sample(s, F)) =>
    f.side.x * (f.pos.x - centre.x) + f.side.z * (f.pos.z - centre.z) > 0 ? 1 : -1;
  const speedway = !!theme.speedway;
  if (theme.night) world.updateBridge = buildBridge(scene, track);
  const inRavine = q => theme.night && q.d < 84 && q.i * track.ds > BRIDGE_START - 24
    && q.i * track.ds < BRIDGE_END + 24;

  // ------------------------------------------------------------ ground maths
  const n = track.n;
  const coarseStep = 4;
  const near = { d: 0, y: 0, i: 0 };
  // Cache the possible winners for each patch of ground. Moving from its
  // centre to a corner can shorten one distance and lengthen another by at
  // most half the diagonal each. This preserves the original search and ties.
  const cell = 48, cells = new Map(), distances = new Float64Array(n);
  function candidates(ix, iz) {
    const x = (ix + 0.5) * cell, z = (iz + 0.5) * cell;
    let best = Infinity;
    for (let i = 0; i < n; i += coarseStep) {
      const dx = track.pts[i].x - x, dz = track.pts[i].z - z;
      distances[i] = dx * dx + dz * dz;
      best = Math.min(best, distances[i]);
    }
    const limit = (Math.sqrt(best) + Math.SQRT2 * cell) ** 2, list = [];
    for (let i = 0; i < n; i += coarseStep) if (distances[i] <= limit) list.push(i);
    return list;
  }
  function nearest(x, z) {
    const ix = Math.floor(x / cell), iz = Math.floor(z / cell), key = ix + ',' + iz;
    let list = cells.get(key);
    if (!list) cells.set(key, list = candidates(ix, iz));
    let best = Infinity, bi = 0;
    for (const i of list) {
      const p = track.pts[i];
      const dx = p.x - x, dz = p.z - z;
      const d = dx * dx + dz * dz;
      if (d < best) { best = d; bi = i; }
    }
    let fb = best, fi = bi;
    for (let k = -coarseStep; k <= coarseStep; k++) {
      const i = (bi + k + n) % n;
      const p = track.pts[i];
      const dx = p.x - x, dz = p.z - z;
      const d = dx * dx + dz * dz;
      if (d < fb) { fb = d; fi = i; }
    }
    near.d = Math.sqrt(fb);
    near.y = track.pts[fi].y;
    near.i = fi;
    return near;
  }
  const amplitude = theme.hills ?? 1;
  const natural = (x, z) => {
    const u = x - centre.x, v = z - centre.z;
    return hills(u, v) * amplitude + detail(u, v);
  };
  const BANK_END = ROAD_HALF + 9;
  const FAR = 130; // from here on out the ground is the natural land alone
  // Cut a ravine under the deck, tapering into both abutments.
  function groundY(q, height) {
    const s = q.i * track.ds;
    const depth = theme.night ? 36 * smoothstep(BRIDGE_START - 15, BRIDGE_START + 50, s)
      * (1 - smoothstep(BRIDGE_END - 50, BRIDGE_END + 15, s)) * (1 - smoothstep(28, 74, q.d)) : 0;
    return lerp(q.y - 1.5, height, smoothstep(BANK_END, FAR, q.d)) - depth;
  }
  const terrainY = (x, z, height = natural(x, z)) => {
    // Most of the land is far outside the box round the track: no need to look
    // for the nearest piece of road (the slow part) to know it is over FAR away.
    if (x < bx0 - FAR || x > bx1 + FAR || z < bz0 - FAR || z > bz1 + FAR) return height;
    return groundY(nearest(x, z), height);
  };
  // Height of whatever you would stand on at (x, z): shoulder, bank or terrain.
  const surfaceY = (x, z, q = nearest(x, z)) => {
    const d = q.d, y = q.y;
    if (d <= ROAD_HALF + 5.5) return y - 0.04;
    const bank = y - 0.04 - (1.76 * (d - ROAD_HALF - 5.5)) / 7;
    const ter = groundY(q, natural(x, z));
    return d <= ROAD_HALF + 12.5 ? Math.max(bank, ter) : ter;
  };
  world.surfaceY = surfaceY;

  // ------------------------------------------------------------ terrain
  {
    const grid = landGrid();
    const rowWidth = SEG + 1, count = rowWidth ** 2;
    const g = new THREE.BufferGeometry();
    const p = new THREE.BufferAttribute(new Float32Array(count * 3), 3);
    const uv = new THREE.BufferAttribute(new Float32Array(count * 2), 2);
    const col = new THREE.BufferAttribute(new Float32Array(count * 3), 3);
    const normals = new THREE.BufferAttribute(new Float32Array(count * 3), 3);
    const [cA, cB, cC] = theme.ground.map(h => new THREE.Color(h));
    const c = new THREE.Color();
    for (let row = 0, i = 0; row <= SEG; row++) {
      const z = centre.z + row * step - SIZE / 2;
      for (let column = 0; column <= SEG; column++, i++) {
        const x = centre.x + column * step - SIZE / 2;
        const y = terrainY(x, z, grid[3 * i] * amplitude + grid[3 * i + 1]);
        p.setXYZ(i, x, y, z);
        uv.setXY(i, column / SEG, 1 - row / SEG);
        const k = grid[3 * i + 2];
        c.copy(cA).lerp(cB, k).lerp(cC, smoothstep(18, 90, y));
        col.setXYZ(i, c.r, c.g, c.b);
      }
    }
    // Central differences on the regular height field give both neighbouring
    // tiles the same normal without walking all 125,000 triangles.
    const normal = new THREE.Vector3();
    for (let row = 0, i = 0; row <= SEG; row++) {
      for (let column = 0; column <= SEG; column++, i++) {
        const dx = p.getY(column ? i - 1 : i) - p.getY(column < SEG ? i + 1 : i);
        const dz = p.getY(row ? i - rowWidth : i) - p.getY(row < SEG ? i + rowWidth : i);
        normal.set(dx, 2 * step, dz).normalize().toArray(normals.array, i * 3);
      }
    }
    g.setAttribute('position', p);
    g.setAttribute('uv', uv);
    g.setAttribute('normal', normals);
    g.setAttribute('color', col);
    const tex = sandTexture();
    tex.repeat.set(530, 530);
    tex.anisotropy = 4;
    // Divide the ground into tiles. Share positions, normals and UVs so the
    // edges are seamless, but submit only the tiles in the camera frustum.
    const mat = new THREE.MeshStandardMaterial({ map: tex, vertexColors: true, roughness: 1 });
    const tile = 50; // SEG is 250 cells per side
    const point = new THREE.Vector3();
    for (let z = 0; z < SEG; z += tile) {
      for (let x = 0; x < SEG; x += tile) {
        const part = new THREE.BufferGeometry(), bounds = new THREE.Box3();
        for (const [name, attr] of Object.entries(g.attributes)) part.setAttribute(name, attr);
        const indices = new Uint16Array(tile * tile * 6);
        let j = 0;
        for (let row = 0; row <= tile; row++) {
          for (let col = 0; col <= tile; col++) {
            const i = (z + row) * rowWidth + x + col;
            bounds.expandByPoint(point.fromBufferAttribute(p, i));
            if (row === tile || col === tile) continue;
            indices[j++] = i; indices[j++] = i + rowWidth; indices[j++] = i + 1;
            indices[j++] = i + rowWidth; indices[j++] = i + rowWidth + 1; indices[j++] = i + 1;
          }
        }
        part.setIndex(new THREE.BufferAttribute(indices, 1));
        part.boundingSphere = bounds.getBoundingSphere(new THREE.Sphere());
        const m = new THREE.Mesh(part, mat);
        m.receiveShadow = bounds.max.x >= bx0 - 80 && bounds.min.x <= bx1 + 80 &&
          bounds.max.z >= bz0 - 80 && bounds.min.z <= bz1 + 80;
        scene.add(m);
      }
    }
  }

  // ------------------------------------------------------------ mesas
  const mesas = []; // { x, z, r, top }: for the balloons to keep clear of
  {
    const palette = theme.mesa.map((h) => new THREE.Color(h));
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, flatShading: true });
    const variants = [];
    for (let v = 0; v < 5; v++) {
      const g = new THREE.CylinderGeometry(0.7, 1, 1, 18, 8);
      const p = g.attributes.position;
      const col = new Float32Array(p.count * 3);
      const seed = v * 13.7;
      for (let i = 0; i < p.count; i++) {
        let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
        const r = Math.hypot(x, z);
        const ang = Math.atan2(z, x);
        if (r > 0.01) {
          const ledge = 1 + 0.07 * Math.sin(y * 19 + seed);
          const k = (1 + 0.24 * noise(Math.cos(ang) * 1.6 + seed, Math.sin(ang) * 1.6 + y * 1.2) + 0.07 * noise(ang * 5 + seed, y * 9)) * ledge;
          x *= k; z *= k;
          p.setX(i, x); p.setZ(i, z);
        }
        const band = Math.floor((y + 0.5) * 9 + noise(ang * 2 + seed, y * 3) * 0.9);
        const c = palette[((band % palette.length) + palette.length) % palette.length];
        col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
      }
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      g.translate(0, 0.5, 0);
      g.computeVertexNormals();
      variants.push(g);
    }
    let placed = 0, tries = 0;
    // a couple of big ones inside the loop, if there is room
    const spots = speedway ? [] : [[centre.x - 20, centre.z - 10, 34, 46], [centre.x + 35, centre.z + 70, 22, 30]].filter(([x, z, R]) => nearest(x, z).d > R + 45);
    while (placed < 34 && tries++ < 600) {
      const a = rnd() * TAU, r = 450 + rnd() * 1150;
      const R = 30 + rnd() * 75, H = 45 + rnd() * 110;
      const x = centre.x + Math.cos(a) * r, z = centre.z + Math.sin(a) * r;
      if (nearest(x, z).d < R + 80) continue;
      spots.push([x, z, R, H]);
      placed++;
    }
    for (const [x, z, R, H] of spots) {
      const m = new THREE.Mesh(variants[Math.floor(rnd() * variants.length)], mat);
      m.position.set(x, terrainY(x, z) - 3, z);
      m.scale.set(R, H, R * (0.8 + rnd() * 0.4));
      m.rotation.y = rnd() * TAU;
      scene.add(m);
      fixture(m);
      mesas.push({ x, z, r: Math.max(m.scale.x, m.scale.z) * 1.4, top: m.position.y + H }); // 1.4: where it bulges most
    }
  }

  // ------------------------------------------------------------ scatter helpers
  const dummy = new THREE.Object3D();
  // One mesh for all the scenery of a kind, always drawn. A positive patch
  // size deals out copies over squares of that width in metres, one mesh
  // a patch: a patch out of the camera's sight, or out of the sun shadow's
  // reach, is then not drawn at all. That is worth its extra draw calls only for
  // scenery with a lot of triangles. Setting o.visible = false in place() keeps
  // a thing's turn (and its colour) but leaves it out.
  function scatter(geo, mat, count, place, { shadow = false, colors = null, patch = 0 } = {}) {
    const c = new THREE.Color();
    const patches = new Map();
    let k = 0;
    for (let i = 0; i < count; i++) {
      dummy.position.set(0, 0, 0);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.visible = true;
      if (place(dummy, i) === false) continue;
      if (colors) c.set(typeof colors === 'function' ? colors(k) : colors[Math.floor(rnd() * colors.length)]);
      k++;
      if (!dummy.visible) continue;
      dummy.updateMatrix();
      const key = patch ? Math.floor(dummy.position.x / patch) + ',' + Math.floor(dummy.position.z / patch) : '';
      let p = patches.get(key);
      if (!p) patches.set(key, p = { m: [], c: [] });
      for (let e = 0; e < 16; e++) p.m.push(dummy.matrix.elements[e]);
      if (colors) p.c.push(c.r, c.g, c.b);
    }
    const meshes = [];
    for (const p of patches.values()) {
      const mesh = new THREE.InstancedMesh(geo, mat, p.m.length / 16);
      mesh.instanceMatrix.array.set(p.m);
      if (colors) mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(p.c), 3);
      mesh.castShadow = shadow;
      mesh.receiveShadow = false;
      if (patch) mesh.computeBoundingSphere();
      else mesh.frustumCulled = false;
      scene.add(mesh);
      meshes.push(mesh);
    }
    return meshes;
  }
  // Random spot beside the track, between dMin and dMax metres from the centre line.
  function beside(obj, dMin, dMax, sink = 0.15) {
    const s = rnd() * track.length;
    const side = rnd() < 0.5 ? -1 : 1;
    const d = dMin + Math.pow(rnd(), 1.6) * (dMax - dMin);
    if (speedway && side === outside(s) && d < SPEEDWAY_BAND) return false; // the stands are there
    track.sample(s, F);
    const x = F.pos.x + F.side.x * side * d, z = F.pos.z + F.side.z * side * d;
    const q = nearest(x, z);
    if (q.d < dMin - 0.5) return false; // would land on another piece of track
    if (keepOut.some((k) => Math.hypot(x - k.x, z - k.z) < k.r)) return false;
    obj.position.set(x, surfaceY(x, z, q) - sink, z);
    if (inRavine(q) || cleared.some((k) => Math.hypot(x - k.x, z - k.z) < k.r)) obj.visible = false;
    obj.rotation.y = rnd() * TAU;
    return true;
  }
  // the pit lane, all the way along
  if (lane) {
    for (let s = lane[0] + 8; s <= lane[1] - 8; s += 9) {
      track.sample(s, F);
      cleared.push({ x: F.pos.x - F.side.x * (ROAD_HALF + 5.5), z: F.pos.z - F.side.z * (ROAD_HALF + 5.5), r: 8.5 });
    }
  }
  // the grandstands beside the start (built further down), and the view of them from the road
  for (const s of STAND_S) {
    for (const sideSign of [1, -1]) {
      if (speedway && sideSign === outside(s)) continue;
      for (const along of [-6, 6]) {
        track.sample(s + along, F);
        const d = sideSign * (ROAD_HALF + 16.5);
        cleared.push({ x: F.pos.x + F.side.x * d, z: F.pos.z + F.side.z * d, r: 9.5 });
      }
    }
  }
  // the billboards (built further down): where each stands, and which side of the road
  const adSpots = [0.148, 0.279, 0.415, 0.552, 0.7, 0.842].map((f) => f * track.length);
  // outside of the bend; on the speedway the stands are there, so inside.
  // Never on the right side along the pit lane or garages.
  const adSide = (s) => {
    const side = speedway ? -outside(s) : track.curvatureAt(s) > 0 ? -1 : 1;
    if (lane && side < 0 && s > lane[0] - 25 && s < lane[1] + 25) return 1;
    return side;
  };
  for (const s of adSpots) {
    track.sample(s, F);
    const d = adSide(s) * (ROAD_HALF + 17);
    cleared.push({ x: F.pos.x + F.side.x * d, z: F.pos.z + F.side.z * d, r: 10 });
  }

  // Which way a sign beside the road at side (+1 left, -1 right) should face:
  // back towards the cars coming, turned towards the road by k.
  const faceOncoming = (f, side, k, out = new THREE.Vector3()) =>
    out.set(-f.tan.x - f.side.x * side * k, 0, -f.tan.z - f.side.z * side * k).normalize();

  // Arrow boards round the outside of each hairpin (built further down); worked
  // out first so trees and rocks keep clear of them.
  const boards = [];
  for (const h of track.hairpins()) {
    const left = h.turn > 0, side = left ? -1 : 1; // the outside of the bend
    for (let s = h.s0 - 12; s <= h.s1 + 2; s += 6.5) {
      track.sample(s, F);
      const pos = F.pos.clone().addScaledVector(F.side, side * (ROAD_HALF + 5.4));
      pos.y = surfaceY(pos.x, pos.z) - 0.1;
      const n = faceOncoming(F, side, 0.45);
      boards.push({ pos, rotY: Math.atan2(n.x, n.z), left });
    }
  }
  keepOut = [...keepOut, ...boards.map((b) => ({ x: b.pos.x, z: b.pos.z, r: 4.5 }))];

  // plants: cacti in the desert, round trees everywhere else
  {
    let geo;
    if (theme.plant === 'cactus') {
      const cap = (r, len) => new THREE.CapsuleGeometry(r, len, 3, 8);
      const trunk = cap(0.34, 2.8).translate(0, 1.7, 0);
      const a1 = cap(0.22, 0.6).rotateZ(Math.PI / 2).translate(0.6, 1.5, 0);
      const a2 = cap(0.22, 0.9).translate(1.0, 2.05, 0);
      const b1 = cap(0.2, 0.5).rotateZ(Math.PI / 2).translate(-0.55, 2.1, 0);
      const b2 = cap(0.2, 0.7).translate(-0.9, 2.55, 0);
      geo = mergeGeometries([trunk, a1, a2, b1, b2]);
    } else {
      // one mesh, so the trunk is painted with the vertex colours and the top
      // takes the instance colour
      const trunk = new THREE.CylinderGeometry(0.22, 0.3, 1.6, 8).translate(0, 0.8, 0);
      const top = theme.plant === 'pine'
        ? mergeGeometries([
          new THREE.ConeGeometry(1.7, 2.6, 10).translate(0, 2.4, 0),
          new THREE.ConeGeometry(1.3, 2.2, 10).translate(0, 3.6, 0),
          new THREE.ConeGeometry(0.85, 1.8, 10).translate(0, 4.7, 0),
        ])
        : new THREE.IcosahedronGeometry(1.6, 1).scale(1, 0.9, 1).translate(0, 2.9, 0);
      const paint = (g, hex) => {
        g = g.index ? g.toNonIndexed() : g;
        g.deleteAttribute('uv');
        const c = new THREE.Color(hex), n = g.attributes.position.count, a = new Float32Array(n * 3);
        for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
        g.setAttribute('color', new THREE.BufferAttribute(a, 3));
        return g;
      };
      geo = mergeGeometries([paint(trunk, '#3a2a1e'), paint(top, '#ffffff')]);
    }
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.75, vertexColors: theme.plant !== 'cactus', flatShading: theme.plant !== 'cactus' });
    const plants = scatter(geo, mat, 240, (o) => {
      if (!beside(o, ROAD_HALF + 7, ROAD_HALF + 85)) return false;
      const k = 0.7 + rnd() * 0.9;
      o.scale.set(k, k * (0.85 + rnd() * 0.4), k);
    }, { shadow: true, colors: theme.plantColors, patch: theme.plant === 'cactus' ? 108 : 300 }); // a cactus is 560 triangles, a tree about 100
    // Reuse the plant transforms for snow shelves, branching crowns or
    // a pair of flowers at the tips of the cactus arms.
    const pine = theme.plant === 'pine', desert = theme.plant === 'cactus';
    const detail = pine ? mergeGeometries([
      new THREE.ConeGeometry(1.47, 2.25, 10).translate(0, 2.69, 0),
      new THREE.ConeGeometry(1.1, 1.88, 10).translate(0, 3.9, 0),
      new THREE.ConeGeometry(0.72, 1.55, 10).translate(0, 4.95, 0),
    ]) : desert ? mergeGeometries([
      new THREE.IcosahedronGeometry(0.18).translate(1, 2.75, 0),
      new THREE.IcosahedronGeometry(0.14).translate(-0.9, 3.11, 0),
    ]) : mergeGeometries([
      new THREE.IcosahedronGeometry(0.98).translate(-0.98, 2.7, 0.38),
      new THREE.IcosahedronGeometry(0.81).translate(0.79, 3.55, -0.64),
    ]);
    const trim = new THREE.MeshStandardMaterial({ color: pine ? 0xf5faff : desert ? 0xff395d : 0xffffff, flatShading: true });
    // All desert flowers fit in one batch. Individual cactus patches would
    // add dozens of calls for just a handful of tiny flowers each.
    if (desert) {
      const flowers = new THREE.InstancedMesh(detail, trim, plants.reduce((sum, m) => sum + m.count, 0));
      let offset = 0;
      for (const plant of plants) {
        flowers.instanceMatrix.array.set(plant.instanceMatrix.array, offset);
        offset += plant.count * 16;
      }
      scene.add(flowers);
    } else {
      for (const plant of plants) {
        const m = new THREE.InstancedMesh(detail, trim, 0);
        m.instanceMatrix = plant.instanceMatrix;
        m.count = plant.count;
        if (!pine) m.instanceColor = plant.instanceColor;
        scene.add(m);
      }
    }
  }
  // rocks
  {
    const geo = new THREE.DodecahedronGeometry(1, 0);
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, flatShading: true });
    scatter(geo, mat, 320, (o) => {
      if (!beside(o, ROAD_HALF + 6.5, ROAD_HALF + 150, 0.3)) return false;
      const k = 0.4 + Math.pow(rnd(), 3) * 3.2;
      o.scale.set(k * (0.8 + rnd() * 0.6), k * (0.5 + rnd() * 0.5), k * (0.8 + rnd() * 0.6));
      o.rotation.set(rnd() * 0.4, rnd() * TAU, rnd() * 0.4);
    }, { colors: theme.rocks });
  }
  // dry bushes
  {
    const geo = new THREE.IcosahedronGeometry(1, 0);
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, flatShading: true });
    scatter(geo, mat, 300, (o) => {
      if (!beside(o, ROAD_HALF + 6, ROAD_HALF + 110, 0.1)) return false;
      const k = 0.35 + rnd() * 0.8;
      o.scale.set(k * 1.3, k * 0.8, k * 1.3);
    }, { colors: theme.bushes });
  }
  // The verge has its own random stream. Leave the pit entrance, the wide
  // run-off at hairpins and the sight lines to signs and stands open.
  {
    const random = mulberry32(212);
    const dry = theme.plant === 'cactus';
    const blades = [], colors = [];
    const color = new THREE.Color();
    const vertex = (x, y, z, hex) => {
      blades.push(x, y, z);
      color.set(hex);
      colors.push(color.r, color.g, color.b);
    };
    const root = theme.night ? '#392848' : dry ? '#88603c' : theme.snow ? '#536f7a' : '#346722';
    const tip = theme.night ? '#a574a6' : dry ? '#ffcf67' : theme.snow ? '#f6ffff' : '#aadf55';
    for (let i = 0; i < 17; i++) {
      const a = i * 2.4, r = random() * 0.48;
      const x = Math.sin(a) * r, z = Math.cos(a) * r;
      const dx = Math.cos(a) * 0.073, dz = -Math.sin(a) * 0.073;
      vertex(x - dx, 0, z - dz, root);
      vertex(x + dx, 0, z + dz, root);
      vertex(x * 1.86, 0.22 + random() * 0.51, z * 1.86, tip);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(blades, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    const mat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });
    scatter(geo, mat, Math.floor(track.length / 2), (o) => {
      const s = random() * track.length, side = random() < 0.5 ? -1 : 1;
      if (inLane(s, side) || (speedway && side === outside(s))) return false;
      track.sample(s, F);
      const d = ROAD_HALF + 4.8 + random() * 7;
      const x = F.pos.x + F.side.x * side * d, z = F.pos.z + F.side.z * side * d;
      const q = nearest(x, z);
      if (q.d < ROAD_HALF + 4.5 || inRavine(q)) return false;
      if (keepOut.some(k => Math.hypot(x - k.x, z - k.z) < k.r) ||
          cleared.some(k => Math.hypot(x - k.x, z - k.z) < k.r)) return false;
      o.position.set(x, surfaceY(x, z, q) - 0.09, z);
      o.rotation.y = random() * TAU;
      o.scale.setScalar(0.65 + random() * 0.85);
    });
  }
  // marker posts: a steady rhythm past the window makes speed readable
  {
    const geo = new THREE.BoxGeometry(0.16, 0.9, 0.16).translate(0, 0.45, 0);
    const c = makeCanvas(32, 128), g = c.getContext('2d');
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, 32, 128);
    g.fillStyle = '#212735'; g.fillRect(0, 9, 32, 36); g.fillRect(0, 110, 32, 18);
    g.fillStyle = '#ff6826'; g.fillRect(5, 15, 22, 23);
    const map = new THREE.CanvasTexture(c);
    map.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.MeshStandardMaterial({ map, roughness: 0.5 });
    if (theme.night) {
      mat.emissiveMap = map;
      mat.emissive.set(0xffb075);
    }
    const count = Math.floor(track.length / 22) * 2;
    scatter(geo, mat, count, (o, i) => {
      const s = Math.floor(i / 2) * 22 + 11;
      const side = i % 2 ? -1 : 1;
      track.sample(s, F);
      o.position.copy(F.pos).addScaledVector(F.side, side * (ROAD_HALF + 2.2));
      if (inLane(s, side) || (theme.night && s >= BRIDGE_START && s <= BRIDGE_END)) o.visible = false;
      o.rotation.y = Math.atan2(F.tan.x, F.tan.z);
    }, { colors: ['#ffffff', '#ffd23c'] });
  }
  // tyre barriers on the outside of the corners
  {
    const geo = new THREE.CylinderGeometry(0.48, 0.48, 1.1, 12).translate(0, 0.5, 0);
    const c = makeCanvas(128, 128), g = c.getContext('2d');
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, 128, 128);
    for (let y = 0; y < 128; y += 32) {
      g.fillStyle = '#a9aaba'; g.fillRect(0, y + 25, 128, 7);
      g.fillStyle = '#343541'; g.fillRect(0, y + 29, 128, 3);
      g.fillStyle = '#d5d5d5'; g.fillRect(0, y + 10, 128, 2); g.fillRect(0, y + 18, 128, 2);
    }
    const map = new THREE.CanvasTexture(c);
    map.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.MeshStandardMaterial({ map, roughness: 0.8 });
    const spots = [];
    for (let s = 0; s < track.length; s += 1.05) {
      const c = track.curvatureAt(s);
      if (Math.abs(c) > 0.0058 && !inLane(s, c > 0 ? -1 : 1)) spots.push([s, c > 0 ? -1 : 1]);
    }
    scatter(geo, mat, spots.length, (o, i) => {
      const [s, side] = spots[i];
      track.sample(s, F);
      o.position.copy(F.pos).addScaledVector(F.side, side * (ROAD_HALF + 3.4));
      o.position.y -= 0.05;
    }, { patch: 300, colors: (i) => (Math.floor(i / 3) % 2 ? '#f4f1ea' : '#e2362b') });
  }

  // red and white arrow boards round the outside of each hairpin, pointing the
  // way the road goes
  if (boards.length) {
    const arrow = (left) => {
      const c = makeCanvas(256, 160), ctx = c.getContext('2d');
      ctx.fillStyle = '#e2362b';
      ctx.fillRect(0, 0, 256, 160);
      ctx.fillStyle = '#ffffff';
      for (const dx of [-46, 46]) {
        const x = 128 + dx, k = left ? -1 : 1;
        ctx.beginPath();
        ctx.moveTo(x - 30 * k, 18); ctx.lineTo(x + 6 * k, 18); ctx.lineTo(x + 44 * k, 80);
        ctx.lineTo(x + 6 * k, 142); ctx.lineTo(x - 30 * k, 142); ctx.lineTo(x + 8 * k, 80);
        ctx.closePath();
        ctx.fill();
      }
      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 8;
      return tex;
    };
    const white = new THREE.MeshStandardMaterial({ color: 0xf4f1ea, roughness: 0.6 });
    const boardGeo = new THREE.BoxGeometry(2.6, 1.6, 0.14).translate(0, 1.85, 0);
    // BoxGeometry puts +Z fifth. Move that painted face behind the five
    // white faces in the index buffer so each finish takes just one draw.
    const indices = boardGeo.index.array;
    const front = indices.slice(24, 30);
    indices.copyWithin(24, 30);
    indices.set(front, 30);
    boardGeo.clearGroups();
    boardGeo.addGroup(0, 30, 0);
    boardGeo.addGroup(30, 6, 1);
    const put = (list) => (o, i) => { o.position.copy(list[i].pos); o.rotation.y = list[i].rotY; };
    for (const left of [true, false]) {
      const these = boards.filter((b) => b.left === left);
      if (!these.length) continue;
      const face = new THREE.MeshStandardMaterial({ map: arrow(left), roughness: 0.5, emissive: 0xffffff, emissiveIntensity: 0.12 });
      face.emissiveMap = face.map;
      scatter(boardGeo, [white, face], these.length, put(these), { shadow: true });
    }
    scatter(new THREE.BoxGeometry(0.14, 1.2, 0.14).translate(0, 0.6, 0), white, boards.length, put(boards));
  }

  // ------------------------------------------------------------ grandstands
  const seats = []; // x, y, z of everyone in the stands
  {
    const concrete = new THREE.MeshStandardMaterial({ color: 0xd9d2c6, roughness: 0.9 });
    const roofs = ['#e2362b', '#2f7fe6', '#f5b81f'].map(h => new THREE.Color(h));
    const steel = new THREE.MeshStandardMaterial({ color: 0x51565f, roughness: 0.5, metalness: 0.6 });
    const TIERS = 6, WIDTH = 24, RISE = 0.62, RUN = 1.35;
    // Cast the steps as one piece and fit the safety rail across the front.
    const base = 2.2; // seats start above the bank
    const steps = [], rails = [];
    for (let t = 0; t < TIERS; t++) {
      steps.push(new THREE.BoxGeometry(WIDTH, RISE * (t + 1), RUN)
        .translate(0, base + RISE * (t + 1) / 2, -t * RUN));
    }
    for (const h of [0.35, 0.81]) rails.push(new THREE.BoxGeometry(WIDTH, 0.051, 0.052).translate(0, base + RISE + h, 0.67));
    for (let x = -12; x <= 12; x += 2) rails.push(new THREE.BoxGeometry(0.056, 0.84, 0.055).translate(x, base + RISE + 0.4, 0.67));
    steps.push(new THREE.BoxGeometry(WIDTH, base, TIERS * RUN + 0.6)
      .translate(0, base / 2, -(TIERS * RUN) / 2 + 0.3));
    for (const px of [-WIDTH / 2 + 0.4, 0, WIDTH / 2 - 0.4]) {
      rails.push(new THREE.CylinderGeometry(0.16, 0.16, TIERS * RISE + 4.6, 8)
        .translate(px, base + (TIERS * RISE + 4.6) / 2, -TIERS * RUN + 0.5));
    }
    const roof = mergeGeometries([
      new THREE.BoxGeometry(WIDTH, 0.36, 0.04).translate(0, base + 0.38, RUN / 2 + 0.02),
      new THREE.BoxGeometry(WIDTH + 1.5, 0.3, TIERS * RUN + 3.5).rotateX(-0.1)
        .translate(0, base + TIERS * RISE + 4.2, -(TIERS * RUN) / 2 + 0.6),
    ]);
    const stands = STAND_S.length * (speedway ? 1 : 2);
    const tiers = new THREE.InstancedMesh(mergeGeometries(steps), concrete, stands);
    const rail = new THREE.InstancedMesh(mergeGeometries(rails), steel, stands);
    const covers = new THREE.InstancedMesh(roof, new THREE.MeshStandardMaterial({ roughness: 0.55 }), stands);
    tiers.receiveShadow = covers.castShadow = true;
    scene.add(tiers, rail, covers);
    const matrix = new THREE.Matrix4();
    let idx = 0;
    const local = new THREE.Vector3();
    for (const s of STAND_S) {
      for (const sideSign of [1, -1]) {
        if (speedway && sideSign === outside(s)) continue; // the long stands run round the outside
        track.sample(s, F);
        const zAxis = F.side.clone().multiplyScalar(-sideSign); // faces the road
        const xAxis = new THREE.Vector3().crossVectors(Y, zAxis).normalize();
        const origin = F.pos.clone().addScaledVector(F.side, sideSign * (ROAD_HALF + 12.5));
        origin.y -= 1.9;
        matrix.makeBasis(xAxis, Y, zAxis).setPosition(origin);
        tiers.setMatrixAt(idx, matrix);
        rail.setMatrixAt(idx, matrix);
        covers.setMatrixAt(idx, matrix);
        covers.setColorAt(idx, roofs[idx % roofs.length]);
        idx++;
        const yaw = Math.atan2(zAxis.x, zAxis.z);
        for (let t = 0; t < TIERS; t++) {
          for (let x = -WIDTH / 2 + 0.7; x < WIDTH / 2 - 0.5; x += 0.82) {
            if (rnd() < 0.08) continue;
            local.set(x + (rnd() - 0.5) * 0.2, base + RISE * (t + 1), -t * RUN + 0.1).applyMatrix4(matrix);
            seats.push(local.x, local.y, local.z, yaw);
          }
        }
      }
    }
    track.sample(14, F);
    world.standPos = F.pos.clone();
  }

  // ------------------------------------------------------------ speedway
  // stands, wall and fence all the way round the outside, open at the pit lane
  let oval = null;
  if (speedway) {
    // Leave room for the full row of garages and its apron.
    const gap = LANE_COUNT * BOX_GAP / 2 + 8;
    const pitAt = pitS ?? (lane ? lane[0] + LANE_FROM : PIT_S);
    oval = buildSpeedway(scene, track, { outside, gaps: [[pitAt - gap, pitAt + gap]], wallGaps: lane ? [lane] : null, rnd, spots: seats });
    world.crowdEverywhere = true;
  }
  const crowd = buildCrowd(scene, seats, rnd, { winter: !!theme.snow });
  world.crowdCount = crowd.count;

  // ------------------------------------------------------------ start gantry
  {
    track.sample(13, F);
    const zAxis = F.tan.clone().multiplyScalar(-1); // faces the waiting cars
    const xAxis = new THREE.Vector3().crossVectors(Y, zAxis).normalize();
    const g = new THREE.Group();
    g.matrix.makeBasis(xAxis, Y, zAxis).setPosition(F.pos);
    g.matrix.decompose(g.position, g.quaternion, g.scale);
    const steel = new THREE.MeshStandardMaterial({ color: 0x2b2e36, roughness: 0.45, metalness: 0.7 });
    const half = ROAD_HALF + 2.6;
    for (const sx of [-1, 1]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.5, 10.4, 16), steel);
      post.position.set(sx * half, 5.2, 0);
      post.castShadow = true;
      g.add(post);
    }
    // banner
    const bw = half * 2 + 1.4, bh = 2.3;
    const c = makeCanvas(2048, 256), ctx = c.getContext('2d');
    ctx.fillStyle = '#15151c';
    ctx.fillRect(0, 0, 2048, 256);
    const s = 32;
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        ctx.fillStyle = (x + y) % 2 ? '#ffffff' : '#15151c';
        ctx.fillRect(x * s, y * s, s, s);
        ctx.fillRect(2048 - (x + 1) * s, y * s, s, s);
      }
    }
    let bannerSize = 150;
    ctx.font = `900 ${bannerSize}px ${FONT}`;
    while (ctx.measureText('VROOM VALLEY GRAND PRIX').width > 1440) ctx.font = `900 ${(bannerSize -= 4)}px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 14;
    ctx.strokeStyle = '#e2362b';
    ctx.strokeText('VROOM VALLEY GRAND PRIX', 1024, 134);
    ctx.fillStyle = '#ffd21f';
    ctx.fillText('VROOM VALLEY GRAND PRIX', 1024, 134);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    const face = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.5, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.25 });
    const beam = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, 0.9), [steel, steel, steel, steel, face, face]);
    beam.position.set(0, 9.4, 0);
    beam.castShadow = true;
    g.add(beam);
    // start lights
    const lights = [];
    const housing = new THREE.Mesh(new THREE.BoxGeometry(9.4, 1.5, 0.6), steel);
    housing.position.set(0, 7.3, 0.2);
    g.add(housing);
    for (let i = 0; i < 5; i++) {
      const mat = new THREE.MeshStandardMaterial({ color: 0x1a1a1f, roughness: 0.3, emissive: 0x000000 });
      const lens = new THREE.Mesh(new THREE.SphereGeometry(0.5, 12, 8), mat);
      lens.scale.z = 0.45;
      lens.position.set((i - 2) * 1.75, 7.3, 0.52);
      g.add(lens);
      lights.push(mat);
    }
    scene.add(g);
    world.gantry = g;
    // 'off' | number of red lights lit (1..5) | 'green'
    world.setLights = (state) => {
      lights.forEach((m, i) => {
        if (state === 'green') { m.emissive.set(0x30ff5a); m.emissiveIntensity = 5; }
        else if (typeof state === 'number' && i < state) { m.emissive.set(0xff2a1a); m.emissiveIntensity = 5; }
        else { m.emissive.set(0x000000); m.emissiveIntensity = 0; }
      });
    };
  }

  // ------------------------------------------------------------ billboards
  {
    const ads = [
      ['VROOM COLA', 'Fizzy fuel for fast friends', '#e2362b', '#ffffff', '#ffd21f'],
      ['WHEELIE GOOD', 'T Y R E S', '#1d2a55', '#ffd21f', '#ffffff'],
      ['BEEP BEEP', 'B U R G E R S', '#ffb81f', '#7a1f12', '#ffffff'],
      ['ZOOM JUICE', 'Go go go!', '#27a36f', '#ffffff', '#fff27a'],
      ['HONK!', 'if you love racing', '#8b44e0', '#ffffff', '#ffd21f'],
      ['SUNNY OIL', 'Slippery since forever', '#2f8cff', '#ffffff', '#ffd21f'],
    ];
    const steel = new THREE.MeshStandardMaterial({ color: 0x4a4038, roughness: 0.8 });
    const postGeo = new THREE.BoxGeometry(0.5, 6, 0.5);
    const board = new THREE.BoxGeometry(14, 6.1, 0.4);
    // Share a single draw for the back and the four steel edges.
    const indices = board.index.array;
    const front = indices.slice(24, 30);
    indices.copyWithin(24, 30, 36);
    indices.set(front, 30);
    board.clearGroups();
    board.addGroup(0, 30, 0);
    board.addGroup(30, 6, 1);
    adSpots.forEach((s, i) => {
      const [big, small, bg, fg, accent] = ads[i % ads.length];
      const c = makeCanvas(1024, 448), ctx = c.getContext('2d');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, 1024, 448);
      ctx.strokeStyle = accent;
      ctx.lineWidth = 22;
      ctx.strokeRect(22, 22, 980, 404);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = fg;
      let size = 190;
      ctx.font = `900 ${size}px ${FONT}`;
      while (ctx.measureText(big).width > 880) ctx.font = `900 ${(size -= 8)}px ${FONT}`;
      ctx.fillText(big, 512, 190);
      ctx.fillStyle = accent;
      ctx.font = `700 64px ${FONT}`;
      ctx.fillText(small, 512, 350);
      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 8;
      const face = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.6 });
      const side = adSide(s);
      track.sample(s, F);
      const pos = F.pos.clone().addScaledVector(F.side, side * (ROAD_HALF + 17));
      const zAxis = faceOncoming(F, side, 0.55);
      const xAxis = new THREE.Vector3().crossVectors(Y, zAxis).normalize();
      const g = new THREE.Group();
      pos.y = surfaceY(pos.x, pos.z) - 0.5;
      g.matrix.makeBasis(xAxis, Y, zAxis).setPosition(pos);
      g.matrix.decompose(g.position, g.quaternion, g.scale);
      const panel = new THREE.Mesh(board, [steel, face]);
      panel.position.y = 8.2;
      panel.castShadow = true;
      g.add(panel);
      for (const px of [-5, 5]) {
        const post = new THREE.Mesh(postGeo, steel);
        post.position.set(px, 3, -0.2);
        fixture(post);
        g.add(post);
      }
      scene.add(g);
    });
  }

  // ------------------------------------------------------------ hot-air balloons
  const balloons = [];
  {
    const prof = [];
    for (let i = 0; i <= 14; i++) {
      const t = i / 14;
      const y = -1.25 + t * 2.25;
      const r = t < 0.55 ? lerp(0.22, 1, Math.sin((t / 0.55) * Math.PI * 0.5)) : Math.cos(((t - 0.55) / 0.45) * Math.PI * 0.5);
      prof.push(new THREE.Vector2(Math.max(0.001, r), y));
    }
    const pairs = [['#e2362b', '#ffd21f'], ['#2f8cff', '#ffffff'], ['#8b44e0', '#ff9d2e'], ['#27c9a0', '#ffffff'], ['#ff3d7f', '#ffe14a']];
    const basketMat = new THREE.MeshStandardMaterial({ color: 0x8a5a2b, roughness: 0.9, fog: false });
    for (let b = 0; b < 7; b++) {
      const geo = new THREE.LatheGeometry(prof, 16).toNonIndexed();
      const p = geo.attributes.position;
      const col = new Float32Array(p.count * 3);
      const [ca, cb] = pairs[b % pairs.length].map((h) => new THREE.Color(h));
      for (let i = 0; i < p.count; i += 3) {
        const cx = (p.getX(i) + p.getX(i + 1) + p.getX(i + 2)) / 3;
        const cz = (p.getZ(i) + p.getZ(i + 1) + p.getZ(i + 2)) / 3;
        const gore = Math.floor(((Math.atan2(cz, cx) + Math.PI) / TAU) * 8 + 0.001);
        const c = gore % 2 ? ca : cb;
        for (let k = 0; k < 3; k++) { col[(i + k) * 3] = c.r; col[(i + k) * 3 + 1] = c.g; col[(i + k) * 3 + 2] = c.b; }
      }
      geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
      geo.computeVertexNormals();
      const g = new THREE.Group();
      const env = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, fog: !!theme.night }));
      env.scale.setScalar(14);
      g.add(env);
      const basket = new THREE.Mesh(new THREE.BoxGeometry(3.4, 2.8, 3.4), basketMat);
      basket.position.y = -22;
      g.add(basket);
      const a = rnd() * TAU, r = 250 + rnd() * 600;
      g.position.set(centre.x + Math.cos(a) * r, 75 + rnd() * 110, centre.z + Math.sin(a) * r);
      // over a rock tower it floats higher, so its basket (22 m below, and it bobs 5 m) clears the top
      for (const k of mesas) if (Math.hypot(g.position.x - k.x, g.position.z - k.z) < k.r + 14) g.position.y = Math.max(g.position.y, k.top + 34);
      scene.add(g);
      balloons.push({ g, y: g.position.y, ph: rnd() * TAU });
    }
  }

  // ------------------------------------------------------------ clouds
  if (!theme.night) {
    const geo = new THREE.IcosahedronGeometry(1, 1);
    const mat = new THREE.MeshBasicMaterial({ vertexColors: true, fog: false });
    // Warm shaded undersides and sunlit edges. The puffs never rotate.
    const normals = geo.attributes.normal, colors = new Float32Array(normals.count * 3);
    const n = new THREE.Vector3(), c = new THREE.Color(), shade = new THREE.Color(0.66, 0.44, 0.31), lit = new THREE.Color(1.85, 1.53, 1.42);
    for (let i = 0; i < normals.count; i++) {
      n.fromBufferAttribute(normals, i);
      c.copy(shade).lerp(lit, smoothstep(-0.9, 0.75, n.y + n.x * 0.45 + n.z * 0.22)).toArray(colors, i * 3);
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const puffs = [];
    for (let cI = 0; cI < 22; cI++) {
      const a = rnd() * TAU, r = 900 + rnd() * 2200;
      const cx = centre.x + Math.cos(a) * r, cz = centre.z + Math.sin(a) * r, cy = 330 + rnd() * 320;
      const size = 60 + rnd() * 90;
      const nP = 5 + Math.floor(rnd() * 5);
      for (let k = 0; k < nP; k++) {
        puffs.push([cx + (rnd() - 0.5) * size * 3.4, cy + (rnd() - 0.3) * size * 0.5, cz + (rnd() - 0.5) * size * 1.6, size * (0.55 + rnd() * 0.7)]);
      }
    }
    scatter(geo, mat, puffs.length, (o, i) => {
      const [x, y, z, sz] = puffs[i];
      o.position.set(x, y, z);
      o.scale.set(sz * 1.25, sz * 0.62, sz);
    });
  }

  // Only the balloon groups move. People and flags animate on the GPU.
  // Leave moving course objects and crews, added after buildWorld, alone.
  scene.traverse(o => {
    o.updateMatrix();
    o.matrixAutoUpdate = false;
  });
  for (const b of balloons) b.g.matrixAutoUpdate = true;

  // ------------------------------------------------------------ per-frame
  // eye: the camera's position, so far-away stands can be drawn more simply
  world.update = (dt, t, excite, eye = null, frustum = null) => {
    for (const b of balloons) {
      b.g.position.y = b.y + Math.sin(t * 0.25 + b.ph) * 5;
      b.g.rotation.y = t * 0.03 + b.ph;
    }
    crowd.update(dt, excite, eye, frustum);
    if (oval) oval.update(dt);
  };

  return world;
}
