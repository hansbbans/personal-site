import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { makeCanvas, mulberry32 } from './util.js';

import { LANE_W, LANE_COUNT, ROAD_HALF, laneOffset, rampHeight, PAD_LEN, PAD_HALF_W } from './course.js';
import { TRACKS } from './tracks.js';

export { LANE_W, LANE_COUNT, ROAD_HALF, laneOffset };

const Y = new THREE.Vector3(0, 1, 0);

export class Track {
  // points: the centre line, [x, height, z] in metres (see tracks.js). The
  // first point is the start/finish line, in the middle of the main straight.
  constructor(points = TRACKS[0].points) {
    this.curve = new THREE.CatmullRomCurve3(
      points.map((p) => new THREE.Vector3(p[0], p[1], p[2])),
      true,
      'centripetal'
    );
    this.curve.arcLengthDivisions = 6000;
    this.length = this.curve.getLength();
    const n = (this.n = Math.round(this.length));
    this.ds = this.length / n;
    this.pts = [];
    this.tans = [];
    this.sides = [];
    this.curv = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const u = i / n;
      const p = this.curve.getPointAt(u);
      const t = this.curve.getTangentAt(u).normalize();
      const side = new THREE.Vector3().crossVectors(Y, t).normalize(); // left
      this.pts.push(p);
      this.tans.push(t);
      this.sides.push(side);
    }
    // Signed curvature (1/m), positive = left turn. Smoothed so cars lean gently.
    const raw = new Float32Array(n);
    const heading = (i) => Math.atan2(this.tans[i].x, this.tans[i].z);
    for (let i = 0; i < n; i++) {
      let d = heading((i + 1) % n) - heading((i - 1 + n) % n);
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      raw[i] = d / (2 * this.ds);
    }
    const R = 8;
    for (let i = 0; i < n; i++) {
      let sum = 0;
      for (let k = -R; k <= R; k++) sum += raw[(i + k + n) % n];
      this.curv[i] = sum / (2 * R + 1);
    }
    this._f = Track.frame();
  }

  static frame() {
    return {
      pos: new THREE.Vector3(),
      tan: new THREE.Vector3(),
      side: new THREE.Vector3(),
      up: new THREE.Vector3(),
    };
  }

  // Position and orientation of the centre line at distance s (wraps around).
  sample(s, o) {
    const n = this.n;
    let f = (((s % this.length) + this.length) % this.length) / this.ds;
    let i = Math.floor(f);
    const t = f - i;
    i %= n;
    const j = (i + 1) % n;
    o.pos.lerpVectors(this.pts[i], this.pts[j], t);
    o.tan.lerpVectors(this.tans[i], this.tans[j], t).normalize();
    o.side.lerpVectors(this.sides[i], this.sides[j], t).normalize();
    o.up.crossVectors(o.tan, o.side).normalize();
    return o;
  }

  curvatureAt(s) {
    const n = this.n;
    const f = (((s % this.length) + this.length) % this.length) / this.ds;
    const i = Math.floor(f) % n;
    const t = f - Math.floor(f);
    return this.curv[i] * (1 - t) + this.curv[(i + 1) % n] * t;
  }

  // How close (m) two separate bits of road come, at least 150 m apart along it.
  closestApproach() {
    if (this._gap === undefined) {
      const P = this.pts, n = this.n;
      let gap = Infinity;
      for (let i = 0; i < n; i += 4) {
        for (let j = i + 150; j < n - 150 + i && j < n; j += 4) {
          const dx = P[i].x - P[j].x, dz = P[i].z - P[j].z;
          gap = Math.min(gap, dx * dx + dz * dz);
        }
      }
      this._gap = Math.sqrt(gap);
    }
    return this._gap;
  }

  // The hairpins: bends tighter than 60 m that turn the road round (more than
  // 120 degrees inside the tight part; Zig-Zag's measure about 155, no other
  // bend on any track more than about 55). { s0, s1 (s1 > s0, even across the line), turn (radians, + = left), tight (1/m) }.
  hairpins() {
    const n = this.n, tight = (i) => Math.abs(this.curv[i % n]) > 1 / 60;
    // start the scan somewhere straight, so a hairpin across s = 0 stays whole
    let i0 = 0;
    while (i0 < n && tight(i0)) i0++;
    if (i0 === n) return [];
    const out = [];
    let cur = null;
    for (let k = 1; k <= n; k++) {
      const i = i0 + k;
      if (tight(i)) {
        const c = this.curv[i % n];
        cur ||= { s0: (i % n) * this.ds, turn: 0, tight: 0, k0: k };
        cur.turn += c * this.ds;
        cur.tight = Math.max(cur.tight, Math.abs(c));
        cur.s1 = cur.s0 + (k - cur.k0) * this.ds; // may run past the lap's end
      } else if (cur) {
        if (Math.abs(cur.turn) > (120 * Math.PI) / 180) out.push({ s0: cur.s0, s1: cur.s1, turn: cur.turn, tight: cur.tight });
        cur = null;
      }
    }
    return out.sort((a, b) => a.s0 - b.s0);
  }

  // A ribbon following the track between lateral offsets a (left edge) and
  // b (right edge), a > b, with heights ya / yb above the road surface.
  strip(a, b, ya, yb, { s0 = 0, s1 = this.length, step = 2, vScale = 1 / 12 } = {}) {
    const pos = [], uv = [], idx = [];
    const o = this._f;
    const count = Math.max(1, Math.ceil((s1 - s0) / step));
    for (let k = 0; k <= count; k++) {
      const s = s0 + ((s1 - s0) * k) / count;
      this.sample(s, o);
      pos.push(o.pos.x + o.side.x * a, o.pos.y + ya, o.pos.z + o.side.z * a);
      pos.push(o.pos.x + o.side.x * b, o.pos.y + yb, o.pos.z + o.side.z * b);
      const v = (s - s0) * vScale;
      uv.push(0, v, 1, v);
      if (k < count) {
        const i = k * 2;
        idx.push(i, i + 1, i + 3, i, i + 3, i + 2);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  }

  buildMeshes(maxAniso = 8, theme = null) {
    const group = new THREE.Group();
    const L = this.length;
    const tile = (len) => Math.round(L / len) / L; // whole number of repeats per lap

    // --- asphalt
    const roadTex = roadTexture();
    roadTex.anisotropy = maxAniso;
    const road = new THREE.Mesh(
      this.strip(ROAD_HALF, -ROAD_HALF, 0, 0, { step: 3, vScale: tile(14) }),
      new THREE.MeshStandardMaterial({ map: roadTex, roughness: 0.72, metalness: 0.0 })
    );
    road.receiveShadow = true;
    group.add(road);

    // --- red and white curbs
    const curbTex = curbTexture();
    curbTex.anisotropy = maxAniso;
    const curbMat = new THREE.MeshStandardMaterial({ map: curbTex, roughness: 0.6 });
    const ribbons = (material, strips, step, repeat) => {
      const parts = strips.map(([a, b, ya, yb]) => this.strip(a, b, ya, yb, { step, vScale: tile(repeat) }));
      const mesh = new THREE.Mesh(mergeGeometries(parts), material);
      mesh.receiveShadow = true;
      group.add(mesh);
    };
    const cw = 1.0;
    ribbons(curbMat, [
      [ROAD_HALF + cw, ROAD_HALF, 0.03, 0.07],
      [-ROAD_HALF, -ROAD_HALF - cw, 0.07, 0.03],
    ], 3, 4);

    // --- sandy shoulders and banks that hide the terrain seam
    const sandTex = sandTexture();
    sandTex.anisotropy = maxAniso;
    const sandMat = new THREE.MeshStandardMaterial({ map: sandTex, color: theme ? theme.shoulder : 0xe2b27a, roughness: 1 });
    const e0 = ROAD_HALF + cw, e1 = ROAD_HALF + 5.5, e2 = ROAD_HALF + 12.5;
    ribbons(sandMat, [
      [e1, e0, -0.04, 0.03],
      [e2, e1, -1.8, -0.04],
      [-e0, -e1, 0.03, -0.04],
      [-e1, -e2, -0.04, -1.8],
    ], 4, 7);

    // --- chequered start / finish line
    const fin = new THREE.Mesh(
      this.strip(ROAD_HALF, -ROAD_HALF, 0.02, 0.02, { s0: -1.6, s1: 1.6, step: 0.4, vScale: 1 / 3.2 }),
      new THREE.MeshStandardMaterial({
        map: checkerTexture(16, 4),
        roughness: 0.6,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      })
    );
    fin.receiveShadow = true;
    group.add(fin);
    return group;
  }
}

// Boost pads, the jump ramp and the mud pits. Returns the group plus a
// tick(dt) that scrolls the glowing chevrons on the pads.
export function buildCourse(track, course, maxAniso = 8) {
  const group = new THREE.Group();
  const o = Track.frame();

  // --- boost pads: glowing chevrons that run forwards
  const padTex = chevronTexture();
  padTex.anisotropy = maxAniso;
  const padMat = new THREE.MeshStandardMaterial({
    map: padTex, emissive: 0xffffff, emissiveMap: padTex, emissiveIntensity: 1.1,
    roughness: 0.4, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  });
  if (course.pads.length) {
    const strips = course.pads.map(pad => track.strip(pad.lat + PAD_HALF_W, pad.lat - PAD_HALF_W, 0.03, 0.03, {
      s0: pad.s, s1: pad.s + PAD_LEN, step: 1, vScale: 2 / PAD_LEN,
    }));
    const pads = new THREE.Mesh(mergeGeometries(strips), padMat);
    pads.receiveShadow = true;
    group.add(pads);
  }

  // --- ramp: a wedge over the middle lanes with a sheer lip
  const ramp = course.ramp;
  if (ramp) {
    const c0 = ramp.lat ?? 0;
    const w = ramp.halfW !== undefined ? ramp.halfW + (ramp.edge ?? 0) : ROAD_HALF + 0.3;
    const N = 16;
    const top = [], topUv = [], sides = [];
    const rows = [];
    for (let k = 0; k <= N; k++) {
      const sk = ramp.s + (ramp.len * k) / N;
      track.sample(sk, o);
      const h = rampHeight(ramp, sk);
      const at = (lat, y) => [o.pos.x + o.side.x * lat, o.pos.y + y, o.pos.z + o.side.z * lat];
      rows.push({ L: at(c0 + w, h), R: at(c0 - w, h), L0: at(c0 + w, 0), R0: at(c0 - w, 0) });
      topUv.push([0, (k / N) * 2], [1, (k / N) * 2]);
    }
    const quad = (arr, a, b, c, d) => arr.push(...a, ...b, ...c, ...a, ...c, ...d);
    const uvs = [];
    for (let k = 0; k < N; k++) {
      const r0 = rows[k], r1 = rows[k + 1];
      quad(top, r0.L, r0.R, r1.R, r1.L);
      const [a, b] = [topUv[k * 2], topUv[k * 2 + 1]], [c, d] = [topUv[k * 2 + 3], topUv[k * 2 + 2]];
      uvs.push(...a, ...b, ...c, ...a, ...c, ...d);
      quad(sides, r0.L0, r0.L, r1.L, r1.L0); // left side
      quad(sides, r0.R, r0.R0, r1.R0, r1.R); // right side
    }
    const lip = rows[N];
    quad(sides, lip.L, lip.R, lip.R0, lip.L0); // back face
    const topGeo = new THREE.BufferGeometry();
    topGeo.setAttribute('position', new THREE.Float32BufferAttribute(top, 3));
    topGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    topGeo.computeVertexNormals();
    const rampTex = rampTexture();
    rampTex.anisotropy = maxAniso;
    const topMesh = new THREE.Mesh(topGeo, new THREE.MeshStandardMaterial({ map: rampTex, roughness: 0.55, side: THREE.DoubleSide }));
    topMesh.castShadow = topMesh.receiveShadow = true;
    const sideGeo = new THREE.BufferGeometry();
    sideGeo.setAttribute('position', new THREE.Float32BufferAttribute(sides, 3));
    sideGeo.computeVertexNormals();
    const sideMesh = new THREE.Mesh(sideGeo, new THREE.MeshStandardMaterial({ color: 0x2a6fd6, roughness: 0.5, side: THREE.DoubleSide }));
    sideMesh.castShadow = sideMesh.receiveShadow = true;
    group.add(topMesh, sideMesh);
  }

  // --- mud pits: a gloopy brown puddle with ragged edges, glossy where it's wet
  if (course.mud && course.mud.length) {
    const mudTex = mudTexture();
    mudTex.anisotropy = maxAniso;
    const mudMat = new THREE.MeshStandardMaterial({
      map: mudTex, transparent: true, alphaTest: 0.05, roughness: 0.28, metalness: 0.05, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
    });
    const strips = course.mud.map(m => track.strip(m.lat + m.halfW, m.lat - m.halfW, 0.035, 0.035, {
      s0: m.s, s1: m.s + m.len, step: 1, vScale: 1 / m.len,
    }));
    const mud = new THREE.Mesh(mergeGeometries(strips), mudMat);
    mud.receiveShadow = true;
    mud.renderOrder = 1;
    group.add(mud);
  }

  return {
    group,
    tick(dt) {
      padTex.offset.y = (padTex.offset.y - dt * 1.6) % 1;
    },
  };
}

function mudTexture() {
  const W = 256, H = 512;
  const c = makeCanvas(W, H), g = c.getContext('2d');
  const rnd = mulberry32(31);
  // the puddle: a fat rounded blob made of overlapping circles, so its edge wobbles
  const blob = (color, shrink) => {
    g.fillStyle = color;
    for (let i = 0; i < 46; i++) {
      const t = i / 45;
      const y = H * (0.08 + t * 0.84);
      const w = W * (0.45 - shrink) * Math.sqrt(Math.sin(Math.PI * (0.06 + t * 0.88)));
      for (const side of [-1, 1]) {
        g.beginPath();
        g.arc(W / 2 + side * w * (0.48 + rnd() * 0.1), y + (rnd() - 0.5) * 10, w * (0.48 + rnd() * 0.08), 0, Math.PI * 2);
        g.fill();
      }
    }
  };
  blob('#5a3a1e', 0);
  blob('#6e4824', 0.06);
  // darker wet pools and lighter clods
  for (let i = 0; i < 60; i++) {
    const x = W * (0.2 + rnd() * 0.6), y = H * (0.12 + rnd() * 0.76);
    g.fillStyle = rnd() < 0.6 ? 'rgba(52,30,14,0.75)' : 'rgba(140,100,60,0.55)';
    g.beginPath();
    g.ellipse(x, y, 4 + rnd() * 16, 3 + rnd() * 10, rnd() * Math.PI, 0, Math.PI * 2);
    g.fill();
  }
  // shiny highlights
  g.fillStyle = 'rgba(255,240,210,0.35)';
  for (let i = 0; i < 14; i++) {
    g.beginPath();
    g.ellipse(W * (0.3 + rnd() * 0.4), H * (0.15 + rnd() * 0.7), 3 + rnd() * 6, 1.5 + rnd() * 2, rnd(), 0, Math.PI * 2);
    g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function chevronTexture() {
  const W = 128, H = 128;
  const c = makeCanvas(W, H), g = c.getContext('2d');
  g.fillStyle = '#1f6fff';
  g.fillRect(0, 0, W, H);
  g.fillStyle = '#7fe8ff';
  g.lineJoin = 'round';
  // one chevron pointing up the canvas (= forwards along the road)
  g.beginPath();
  g.moveTo(W * 0.1, H * 0.78);
  g.lineTo(W * 0.5, H * 0.3);
  g.lineTo(W * 0.9, H * 0.78);
  g.lineTo(W * 0.9, H * 0.98);
  g.lineTo(W * 0.5, H * 0.5);
  g.lineTo(W * 0.1, H * 0.98);
  g.closePath();
  g.fill();
  g.strokeStyle = '#ffffff';
  g.lineWidth = 6;
  g.strokeRect(3, -10, W - 6, H + 20);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapT = THREE.RepeatWrapping;
  return t;
}

function rampTexture() {
  const W = 256, H = 256;
  const c = makeCanvas(W, H), g = c.getContext('2d');
  g.fillStyle = '#ffc21f';
  g.fillRect(0, 0, W, H);
  g.fillStyle = '#e2362b';
  for (let i = -4; i < 8; i++) {
    g.beginPath();
    g.moveTo(i * 48, 0);
    g.lineTo(i * 48 + 24, 0);
    g.lineTo(i * 48 + 24 + H * 0.5, H);
    g.lineTo(i * 48 + H * 0.5, H);
    g.closePath();
    g.fill();
  }
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, 10, H);
  g.fillRect(W - 10, 0, 10, H);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapT = THREE.RepeatWrapping;
  return t;
}

// Thousands of fixed, seeded brush marks. Share the immutable image while
// each texture keeps its own repeat, anisotropy and disposal lifetime.
let asphalt, sand;
function roadTexture() {
  if (asphalt) return asphalt.clone();
  const W = 512, H = 512;
  const c = makeCanvas(W, H), g = c.getContext('2d');
  g.fillStyle = '#45434a';
  g.fillRect(0, 0, W, H);
  const rnd = mulberry32(5);
  for (let i = 0; i < 9000; i++) {
    const v = 50 + rnd() * 50;
    g.fillStyle = `rgba(${v},${v},${v + 6},${0.25 + rnd() * 0.3})`;
    g.fillRect(rnd() * W, rnd() * H, 1 + rnd() * 2, 1 + rnd() * 3);
  }
  // darker rubbered-in racing grooves
  const grad = g.createLinearGradient(0, 0, W, 0);
  grad.addColorStop(0, 'rgba(0,0,0,0)');
  grad.addColorStop(0.3, 'rgba(0,0,0,0.16)');
  grad.addColorStop(0.5, 'rgba(0,0,0,0.05)');
  grad.addColorStop(0.7, 'rgba(0,0,0,0.16)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, W, H);
  // Fine scuffs near the curbs and worn tyre paths through each lane.
  for (let lane = 0; lane < LANE_COUNT; lane++) {
    for (const side of [-1, 1]) {
      const x = W / 2 + (laneOffset(lane) + side * 0.86) * W / (2 * ROAD_HALF);
      for (let i = 0; i < 34; i++) {
        g.fillStyle = 'rgba(12,11,20,0.055)';
        g.fillRect(x + rnd() * 9 - 4.5, rnd() * H, 1 + rnd(), 6 + rnd() * 85);
      }
    }
  }
  for (let i = 0; i < 440; i++) {
    const x = rnd() ** 2 * 35;
    g.fillStyle = rnd() < 0.7 ? '#302d36' : '#726b68';
    g.fillRect(rnd() < 0.5 ? x : W - x, rnd() * H, 1.5, 2.2);
  }
  // edge lines
  g.fillStyle = '#f4f1e6';
  const edge = (0.28 / (ROAD_HALF * 2)) * W;
  g.fillRect(edge * 0.6, 0, edge, H);
  g.fillRect(W - edge * 1.6, 0, edge, H);
  // lane dashes
  g.fillStyle = 'rgba(244,241,230,0.85)';
  for (let k = 1; k < LANE_COUNT; k++) {
    const x = W / 2 + ((k - LANE_COUNT / 2) * LANE_W * W) / (ROAD_HALF * 2);
    g.fillRect(x - 2, 0, 4, H * 0.36);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.ClampToEdgeWrapping;
  t.wrapT = THREE.RepeatWrapping;
  asphalt = t;
  return t.clone();
}

function curbTexture() {
  const c = makeCanvas(32, 128), g = c.getContext('2d');
  g.fillStyle = '#f5f2ea';
  g.fillRect(0, 0, 32, 128);
  g.fillStyle = '#e2362b';
  g.fillRect(0, 0, 32, 64);
  for (let y = 0; y < 128; y += 16) {
    g.fillStyle = 'rgba(32,22,33,0.32)'; g.fillRect(0, y, 32, 1.6);
    g.fillStyle = 'rgba(255,254,227,0.47)'; g.fillRect(0, y + 2, 32, 1.2);
  }
  const rnd = mulberry32(98);
  g.fillStyle = 'rgba(42,38,44,.24)';
  for (let i = 0; i < 95; i++) g.fillRect(rnd() * 32, rnd() * 128, 0.7, rnd() * 6);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapT = THREE.RepeatWrapping;
  return t;
}

export function sandTexture() {
  if (sand) return sand.clone();
  const S = 256;
  const c = makeCanvas(S, S), g = c.getContext('2d');
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, S, S);
  const rnd = mulberry32(11);
  for (let i = 0; i < 5000; i++) {
    const v = 190 + rnd() * 65;
    g.fillStyle = `rgba(${v},${v - 8},${v - 20},${0.5})`;
    g.fillRect(rnd() * S, rnd() * S, 1 + rnd() * 3, 1 + rnd() * 2);
  }
  for (let i = 0; i < 60; i++) {
    g.fillStyle = `rgba(150,120,90,${0.25 + rnd() * 0.3})`;
    g.beginPath();
    g.arc(rnd() * S, rnd() * S, 1 + rnd() * 2.5, 0, Math.PI * 2);
    g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  sand = t;
  return t.clone();
}

export function checkerTexture(cols, rows, a = '#ffffff', b = '#15151a') {
  const s = 32;
  const c = makeCanvas(cols * s, rows * s), g = c.getContext('2d');
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      g.fillStyle = (x + y) % 2 ? a : b;
      g.fillRect(x * s, y * s, s, s);
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapT = THREE.RepeatWrapping;
  return t;
}
