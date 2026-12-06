// People in the grandstands. Stylized spectators facing the track with painted
// faces, varied hair/hats, jackets/shirts, trousers and waving cheering arms.
// Animated entirely in the vertex shader (zero per-frame matrix uploads), and
// split into chunks so off-screen stands get frustum-culled.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { makeCanvas, TAU } from './util.js';

const SHIRTS = ['#ff5a4f', '#2f8cff', '#ffd21f', '#27c9a0', '#ff7a1a', '#8b44e0', '#f4f6fb', '#ff3d7f', '#39c24f'];
const WINTER_COATS = ['#e63b3b', '#2368d8', '#f5b81f', '#1fa688', '#ff6e24', '#7a44d6', '#e8eef7', '#d83678', '#2a8f58', '#334d7a'];
const PANTS = ['#2c3f63', '#39465e', '#4c525f', '#6b5542', '#2b2f3a', '#485b7c', '#7a6953'];
const SKINS = ['#f6d4b3', '#ecc096', '#d9a273', '#a86d44', '#7a4a2b', '#f9dfc5'];
const HAIRS = ['#261b14', '#4e3322', '#7a4f2c', '#c88e3d', '#d9b45b', '#a84426', '#6e6a68'];
const CAPS = ['#e2362b', '#2f8cff', '#ffd21f', '#27c9a0', '#ff7a1a', '#8b44e0', '#2b2f3a', '#ff3d7f'];
const BEANIES = ['#e2362b', '#2f8cff', '#ffd21f', '#27c9a0', '#ff7a1a', '#b45cff', '#ff4f8b', '#39c24f'];
const CHUNK = 1200;

// Normalise a piece so mergeGeometries always sees matching attributes.
function prep(geo, { color = '#ffffff', arm = 0, flatUv = true } = {}) {
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  if (!g.attributes.normal) g.computeVertexNormals();
  const n = g.attributes.position.count;
  if (flatUv || !g.attributes.uv) {
    const uv = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) { uv[i * 2] = 0.05; uv[i * 2 + 1] = 0.05; }
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  }
  const c = new THREE.Color(color);
  const col = new Float32Array(n * 3);
  const a = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
    a[i] = arm;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('aArm', new THREE.BufferAttribute(a, 1));
  return g;
}

// Friendly cartoon face decal painted onto the front (+Z, u = 0.5) of the head
// sphere. Transparent outside the face features so instanceColor skin tones
// show through untouched while eyes and smiles stay crisp.
function faceTexture() {
  const W = 256, H = 128;
  const c = makeCanvas(W, H), g = c.getContext('2d');
  g.clearRect(0, 0, W, H);
  // rosy cheeks
  g.fillStyle = 'rgba(244, 114, 126, 0.42)';
  for (const sx of [-1, 1]) {
    g.beginPath();
    g.ellipse(128 + sx * 21, 71, 6.2, 4.4, 0, 0, TAU);
    g.fill();
  }
  // big bright eyes
  for (const sx of [-1, 1]) {
    const ex = 128 + sx * 13.5, ey = 59.5;
    g.fillStyle = '#ffffff';
    g.beginPath();
    g.ellipse(ex, ey, 6.0, 6.8, 0, 0, TAU);
    g.fill();
    g.fillStyle = '#181922';
    g.beginPath();
    g.arc(ex - sx * 0.4, ey + 0.5, 4.1, 0, TAU);
    g.fill();
    g.fillStyle = '#ffffff';
    g.beginPath();
    g.arc(ex - 1.6, ey - 1.8, 1.7, 0, TAU);
    g.fill();
    // eyebrows
    g.strokeStyle = '#2d1f18';
    g.lineWidth = 2.6;
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(ex - 5.5, ey - 10.5);
    g.quadraticCurveTo(ex, ey - 13.5, ex + 5.5, ey - 10.2);
    g.stroke();
  }
  // happy open cheering smile
  g.fillStyle = '#4a1824';
  g.beginPath();
  g.moveTo(118, 73);
  g.quadraticCurveTo(128, 75, 138, 73);
  g.quadraticCurveTo(128, 86, 118, 73);
  g.closePath();
  g.fill();
  g.fillStyle = '#ffffff';
  g.fillRect(121, 73.5, 14, 2.8);
  g.fillStyle = '#ff7b94';
  g.beginPath();
  g.ellipse(128, 80.2, 4.2, 2.2, 0, 0, TAU);
  g.fill();

  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function buildParts(winter) {
  // --- legs & sneakers
  const legsGeo = mergeGeometries([
    prep(new THREE.CylinderGeometry(0.082, 0.072, 0.4, 6).translate(-0.105, 0.29, 0), { color: '#ffffff' }),
    prep(new THREE.CylinderGeometry(0.082, 0.072, 0.4, 6).translate(0.105, 0.29, 0), { color: '#ffffff' }),
    prep(new THREE.BoxGeometry(0.135, 0.1, 0.22).translate(-0.105, 0.05, 0.035), { color: '#d8dce4' }),
    prep(new THREE.BoxGeometry(0.135, 0.1, 0.22).translate(0.105, 0.05, 0.035), { color: '#d8dce4' }),
  ]);

  // --- torso, shoulders, collar / winter scarf, and waving sleeves
  const shirtPieces = [
    prep(new THREE.CylinderGeometry(0.165, 0.205, 0.46, 8).scale(1.22, 1, 0.78).translate(0, 0.68, 0), { color: '#ffffff' }),
    prep(new THREE.CapsuleGeometry(0.115, 0.24, 3, 7).rotateZ(Math.PI / 2).scale(1, 0.88, 0.84).translate(0, 0.87, 0), { color: '#f4f6fa' }),
    prep(new THREE.CylinderGeometry(0.1, 0.125, 0.06, 8).translate(0, 0.92, 0), { color: '#dde3ee' }),
    prep(new THREE.CapsuleGeometry(0.064, 0.24, 2, 6).translate(0.265, 0.71, 0.01), { color: '#f7f7fa', arm: 1 }),
    prep(new THREE.CapsuleGeometry(0.064, 0.24, 2, 6).translate(-0.265, 0.71, 0.01), { color: '#f7f7fa', arm: -1 }),
  ];
  if (winter) {
    shirtPieces.push(
      prep(new THREE.TorusGeometry(0.138, 0.048, 5, 10).rotateX(Math.PI / 2).translate(0, 0.94, 0), { color: '#e6edf8' }),
      prep(new THREE.BoxGeometry(0.09, 0.22, 0.045).translate(0.075, 0.8, 0.145), { color: '#e6edf8' }),
    );
  }
  const shirtGeo = mergeGeometries(shirtPieces);

  // --- head (preserving sphere UVs on +Z front), neck, ears, and waving hands
  const headSphere = new THREE.SphereGeometry(0.195, 14, 10).rotateY(-Math.PI / 2).translate(0, 1.135, 0);
  const headGeo = mergeGeometries([
    prep(headSphere, { color: '#ffffff', flatUv: false }),
    prep(new THREE.CylinderGeometry(0.066, 0.076, 0.12, 6).translate(0, 0.95, 0), { color: '#f0ece8' }),
    prep(new THREE.SphereGeometry(0.044, 5, 4).translate(0.19, 1.13, -0.01), { color: '#f2eae4' }),
    prep(new THREE.SphereGeometry(0.044, 5, 4).translate(-0.19, 1.13, -0.01), { color: '#f2eae4' }),
    prep(new THREE.SphereGeometry(0.064, 6, 5).translate(0.27, 0.51, 0.02), { color: '#ffffff', arm: 1 }),
    prep(new THREE.SphereGeometry(0.064, 6, 5).translate(-0.27, 0.51, 0.02), { color: '#ffffff', arm: -1 }),
  ]);

  // --- headwear / hairstyles (3 variants per track)
  const shortHairGeo = mergeGeometries([
    prep(new THREE.SphereGeometry(0.212, 10, 7, 0, TAU, 0, Math.PI * 0.64).translate(0, 1.15, -0.02), { color: '#ffffff' }),
    prep(new THREE.SphereGeometry(0.095, 7, 5).scale(1.55, 0.72, 0.85).translate(0.02, 1.29, 0.1), { color: '#ffffff' }),
    prep(new THREE.SphereGeometry(0.072, 6, 4).translate(0.168, 1.18, 0.01), { color: '#ffffff' }),
    prep(new THREE.SphereGeometry(0.072, 6, 4).translate(-0.168, 1.18, 0.01), { color: '#ffffff' }),
  ]);

  let tops;
  if (winter) {
    const beanieGeo = mergeGeometries([
      prep(new THREE.SphereGeometry(0.214, 10, 6, 0, TAU, 0, Math.PI * 0.58).scale(1, 1.12, 1).translate(0, 1.145, 0), { color: '#ffffff' }),
      prep(new THREE.TorusGeometry(0.198, 0.044, 5, 12).rotateX(Math.PI / 2).translate(0, 1.21, 0), { color: '#eaeef4' }),
      prep(new THREE.IcosahedronGeometry(0.066, 1).translate(0, 1.4, 0), { color: '#ffffff' }),
    ]);
    const earHatGeo = mergeGeometries([
      prep(new THREE.SphereGeometry(0.216, 10, 6, 0, TAU, 0, Math.PI * 0.56).translate(0, 1.145, 0), { color: '#ffffff' }),
      prep(new THREE.BoxGeometry(0.055, 0.16, 0.11).translate(0.205, 1.13, -0.01), { color: '#e5e9f0' }),
      prep(new THREE.BoxGeometry(0.055, 0.16, 0.11).translate(-0.205, 1.13, -0.01), { color: '#e5e9f0' }),
      prep(new THREE.BoxGeometry(0.28, 0.08, 0.06).translate(0, 1.26, 0.175), { color: '#f0f4fa' }),
    ]);
    tops = [
      { geo: beanieGeo, palette: BEANIES },
      { geo: earHatGeo, palette: BEANIES },
      { geo: shortHairGeo, palette: HAIRS },
    ];
  } else {
    const capGeo = mergeGeometries([
      prep(new THREE.SphereGeometry(0.208, 10, 6, 0, TAU, 0, Math.PI * 0.54).translate(0, 1.145, 0), { color: '#ffffff' }),
      prep(new THREE.CylinderGeometry(0.155, 0.16, 0.024, 10).scale(1.0, 1, 0.9).rotateX(0.12).translate(0, 1.185, 0.145), { color: '#e6e8ee' }),
      prep(new THREE.SphereGeometry(0.025, 5, 4).translate(0, 1.355, 0), { color: '#ffffff' }),
    ]);
    const ponyHairGeo = mergeGeometries([
      prep(new THREE.SphereGeometry(0.214, 10, 7, 0, TAU, 0, Math.PI * 0.65).translate(0, 1.15, -0.015), { color: '#ffffff' }),
      prep(new THREE.SphereGeometry(0.105, 7, 5).scale(0.85, 1.25, 0.95).translate(0, 1.15, -0.23), { color: '#f2f2f2' }),
      prep(new THREE.TorusGeometry(0.055, 0.02, 4, 8).translate(0, 1.21, -0.19), { color: '#ffffff' }),
    ]);
    tops = [
      { geo: capGeo, palette: CAPS },
      { geo: shortHairGeo, palette: HAIRS },
      { geo: ponyHairGeo, palette: HAIRS },
    ];
  }
  return { legsGeo, shirtGeo, headGeo, tops };
}

// spots: flat [x, y, z, yaw, ...] seat positions and facing angles (yaw points
// +Z toward the road), in order along the stands so each chunk is one stretch.
// Returns { count, update(dt, excite) }.
export function buildCrowd(scene, spots, rnd, { winter = false } = {}) {
  // uClock runs faster when the crowd is excited (kept on the CPU so a change
  // of pace never makes anyone jump mid-bounce)
  const uniforms = { uClock: { value: 0 }, uExcite: { value: 0.2 } };

  const animate = (mat, key, { faceDecal = false } = {}) => {
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uClock = uniforms.uClock;
      sh.uniforms.uExcite = uniforms.uExcite;
      sh.vertexShader = 'attribute float aPhase;\nattribute float aAmp;\nattribute float aArm;\nuniform float uClock;\nuniform float uExcite;\n' +
        sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
          float cWave = uClock * (0.72 + aAmp * 0.28) + aPhase;
          if (abs(aArm) > 0.5) {
            vec3 piv = vec3(aArm * 0.265, 0.86, 0.0);
            vec3 rel = transformed - piv;
            float exciteK = smoothstep(0.18, 0.9, uExcite);
            float raise = mix(0.2, 2.52, clamp(exciteK * (0.65 + aAmp * 0.45), 0.0, 1.0));
            float wave = sin(cWave * 1.15 + aArm * 1.1) * (0.08 + exciteK * 0.34);
            float az = aArm * (raise + wave);
            float ca = cos(az), sa = sin(az);
            rel.xy = vec2(rel.x * ca - rel.y * sa, rel.x * sa + rel.y * ca);
            float ax = 0.26 * exciteK;
            float cx = cos(ax), sx = sin(ax);
            rel.yz = vec2(rel.y * cx - rel.z * sx, rel.y * sx + rel.z * cx);
            transformed = piv + rel;
          }
          transformed.y += abs(sin(cWave)) * (0.08 + uExcite * 0.36) * aAmp;
          transformed.x += sin(uClock * 0.45 + aPhase) * 0.045 * uExcite * transformed.y;`);
      if (faceDecal) {
        sh.fragmentShader = sh.fragmentShader
          .replace('#include <map_fragment>', '')
          .replace('#include <color_fragment>', `#include <color_fragment>
            #ifdef USE_MAP
              vec4 sampledFace = texture2D( map, vMapUv );
              diffuseColor.rgb = mix( diffuseColor.rgb, sampledFace.rgb, sampledFace.a );
            #endif`);
      }
    };
    mat.customProgramCacheKey = () => key;
    return mat;
  };

  const shirtMat = animate(new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.78 }), 'crowd-shirt');
  const legsMat = animate(new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.86 }), 'crowd-legs');
  const headMat = animate(new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, map: faceTexture(), roughness: 0.72 }), 'crowd-head', { faceDecal: true });
  const hairMat = animate(new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.74 }), 'crowd-hair');

  const { legsGeo, shirtGeo, headGeo, tops } = buildParts(winter);
  const shirtPalette = winter ? WINTER_COATS : SHIRTS;
  const stride = 4;
  const count = Math.floor(spots.length / stride);
  const c = new THREE.Color();
  const obj = new THREE.Object3D();

  const makeMesh = (baseGeo, mat, n, phaseArr, ampArr) => {
    const g = baseGeo.clone();
    g.setAttribute('aPhase', new THREE.InstancedBufferAttribute(phaseArr, 1));
    g.setAttribute('aAmp', new THREE.InstancedBufferAttribute(ampArr, 1));
    return new THREE.InstancedMesh(g, mat, n);
  };

  for (let i0 = 0; i0 < count; i0 += CHUNK) {
    const n = Math.min(CHUNK, count - i0);
    const phase = new Float32Array(n), amp = new Float32Array(n);
    const legs = makeMesh(legsGeo, legsMat, n, phase, amp);
    const shirts = makeMesh(shirtGeo, shirtMat, n, phase, amp);
    const heads = makeMesh(headGeo, headMat, n, phase, amp);

    // assign each spectator in the chunk to one of the 3 hair/hat styles
    const buckets = tops.map(() => []);
    const matrices = new Array(n);
    for (let k = 0; k < n; k++) {
      const i = (i0 + k) * stride;
      const sx = 0.88 + rnd() * 0.2;
      const sy = 0.86 + rnd() * 0.26;
      obj.position.set(spots[i], spots[i + 1], spots[i + 2]);
      obj.rotation.set(0, spots[i + 3] + (rnd() - 0.5) * 0.34, 0);
      obj.scale.set(sx, sy, sx);
      obj.updateMatrix();
      matrices[k] = obj.matrix.clone();

      legs.setMatrixAt(k, obj.matrix);
      shirts.setMatrixAt(k, obj.matrix);
      heads.setMatrixAt(k, obj.matrix);

      legs.setColorAt(k, c.set(PANTS[Math.floor(rnd() * PANTS.length)]));
      shirts.setColorAt(k, c.set(shirtPalette[Math.floor(rnd() * shirtPalette.length)]));
      heads.setColorAt(k, c.set(SKINS[Math.floor(rnd() * SKINS.length)]));
      phase[k] = rnd() * TAU;
      amp[k] = 0.55 + rnd() * 0.9;

      const style = winter
        ? (rnd() < 0.52 ? 0 : rnd() < 0.78 ? 1 : 2)
        : Math.floor(rnd() * tops.length);
      buckets[style].push(k);
    }

    const meshes = [legs, shirts, heads];
    tops.forEach((top, sIdx) => {
      const list = buckets[sIdx];
      if (!list.length) return;
      const tp = new Float32Array(list.length), ta = new Float32Array(list.length);
      const tm = makeMesh(top.geo, hairMat, list.length, tp, ta);
      for (let j = 0; j < list.length; j++) {
        const k = list[j];
        tm.setMatrixAt(j, matrices[k]);
        tm.setColorAt(j, c.set(top.palette[Math.floor(rnd() * top.palette.length)]));
        tp[j] = phase[k];
        ta[j] = amp[k];
      }
      meshes.push(tm);
    });

    for (const mesh of meshes) {
      mesh.computeBoundingSphere();
      mesh.boundingSphere.radius += 2.2; // room for the bounce and raised arms
      scene.add(mesh);
    }
  }

  legsGeo.dispose();
  shirtGeo.dispose();
  headGeo.dispose();
  for (const t of tops) t.geo.dispose();

  return {
    count,
    update(dt, excite) {
      const e = (uniforms.uExcite.value += (excite - uniforms.uExcite.value) * Math.min(1, dt * 2));
      uniforms.uClock.value += dt * (5 + e * 7);
    },
  };
}
