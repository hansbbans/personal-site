// Original "living car" characters: eyes in the windshield, mouth in the bumper.
// Everything is generated in code: a lofted body shell, painted canvas liveries,
// and a face that is redrawn as the car looks around, blinks and reacts.
import * as THREE from 'three';
import { CAR_L } from './course.js';
import { OFF } from './batch.js';
import { batchPanels } from './panels.js';
import { busBody, scienceDecals } from './bus.js';
import { kartBody } from './karts.js';
import { patrolCabin } from './patrol.js';
import { DecalGeometry } from 'three/addons/geometries/DecalGeometry.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { clamp, lerp, damp, makeCanvas, mulberry32, TAU } from './util.js';

const FONT = '"Arial Rounded MT Bold", "Avenir Next", "Helvetica Neue", Arial, sans-serif';

// body: the shape of the car (see BODIES below). livery 'rainbow' paints the
// whole car in rainbow stripes; 'none' leaves it one colour.
export const CAR_SPECS = [
  { name: 'Zippy', body: 'classic', color: '#ff6a13', accent: '#ffffff', iris: '#2e9bff', number: 7, livery: 'twin', spoiler: 'wing', scale: [1, 1, 1] },
  { name: 'Bluebell', body: 'sports', color: '#1f7dff', accent: '#ffe14a', iris: '#8a5a2b', number: 3, livery: 'single', spoiler: 'duck', scale: [1, 1, 1] },
  { name: 'Max', body: 'classic', color: '#ffc812', accent: '#22232c', iris: '#2faa4a', number: 12, livery: 'twin', spoiler: 'none', scale: [1.0, 1.1, 0.92] },
  { name: 'Minty', body: 'jeep', color: '#1fc79a', accent: '#ffffff', iris: '#8a4bd6', number: 5, livery: 'single', spoiler: 'none', scale: [1, 1, 1] },
  { name: 'Plum', body: 'truck', color: '#8a5ce6', accent: '#ffd21f', iris: '#19b88c', number: 8, livery: 'none', spoiler: 'none', scale: [1, 1, 1] },
  { name: 'Rosie', body: 'racer', color: '#ff2f4a', accent: '#ffffff', iris: '#2f6bff', number: 21, livery: 'single', spoiler: 'fin', scale: [1, 1, 1] },
  { name: 'Isabelle', body: 'classic', color: '#ff3b30', accent: '#ffffff', iris: '#7a3cff', number: 9, livery: 'rainbow', spoiler: 'fin', scale: [0.98, 1.02, 1.0] },
  { name: 'Cruiser', label: 'Dog Man’s Police Car', body: 'police', color: '#172b67', textColor: '#89caff',
    accent: '#ffffff', number: 10, livery: 'patrol', spoiler: 'none', scale: [1, 1, 1] },
  { name: 'Super Rabbit Boy', body: 'rabbit', color: '#ff5019', accent: '#fff5c4', number: 1, livery: 'pixel', spoiler: 'none', scale: [1, 1, 1] },
  { name: 'King Viking', body: 'viking', color: '#ec177e', accent: '#ffe348', number: 2, livery: 'pixel', spoiler: 'none', scale: [1, 1, 1] },
  { name: 'Magic School Bus', body: 'bus', length: 6, color: '#ffda07', accent: '#ffd227', number: 11, livery: 'science', spoiler: 'none', scale: [1, 1, 1] },
];

// Rainbow stripes, from the roof down to the sills.
export const RAINBOW = ['#ff3b30', '#ff8a1c', '#ffd60a', '#34c759', '#1e8fff', '#5b4bff', '#b04bff'];

// ---------------------------------------------------------------- lofting
const KEYS = ['z', 'w', 'y0', 'y1', 'n'];
const cr = (p0, p1, p2, p3, t) =>
  0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (-p0 + 3 * p1 - 3 * p2 + p3) * t * t * t);
const spow = (v, e) => Math.sign(v) * Math.pow(Math.abs(v), e);

const _st = {};
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _d = new THREE.Vector3();
const _p = new THREE.Vector3(), _n = new THREE.Vector3();

// A smooth shell made of rounded-rectangle (superellipse) cross-sections that
// change along the length of the car. u runs rear (0) to front (1); phi runs
// around the section starting underneath: 0 = bottom, PI/2 = left side,
// PI = top, 3PI/2 = right side.
class Loft {
  constructor(stations) {
    this.st = stations;
    this.n = stations.length - 1;
    const N = (this.arcN = 256);
    this.arc = new Float32Array(N + 1);
    const p = new THREE.Vector3(), q = new THREE.Vector3();
    this.point(0.5, 0, q);
    let acc = 0;
    for (let i = 1; i <= N; i++) {
      this.point(0.5, (i / N) * TAU, p);
      acc += p.distanceTo(q);
      this.arc[i] = acc;
      q.copy(p);
    }
    for (let i = 0; i <= N; i++) this.arc[i] /= acc;
  }
  station(u, out) {
    const st = this.st, n = this.n;
    const f = clamp(u, 0, 1) * n;
    const i = Math.min(n - 1, Math.floor(f));
    const t = f - i;
    const p0 = st[Math.max(0, i - 1)], p1 = st[i], p2 = st[i + 1], p3 = st[Math.min(n, i + 2)];
    for (const k of KEYS) out[k] = cr(p0[k], p1[k], p2[k], p3[k], t);
    out.n = Math.max(2, out.n);
    out.w = Math.max(0.01, out.w);
    return out;
  }
  uAtZ(z) {
    let lo = 0, hi = 1;
    for (let i = 0; i < 30; i++) {
      const mid = (lo + hi) / 2;
      if (this.station(mid, _st).z < z) lo = mid;
      else hi = mid;
    }
    return (lo + hi) / 2;
  }
  // Fraction of the way around the section by surface distance (even paint).
  arcFrac(phi) {
    const f = clamp(phi / TAU, 0, 1) * this.arcN;
    const i = Math.min(this.arcN - 1, Math.floor(f));
    return lerp(this.arc[i], this.arc[i + 1], f - i);
  }
  point(u, phi, out, offset = 0) {
    const s = this.station(u, _st);
    const th = phi - Math.PI / 2;
    const e = 2 / s.n;
    const yc = (s.y0 + s.y1) / 2, h = Math.max(0.005, (s.y1 - s.y0) / 2);
    out.set(s.w * spow(Math.cos(th), e), yc + h * spow(Math.sin(th), e), s.z);
    if (offset) {
      this.normal(u, phi, _n);
      out.addScaledVector(_n, offset);
    }
    return out;
  }
  normal(u, phi, out) {
    const eu = 0.004, ep = 0.014;
    this.point(Math.min(1, u + eu), phi, _a);
    this.point(Math.max(0, u - eu), phi, _b);
    _a.sub(_b);
    this.point(u, phi + ep, _c);
    this.point(u, phi - ep, _d);
    _c.sub(_d);
    out.crossVectors(_c, _a);
    if (out.lengthSq() < 1e-12) out.set(0, 1, 0);
    return out.normalize();
  }
  geometry(nu = 60, np = 72) {
    const pos = [], nor = [], uv = [], idx = [];
    const row = np + 1;
    for (let iu = 0; iu <= nu; iu++) {
      const u = iu / nu;
      for (let ip = 0; ip <= np; ip++) {
        const phi = (ip / np) * TAU;
        this.point(u, phi, _p);
        pos.push(_p.x, _p.y, _p.z);
        this.normal(u, phi, _n);
        nor.push(_n.x, _n.y, _n.z);
        uv.push(u, ip === np ? 1 : this.arcFrac(phi));
      }
    }
    for (let iu = 0; iu < nu; iu++) {
      for (let ip = 0; ip < np; ip++) {
        const a = iu * row + ip, b = a + 1, c = a + row, d = c + 1;
        idx.push(a, b, c, b, d, c);
      }
    }
    // end caps
    for (const end of [0, 1]) {
      const base = end ? nu * row : 0;
      let cx = 0, cy = 0, cz = 0;
      for (let ip = 0; ip < np; ip++) {
        cx += pos[(base + ip) * 3]; cy += pos[(base + ip) * 3 + 1]; cz += pos[(base + ip) * 3 + 2];
      }
      const ci = pos.length / 3;
      pos.push(cx / np, cy / np, cz / np);
      nor.push(0, 0, end ? 1 : -1);
      uv.push(end, 0.5);
      for (let ip = 0; ip < np; ip++) {
        if (end) idx.push(ci, base + ip, base + ip + 1);
        else idx.push(ci, base + ip + 1, base + ip);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    return g;
  }
  // A piece of the same surface, lifted slightly, with its own 0..1 UVs.
  // uvMap(uFrac, phiFrac) -> [x, y] decides which way up the picture goes.
  patch(u0, u1, p0, p1, uvMap, { nu = 10, np = 14, offset = 0.012 } = {}) {
    const pos = [], nor = [], uv = [], idx = [];
    const row = np + 1;
    for (let iu = 0; iu <= nu; iu++) {
      for (let ip = 0; ip <= np; ip++) {
        const uf = iu / nu, pf = ip / np;
        const u = lerp(u0, u1, uf), phi = lerp(p0, p1, pf);
        this.point(u, phi, _p, offset);
        pos.push(_p.x, _p.y, _p.z);
        this.normal(u, phi, _n);
        nor.push(_n.x, _n.y, _n.z);
        const m = uvMap(uf, pf);
        uv.push(m[0], m[1]);
      }
    }
    for (let iu = 0; iu < nu; iu++) {
      for (let ip = 0; ip < np; ip++) {
        const a = iu * row + ip, b = a + 1, c = a + row, d = c + 1;
        idx.push(a, b, c, b, d, c);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    return g;
  }
}

// ---------------------------------------------------------------- bodies
// Each body is a lower shell and a cabin, lofted from cross-sections listed
// rear to front, plus where its face, glass, numbers, lights and wheels go.
// Angles are round the section (see Loft): PI/2 is the left side, PI the top.
// shield: the windshield the eyes are drawn in. sides/rear: glass. roof: the
// number on top (on the cabin or the body). doors: numbers on the sides.
// heads/tails: lamps, either on the body surface ({ z, phi } from the side) or
// at a point facing a direction ({ at, dir }, mirrored unless x is 0).
// wheels.k scales the wheels. eye: where the camera sits for the eyes view.
const HOP_HEIGHT = 0.55;
const PI = Math.PI;
const BODIES = {
  bus: busBody,
  rabbit: kartBody(false),
  viking: kartBody(true),
  // the original rounded cartoon racer
  classic: {
    body: [
      { z: -1.99, w: 0.12, y0: 0.6, y1: 0.68, n: 2.2 },
      { z: -1.975, w: 0.44, y0: 0.48, y1: 0.82, n: 2.4 },
      { z: -1.92, w: 0.72, y0: 0.38, y1: 0.93, n: 2.8 },
      { z: -1.76, w: 0.85, y0: 0.31, y1: 1.0, n: 3.2 },
      { z: -1.3, w: 0.92, y0: 0.28, y1: 1.01, n: 3.6 },
      { z: -0.5, w: 0.93, y0: 0.26, y1: 0.98, n: 3.8 },
      { z: 0.3, w: 0.93, y0: 0.26, y1: 0.94, n: 3.8 },
      { z: 0.95, w: 0.91, y0: 0.26, y1: 0.9, n: 3.5 },
      { z: 1.45, w: 0.88, y0: 0.26, y1: 0.86, n: 3.3 },
      { z: 1.8, w: 0.84, y0: 0.27, y1: 0.82, n: 3.2 },
      { z: 1.93, w: 0.78, y0: 0.29, y1: 0.79, n: 3.2 },
      { z: 1.985, w: 0.62, y0: 0.35, y1: 0.73, n: 3.0 },
      { z: 2.0, w: 0.3, y0: 0.45, y1: 0.63, n: 2.6 },
    ],
    cabin: [
      { z: -1.52, w: 0.36, y0: 0.9, y1: 0.99, n: 2.6 },
      { z: -1.22, w: 0.66, y0: 0.88, y1: 1.2, n: 3.0 },
      { z: -0.62, w: 0.75, y0: 0.86, y1: 1.44, n: 3.2 },
      { z: -0.05, w: 0.77, y0: 0.86, y1: 1.48, n: 3.2 },
      { z: 0.36, w: 0.76, y0: 0.86, y1: 1.4, n: 3.0 },
      { z: 0.78, w: 0.74, y0: 0.82, y1: 1.08, n: 2.8 },
      { z: 1.04, w: 0.66, y0: 0.8, y1: 0.9, n: 2.6 },
    ],
    res: { body: [32, 36], cabin: [20, 28] },
    shield: { z: [0.37, 1.0], phi: 1.0 },
    sides: { z: [-1.0, 0.28], phi: [1.3, 2.12] },
    rear: { z: [-1.36, -0.72], phi: 0.82 },
    roof: { on: 'cabin', z: [-0.58, 0.2], phi: 0.6 },
    doors: { z: [-0.72, 0.18], phi: [-0.62, 0.66] },
    mouth: { at: [0, 0.535, 1.9], size: [1.24, 0.42, 0.5] },
    heads: { z: 1.95, phi: 0.74, r: 0.13, shape: [1.2, 0.85, 0.3] },
    tails: { z: -1.93, phi: 0.95, r: 0.13, shape: [1.6, 0.7, 0.3] },
    exhausts: [[-0.42, 0.36, -1.93], [0.42, 0.36, -1.93]],
    wheels: { k: 1, x: 0.86, zF: 1.2, zR: -1.14, spokes: 5 },
    arches: { kind: 'round', x: 0.9 },
    spoilers: { wing: [1.32, -1.74], duck: [1.04, -1.78], fin: [1.4, -0.75] },
    eye: { y: 1.24, z: 0.62 },
  },

  // low, smooth sports car: round lamps up on the front wings, a fastback roof
  // sloping all the way down to a little ducktail
  sports: {
    body: [
      { z: -2.03, w: 0.2, y0: 0.5, y1: 0.66, n: 2.4 },
      { z: -2.0, w: 0.6, y0: 0.4, y1: 0.8, n: 2.6 },
      { z: -1.88, w: 0.84, y0: 0.32, y1: 0.86, n: 3.0 },
      { z: -1.55, w: 0.95, y0: 0.28, y1: 0.9, n: 3.2 },
      { z: -0.9, w: 0.96, y0: 0.26, y1: 0.88, n: 3.4 },
      { z: -0.2, w: 0.92, y0: 0.26, y1: 0.84, n: 3.4 },
      { z: 0.5, w: 0.9, y0: 0.26, y1: 0.8, n: 3.2 },
      { z: 1.1, w: 0.9, y0: 0.27, y1: 0.76, n: 3.0 },
      { z: 1.6, w: 0.86, y0: 0.28, y1: 0.7, n: 2.8 },
      { z: 1.88, w: 0.78, y0: 0.3, y1: 0.62, n: 2.6 },
      { z: 1.99, w: 0.6, y0: 0.34, y1: 0.56, n: 2.4 },
      { z: 2.03, w: 0.3, y0: 0.4, y1: 0.5, n: 2.2 },
    ],
    cabin: [
      { z: -1.85, w: 0.5, y0: 0.82, y1: 0.86, n: 2.6 },
      { z: -1.5, w: 0.66, y0: 0.82, y1: 0.98, n: 2.8 },
      { z: -0.9, w: 0.72, y0: 0.8, y1: 1.2, n: 3.0 },
      { z: -0.3, w: 0.74, y0: 0.8, y1: 1.33, n: 3.0 },
      { z: 0.15, w: 0.73, y0: 0.8, y1: 1.33, n: 3.0 },
      { z: 0.55, w: 0.71, y0: 0.78, y1: 1.12, n: 2.8 },
      { z: 0.9, w: 0.64, y0: 0.76, y1: 0.86, n: 2.6 },
      { z: 1.05, w: 0.5, y0: 0.74, y1: 0.76, n: 2.4 },
    ],
    res: { body: [32, 36], cabin: [24, 28] },
    shield: { z: [0.2, 1.0], phi: 1.0 },
    sides: { z: [-1.0, 0.1], phi: [1.35, 2.1] },
    rear: { z: [-1.75, -1.0], phi: 0.8 },
    roof: { on: 'cabin', z: [-0.6, 0.1], phi: 0.55 },
    doors: { z: [-0.75, 0.25], phi: [-0.55, 0.6] },
    mouth: { at: [0, 0.45, 1.96], size: [1.1, 0.3, 0.5] },
    heads: { at: [0.56, 0.64, 1.78], dir: [0.1, 0.3, 1], r: 0.15, shape: [1, 1, 0.45] },
    tails: { z: -1.92, phi: 0.95, r: 0.13, shape: [1.6, 0.7, 0.3] },
    exhausts: [[-0.3, 0.38, -1.95], [0.3, 0.38, -1.95]],
    wheels: { k: 1, x: 0.88, zF: 1.25, zR: -1.25, spokes: 5 },
    arches: { kind: 'round', x: 0.94 },
    spoilers: { wing: [1.2, -1.7], duck: [0.92, -1.86], fin: [1.25, -0.9] },
    eye: { y: 1.08, z: 0.5 },
  },

  // Short trunk, tall white cab and a squared-off nose.
  police: {
    body: [
      { z: -2.04, w: 0.76, y0: 0.46, y1: 1.0, n: 7 },
      { z: -1.96, w: 0.9, y0: 0.36, y1: 1.07, n: 7 },
      { z: -1.68, w: 0.93, y0: 0.34, y1: 1.08, n: 8 },
      { z: -1.0, w: 0.93, y0: 0.34, y1: 1.08, n: 8 },
      { z: 0, w: 0.93, y0: 0.34, y1: 1.08, n: 8 },
      { z: 0.92, w: 0.93, y0: 0.34, y1: 1.08, n: 8 },
      { z: 1.68, w: 0.93, y0: 0.34, y1: 1.07, n: 8 },
      { z: 1.96, w: 0.9, y0: 0.36, y1: 1.05, n: 7 },
      { z: 2.04, w: 0.76, y0: 0.46, y1: 0.99, n: 7 },
    ],
    res: { body: [32, 32] },
    doors: { z: [-0.49, 0.49], phi: [-0.34, 0.34], np: 2 },
    heads: { at: [0.63, 0.77, 2.035], dir: [0, 0, 1], r: 0.19, shape: [1, 1, 0.38] },
    tails: { at: [0.67, 0.77, -2.035], dir: [0, 0, -1], r: 0.14, shape: [1.2, 0.88, 0.4] },
    exhausts: [[-0.56, 0.37, -1.98]],
    wheels: { k: 1.05, x: 0.87, zF: 1.36, zR: -1.36, spokes: 5 },
    arches: { kind: 'round', x: 0.93 },
    spoilers: {},
    eye: { y: 1.52, z: 0.48 },
    extras: patrolCabin,
  },

  // tall and boxy off-roader: upright windshield, big chunky wheels under flat
  // black wheel flares, a spare wheel on the back and a bumper bar
  jeep: {
    body: [
      { z: -2.0, w: 0.5, y0: 0.5, y1: 1.0, n: 6 },
      { z: -1.97, w: 0.86, y0: 0.46, y1: 1.06, n: 7 },
      { z: -1.85, w: 0.92, y0: 0.44, y1: 1.08, n: 8 },
      { z: -0.5, w: 0.93, y0: 0.44, y1: 1.08, n: 8 },
      { z: 0.8, w: 0.93, y0: 0.44, y1: 1.08, n: 8 },
      { z: 1.8, w: 0.9, y0: 0.46, y1: 1.08, n: 8 },
      { z: 1.95, w: 0.86, y0: 0.48, y1: 1.05, n: 7 },
      { z: 2.0, w: 0.5, y0: 0.55, y1: 1.0, n: 6 },
    ],
    cabin: [
      { z: -1.95, w: 0.6, y0: 1.0, y1: 1.7, n: 6 },
      { z: -1.9, w: 0.86, y0: 1.0, y1: 1.86, n: 8 },
      { z: -1.6, w: 0.88, y0: 1.0, y1: 1.9, n: 8 },
      { z: 0.1, w: 0.88, y0: 1.0, y1: 1.9, n: 8 },
      { z: 0.5, w: 0.87, y0: 1.0, y1: 1.86, n: 8 },
      { z: 0.66, w: 0.86, y0: 1.0, y1: 1.5, n: 8 },
      { z: 0.78, w: 0.84, y0: 1.0, y1: 1.1, n: 8 },
      { z: 0.8, w: 0.6, y0: 1.0, y1: 1.02, n: 6 },
    ],
    res: { body: [24, 36], cabin: [24, 36] },
    // upright and boxy: paint the eyes on flat from the front, or the square
    // corners squash the middle and smear the eyes out sideways
    shield: { z: [0.45, 0.8], phi: 1.15, front: true },
    sides: { z: [-1.75, 0.4], phi: [1.5, 2.3] },
    rear: null,
    roof: { on: 'cabin', z: [-1.15, -0.15], phi: 0.3 },
    doors: { z: [-0.6, 0.5], phi: [-0.3, 0.34] },
    mouth: { at: [0, 0.74, 1.97], size: [1.3, 0.4, 0.4] },
    heads: { at: [0.6, 0.86, 1.98], dir: [0, 0, 1], r: 0.15, shape: [1, 1, 0.4] },
    tails: { at: [0.78, 0.86, -1.99], dir: [0, 0, -1], r: 0.1, shape: [0.9, 1.6, 0.4] },
    exhausts: [[-0.5, 0.5, -1.98]],
    wheels: { k: 1.2, x: 0.9, zF: 1.28, zR: -1.25, spokes: 5 },
    arches: { kind: 'flat', x: 0.93, dark: true },
    spoilers: { wing: [2.0, -1.6], duck: [1.95, -1.8], fin: [1.95, -0.9] },
    eye: { y: 1.58, z: 0.45 },
    extras(c, { add, S, PI }) {
      const window = add(new THREE.BoxGeometry(1.34, 0.444, 0.025), S.glassMat, c.shell, false);
      window.position.set(0, 1.479, -1.957);
      c.cabinParts.push(window);
      // spare wheel on the tailgate
      const spare = new THREE.Group();
      spare.position.set(0, 1.0, -2.13);
      spare.rotation.y = PI / 2;
      spare.scale.setScalar(1.1);
      add(S.tyre, S.tyreMat, spare);
      add(S.rimWith(5), S.alloy, spare, false);
      add(S.cap, S.chromeMat, spare, false);
      add(S.hub, c.rimMat, spare, false);
      c.shell.add(spare);
      // bumper bar
      const bar = add(new RoundedBoxGeometry(1.9, 0.14, 0.16, 2, 0.05), S.darkMat);
      bar.position.set(0, 0.5, 2.06);
    },
  },

  // big angular steel truck: a flat-sided wedge made of straight panels, a
  // light bar right across the front and the back, and no exhaust (electric)
  truck: {
    body: [
      { z: -2.16, w: 0.9, y0: 0.56, y1: 1.12, n: 10 },
      { z: -2.1, w: 0.94, y0: 0.52, y1: 1.16, n: 12 },
      { z: -0.8, w: 0.96, y0: 0.5, y1: 1.16, n: 12 },
      { z: 0.8, w: 0.96, y0: 0.5, y1: 1.15, n: 12 },
      { z: 2.0, w: 0.94, y0: 0.54, y1: 1.08, n: 12 },
      { z: 2.1, w: 0.9, y0: 0.6, y1: 1.04, n: 10 },
    ],
    cabin: [
      { z: -2.12, w: 0.92, y0: 1.0, y1: 1.18, n: 8 },
      { z: -1.0, w: 0.84, y0: 1.0, y1: 1.54, n: 8 },
      { z: 0.0, w: 0.8, y0: 1.0, y1: 1.86, n: 8 },
      { z: 0.15, w: 0.8, y0: 1.0, y1: 1.86, n: 8 },
      { z: 1.0, w: 0.86, y0: 1.0, y1: 1.5, n: 8 },
      { z: 2.06, w: 0.88, y0: 1.0, y1: 1.06, n: 8 },
    ],
    // eight points round each section, flat shaded: straight panels
    res: { body: [16, 8], cabin: [30, 8] },
    flat: true,
    shield: { z: [0.2, 1.95], phi: PI / 4, np: 2 },
    sides: { z: [-1.0, 0.95], phi: [PI / 2, (3 * PI) / 4], np: 1 },
    rear: null,
    roof: { on: 'cabin', z: [-0.9, -0.15], phi: PI / 4, np: 2 },
    doors: { z: [-0.8, 0.5], phi: [-PI / 4, PI / 4], np: 2 },
    mouth: { at: [0, 0.8, 2.08], size: [1.4, 0.36, 0.4] },
    heads: null,
    tails: null,
    exhausts: [],
    wheels: { k: 1.15, x: 0.92, zF: 1.38, zR: -1.35, spokes: 6 },
    arches: { kind: 'flat', x: 0.96, dark: true },
    spoilers: { wing: [2.0, -1.6], duck: [1.3, -2.0], fin: [1.9, -0.6] },
    eye: { y: 1.5, z: 0.55 },
    extras(c, { add, S }) {
      const front = add(new THREE.BoxGeometry(1.78, 0.04, 0.04), S.headMat, c.shell, false);
      front.position.set(0, 1.07, 2.08);
      const back = add(new THREE.BoxGeometry(1.8, 0.06, 0.04), c.tailMat, c.shell, false);
      back.position.set(0, 1.12, -2.16);
    },
  },

  // old-time race car: a long narrow cigar with the wheels out in the open,
  // a round grille for a mouth, a bubble screen for the eyes and a side exhaust
  racer: {
    body: [
      { z: -2.2, w: 0.08, y0: 0.62, y1: 0.7, n: 2 },
      { z: -2.0, w: 0.3, y0: 0.5, y1: 0.82, n: 2.2 },
      { z: -1.5, w: 0.5, y0: 0.36, y1: 0.95, n: 2.4 },
      { z: -0.6, w: 0.58, y0: 0.3, y1: 1.0, n: 2.6 },
      { z: 0.4, w: 0.56, y0: 0.3, y1: 0.95, n: 2.6 },
      { z: 1.3, w: 0.5, y0: 0.32, y1: 0.86, n: 2.5 },
      { z: 1.95, w: 0.44, y0: 0.36, y1: 0.8, n: 2.4 },
      { z: 2.12, w: 0.4, y0: 0.38, y1: 0.78, n: 2.4 },
      { z: 2.15, w: 0.3, y0: 0.42, y1: 0.74, n: 2.2 },
    ],
    cabin: [
      { z: -0.95, w: 0.2, y0: 0.9, y1: 0.98, n: 2.4 },
      { z: -0.75, w: 0.4, y0: 0.88, y1: 1.18, n: 2.6 },
      { z: -0.3, w: 0.46, y0: 0.88, y1: 1.34, n: 2.8 },
      { z: 0.15, w: 0.46, y0: 0.88, y1: 1.32, n: 2.8 },
      { z: 0.55, w: 0.42, y0: 0.88, y1: 1.12, n: 2.6 },
      { z: 0.85, w: 0.3, y0: 0.88, y1: 0.95, n: 2.4 },
    ],
    res: { body: [32, 32], cabin: [20, 24] },
    shield: { z: [0.1, 0.85], phi: 1.1 },
    sides: null,
    rear: null,
    roof: { on: 'body', z: [0.9, 1.7], phi: 0.55 },
    doors: { z: [-1.0, 0.0], phi: [-0.6, 0.6] },
    mouth: { at: [0, 0.58, 2.12], size: [0.8, 0.34, 0.4] },
    heads: null,
    tails: { at: [0, 0.66, -2.19], dir: [0, 0, -1], r: 0.08, shape: [1.3, 1, 0.4] },
    exhausts: [],
    wheels: { k: 1.12, x: 0.95, zF: 1.45, zR: -1.3, spokes: 12 },
    arches: null,
    spoilers: { wing: [1.3, -1.7], duck: [1.0, -1.9], fin: [0.9, -1.2, 0.55] },
    eye: { y: 1.12, z: 0.45 },
    extras(c, { add, S, PI, R, W }) {
      // the arms holding the wheels out
      for (const [x, z] of [[1, W.zF], [-1, W.zF], [1, W.zR], [-1, W.zR]]) {
        for (const dy of [-0.08, 0.08]) {
          const arm = add(new THREE.CylinderGeometry(0.03, 0.03, W.x - 0.4, 8).rotateZ(PI / 2), S.darkMat, c.chassis, false);
          arm.position.set(x * (W.x + 0.4) / 2, R + dy, z);
        }
      }
      // chrome ring round the grille
      const ring = add(new THREE.TorusGeometry(1, 0.1, 10, 36).scale(0.32, 0.18, 0.4), S.chromeMat, c.shell, false);
      ring.position.set(0, 0.58, 2.14);
      // side exhaust along the right
      const pipe = add(new THREE.CylinderGeometry(0.06, 0.07, 2.0, 14).rotateX(PI / 2), S.chromeMat);
      pipe.position.set(-0.62, 0.42, -0.6);
      for (let i = 0; i < 3; i++) {
        const header = add(new THREE.CylinderGeometry(0.035, 0.035, 0.36, 10).rotateZ(-0.9), S.chromeMat);
        header.position.set(-0.52, 0.52, 0.55 - i * 0.16);
      }
    },
  },
};

// Map a patch's picture straight on from the front: across = x, up = y.
function frontUVs(g) {
  g.computeBoundingBox();
  const { min, max } = g.boundingBox;
  const pos = g.attributes.position, uv = g.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    uv.setXY(i, (pos.getX(i) - min.x) / (max.x - min.x), (pos.getY(i) - min.y) / (max.y - min.y));
  }
  uv.needsUpdate = true;
}

// The geometry for one body, built the first time a car needs it.
const KITS = {};
function kit(name) {
  if (KITS[name]) return KITS[name];
  const T = BODIES[name] || BODIES.classic;
  const body = new Loft(T.body), cabin = T.cabin && new Loft(T.cabin);
  const cu = (z) => cabin.uAtZ(z), bu = (z) => body.uAtZ(z);
  const K = { T, body, cabin };
  K.bodyGeo = body.geometry(...T.res.body);
  if (cabin) {
    K.cabinGeo = cabin.geometry(...T.res.cabin);
    // windshield, seen from the front: flip both ways so the picture is upright
    const sh = T.shield;
    K.windshield = cabin.patch(cu(sh.z[0]), cu(sh.z[1]), PI - sh.phi, PI + sh.phi, (uf, pf) => [1 - pf, 1 - uf], { nu: 12, np: sh.np ?? 18, offset: 0.014 });
    if (sh.front) frontUVs(K.windshield);
    K.glass = [];
    if (T.sides) {
      const { z, phi, np } = T.sides;
      K.glass.push(cabin.patch(cu(z[0]), cu(z[1]), phi[0], phi[1], (uf, pf) => [uf, pf], { np, offset: 0.012 }));
      K.glass.push(cabin.patch(cu(z[0]), cu(z[1]), TAU - phi[1], TAU - phi[0], (uf, pf) => [uf, pf], { np, offset: 0.012 }));
    }
    if (T.rear) {
      const { z, phi } = T.rear;
      K.glass.push(cabin.patch(cu(z[0]), cu(z[1]), PI - phi, PI + phi, (uf, pf) => [pf, uf], { offset: 0.012 }));
    }
    if (K.glass.length) K.glass = mergeGeometries(K.glass);
    else K.glass = null;
  }
  if (T.roof) {
    const { on, z, phi, np } = T.roof;
    const loft = on === 'body' ? body : cabin;
    K.roofOnCabin = on !== 'body';
    K.roof = loft.patch(loft.uAtZ(z[0]), loft.uAtZ(z[1]), PI - phi, PI + phi, (uf, pf) => [pf, uf], { np, offset: 0.012 });
  }
  {
    const { z, phi, np } = T.doors;
    const left = body.patch(bu(z[0]), bu(z[1]), PI / 2 + phi[0], PI / 2 + phi[1], (uf, pf) => [1 - uf, pf], { np, offset: 0.01 });
    const right = body.patch(bu(z[0]), bu(z[1]), (3 * PI) / 2 - phi[1], (3 * PI) / 2 - phi[0], (uf, pf) => [uf, 1 - pf], { np, offset: 0.01 });
    K.doors = mergeGeometries([left, right]);
  }

  // mud splats low on the sides (and up over the wheels), drawn in the body's
  // own UVs: across = along the car, down = round the section from the top
  K.mud = (() => {
    const W = 512, H = 512;
    const c = makeCanvas(W, H), g = c.getContext('2d');
    const rnd = mulberry32(17);
    const yOf = (phi) => (1 - body.arcFrac(phi)) * H;
    for (let i = 0; i < 420; i++) {
      const left = rnd() < 0.5;
      // mostly low down; a few flung higher, more round the wheel arches
      const up = Math.pow(rnd(), 2.2);
      const phi = 0.5 + up * 1.15;
      const nearWheel = rnd() < 0.45;
      const u = nearWheel ? (rnd() < 0.5 ? 0.22 : 0.8) + (rnd() - 0.5) * 0.16 : rnd();
      const x = u * W, y = yOf(left ? phi : TAU - phi);
      const r = (2 + rnd() * 10) * (1 - up * 0.6);
      g.fillStyle = `rgba(${78 + rnd() * 30 | 0},${50 + rnd() * 20 | 0},${24 + rnd() * 12 | 0},${0.75 + rnd() * 0.25})`;
      g.beginPath();
      g.ellipse(x, y, r * (1 + rnd()), r, rnd() * Math.PI, 0, Math.PI * 2);
      g.fill();
      // a drip
      if (rnd() < 0.2) g.fillRect(x - 1.5, y, 3, (left ? -1 : 1) * -r * 2);
    }
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  })();
  return (KITS[name] = K);
}

// Shared by every car: wheels, shadow and the common materials.
let SHARED = null;
function shared() {
  if (SHARED) return SHARED;
  // wheel: chunky tyre with rounded shoulders, turned so the axle is X
  const R = 0.41, HW = 0.17;
  const prof = [
    [0.25, -HW * 0.95], [0.33, -HW], [R - 0.035, -HW], [R - 0.008, -HW * 0.72], [R, -HW * 0.35],
    [R, HW * 0.35], [R - 0.008, HW * 0.72], [R - 0.035, HW], [0.33, HW], [0.25, HW * 0.95],
  ].map((p) => new THREE.Vector2(p[0], p[1]));
  const tyre = new THREE.LatheGeometry(prof, 20).rotateZ(-PI / 2);
  // Rubber ribs, tread cuts and a fine sidewall stripe follow the lathe UVs.
  const rubber = makeCanvas(512, 128), tread = rubber.getContext('2d');
  tread.fillStyle = '#252637';
  tread.fillRect(0, 0, 512, 128);
  tread.fillStyle = '#0e1019';
  for (const y of [20, 45, 80, 105]) tread.fillRect(0, y, 512, 3);
  for (let x = 0; x < 512; x += 16) {
    tread.strokeStyle = '#10121b';
    tread.lineWidth = 3;
    tread.beginPath();
    tread.moveTo(x, 27); tread.lineTo(x + 10, 64); tread.lineTo(x, 101);
    tread.stroke();
  }
  tread.fillStyle = '#98a0af';
  for (const y of [11, 115]) tread.fillRect(0, y, 512, 1.5);
  const rubberMap = new THREE.CanvasTexture(rubber);
  rubberMap.colorSpace = THREE.SRGBColorSpace;
  const rim = new THREE.CylinderGeometry(0.27, 0.27, HW * 1.7, 24).rotateZ(-PI / 2);
  const hub = mergeGeometries([
    new THREE.CylinderGeometry(0.102, 0.118, 0.05, 12).rotateZ(-PI / 2).translate(0.16, 0, 0),
    new THREE.TorusGeometry(0.249, 0.019, 4, 20).rotateY(PI / 2).translate(0.165, 0, 0),
  ]);
  const spoke = new THREE.BoxGeometry(0.028, 0.19, 0.048).translate(0.165, 0.15, 0);
  const bolts = [new THREE.CylinderGeometry(0.05, 0.06, 0.03, 10).rotateZ(-PI / 2).translate(0.19, 0, 0)];
  for (let i = 0; i < 5; i++) {
    bolts.push(new THREE.CylinderGeometry(0.013, 0.014, 0.019, 6).rotateZ(-PI / 2).translate(0.19, 0.078, 0).rotateX(i * TAU / 5));
  }
  const cap = mergeGeometries(bolts);

  const blob = (() => {
    const c = makeCanvas(128, 128), g = c.getContext('2d');
    const gr = g.createRadialGradient(64, 64, 8, 64, 64, 64);
    gr.addColorStop(0, 'rgba(0,0,0,0.85)');
    gr.addColorStop(0.55, 'rgba(0,0,0,0.5)');
    gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, 128, 128);
    return new THREE.CanvasTexture(c);
  })();

  // the dark rim and its n spokes as one shape (one draw, not n + 1), made once for each n
  const rims = new Map();
  for (const g of [rim, spoke]) {
    const rgb = new Float32Array(g.attributes.position.count * 3);
    rgb.fill(g === rim ? 0.032 : 0.82);
    g.setAttribute('color', new THREE.BufferAttribute(rgb, 3));
  }
  const rimWith = (n) => {
    if (!rims.has(n)) {
      const parts = [rim];
      for (let k = 0; k < n; k++) parts.push(spoke.clone().rotateX((k / n) * TAU));
      rims.set(n, mergeGeometries(parts));
    }
    return rims.get(n);
  };

  const glass = makeCanvas(256, 128), ctx = glass.getContext('2d');
  const tint = ctx.createLinearGradient(0, 0, 0, 128);
  tint.addColorStop(0, '#5494bc'); tint.addColorStop(0.55, '#213957'); tint.addColorStop(1, '#101e38');
  ctx.fillStyle = tint; ctx.fillRect(0, 0, 256, 128);
  ctx.fillStyle = '#0e1726';
  for (const x of [0, 250]) ctx.fillRect(x, 0, 6, 128);
  for (const y of [0, 122]) ctx.fillRect(0, y, 256, 6);
  ctx.fillStyle = 'rgba(188,225,255,.26)';
  for (const x of [84, 126]) {
    ctx.beginPath(); ctx.moveTo(x, 6); ctx.lineTo(x + (x === 84 ? 32 : 9), 6);
    ctx.lineTo(x - (x === 84 ? 25 : 48), 122); ctx.lineTo(x - 57, 122); ctx.fill();
  }
  const glassMap = new THREE.CanvasTexture(glass);
  glassMap.colorSpace = THREE.SRGBColorSpace;
  SHARED = {
    tyre, rimWith, hub, cap, blob, R, HW,
    tyreMat: new THREE.MeshStandardMaterial({ map: rubberMap, roughness: 0.82 }),
    alloy: new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.75, roughness: 0.26 }),
    trim: new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.45, roughness: 0.29 }),
    chromeMat: new THREE.MeshStandardMaterial({ color: 0xdfe3ea, roughness: 0.18, metalness: 1 }),
    glassMat: new THREE.MeshStandardMaterial({ map: glassMap, roughness: 0.12, metalness: 0.31, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }),
    darkMat: new THREE.MeshStandardMaterial({ color: 0x1b1c22, roughness: 0.55, metalness: 0.3 }),
    headMat: new THREE.MeshStandardMaterial({ color: 0xfff3cf, emissive: 0xffe2a0, emissiveIntensity: 0.75, roughness: 0.15 }),
  };
  return SHARED;
}

// ---------------------------------------------------------------- paint
function shade(hex, k) {
  const c = new THREE.Color(hex);
  if (k < 0) c.multiplyScalar(1 + k);
  else c.lerp(new THREE.Color('#ffffff'), k);
  return '#' + c.getHexString();
}

// Rainbow stripes running nose to tail: red along the roof, then down each
// side through the colours to violet at phiLow. Even widths round the section.
function rainbowBands(g, loft, W, H, phiLow) {
  const v0 = loft.arcFrac(phiLow), v1 = loft.arcFrac(PI), N = RAINBOW.length;
  for (let i = 0; i < N; i++) {
    const a = v1 - (i / N) * (v1 - v0), b = v1 - ((i + 1) / N) * (v1 - v0);
    g.fillStyle = RAINBOW[i];
    for (const [p, q] of [[a, b], [1 - a, 1 - b]]) g.fillRect(0, (1 - Math.max(p, q)) * H - 1, W, Math.abs(p - q) * H + 2);
  }
}

// The cabin of the rainbow car, striped to match the body.
function rainbowTexture(loft) {
  const c = makeCanvas(512, 512), g = c.getContext('2d');
  g.fillStyle = RAINBOW[RAINBOW.length - 1];
  g.fillRect(0, 0, 512, 512);
  rainbowBands(g, loft, 512, 512, 1.0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

// Project the bonnet stripes onto the car's width. Interpolating arc length
// across a rounded, tapering nose makes their edges zigzag at each triangle.
// Keep the sides, mud and Isabelle's wrapping bands in the original UVs.
const hasStripes = spec => spec.livery === 'single' || spec.livery === 'twin';
const stripeV = x => 0.5 - 0.2 * x;
function stripedBody(geometry) {
  const body = geometry.clone();
  const { position, uv } = body.attributes;
  // The upper half of the shell wraps from v = 0.25 to 0.75. Leave
  // the seam on each side and a narrow margin around the projected paint.
  for (let i = 0; i < uv.count; i++) {
    if (Math.abs(uv.getY(i) - 0.5) < 0.24) uv.setY(i, stripeV(position.getX(i)));
  }
  return body;
}

function liveryTexture(spec, BODY) {
  const W = hasStripes(spec) ? 256 : 1024, H = 1024;
  const c = makeCanvas(W, H), g = c.getContext('2d');
  const yOf = (phi) => (1 - BODY.arcFrac(phi)) * H;
  const band = (pA, pB, color) => {
    const ya = yOf(pA), yb = yOf(pB);
    g.fillStyle = color;
    g.fillRect(0, Math.min(ya, yb), W, Math.abs(ya - yb));
  };
  const done = () => {
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    return t;
  };
  g.fillStyle = spec.color;
  g.fillRect(0, 0, W, H);
  if (spec.livery === 'rainbow') {
    rainbowBands(g, BODY, W, H, 0.6);
    band(0, 0.6, '#17171c');
    band(TAU - 0.6, TAU, '#17171c');
    return done();
  }
  // soft two-tone: slightly deeper colour low on the sides
  for (const [pa, pb] of [[0.6, 1.25], [TAU - 1.25, TAU - 0.6]]) band(pa, pb, shade(spec.color, -0.14));
  // underside
  band(0, 0.6, '#17171c');
  band(TAU - 0.6, TAU, '#17171c');
  if (spec.livery === 'pixel' || spec.livery === 'science') return done();
  if (spec.livery === 'patrol') {
    const from = BODY.uAtZ(-1.2), to = BODY.uAtZ(0.8);
    g.fillStyle = spec.accent;
    g.fillRect(from * W, yOf(TAU - 0.6), (to - from) * W, yOf(0.6) - yOf(TAU - 0.6));
    return done();
  }
  if (spec.livery === 'none') {
    for (const side of [1, -1]) {
      const y = yOf(PI + side * 1.96);
      g.fillStyle = spec.accent;
      g.fillRect(0, y - 3, W, 6);
      for (let i = 0; i < 4; i++) {
        const x = 174 + i * 36;
        g.beginPath(); g.moveTo(x, y); g.lineTo(x + 21, y);
        g.lineTo(x + 68, y - side * 44); g.lineTo(x + 47, y - side * 44);
        g.closePath(); g.fill();
      }
    }
    return done();
  }
  // sill stripe
  band(0.74, 0.86, spec.accent);
  band(TAU - 0.86, TAU - 0.74, spec.accent);
  // Use a straight band wherever the bonnet is wide enough for it.
  const stripe = (xa, xb, color) => {
    const halfWidth = Math.max(Math.abs(xa), Math.abs(xb));
    const st = {};
    let start = 1, end = 0;
    for (let i = 0; i <= 96; i++) {
      const u = 0.012 + (i / 96) * 0.976;
      if (BODY.station(u, st).w * 0.98 <= halfWidth) continue;
      start = Math.min(start, u);
      end = u;
    }
    if (end <= start) return;
    g.fillStyle = color;
    g.fillRect(start * W, (1 - stripeV(xb)) * H, (end - start) * W, (stripeV(xb) - stripeV(xa)) * H);
  };
  if (spec.livery === 'twin') {
    stripe(0.36, 0.335, spec.accent);
    stripe(-0.335, -0.36, spec.accent);
    stripe(0.3, 0.08, spec.accent);
    stripe(-0.08, -0.3, spec.accent);
  } else {
    stripe(0.3, -0.3, shade(spec.color, -0.32));
    stripe(0.25, -0.25, spec.accent);
  }
  return done();
}

// A shield in the same spot as the other cars' number roundels.
function shieldTexture(spec) {
  const c = makeCanvas(256, 160), g = c.getContext('2d');
  g.fillStyle = '#ffd136';
  g.lineWidth = 8;
  g.strokeStyle = spec.color;
  g.beginPath();
  g.moveTo(128, 9);
  g.quadraticCurveTo(161, 27, 197, 19);
  g.bezierCurveTo(207, 96, 179, 128, 128, 151);
  g.bezierCurveTo(77, 128, 49, 96, 59, 19);
  g.quadraticCurveTo(95, 27, 128, 9);
  g.fill();
  g.stroke();
  g.fillStyle = spec.color;
  g.textAlign = 'center';
  g.font = `900 25px ${FONT}`;
  g.fillText('POLICE', 128, 56);
  g.font = `900 66px ${FONT}`;
  g.fillText(String(spec.number), 128, 116);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function roundelTexture(spec, w = 256, h = 160) {
  const c = makeCanvas(w, h), g = c.getContext('2d');
  const r = h * 0.44;
  g.fillStyle = '#ffffff';
  g.beginPath();
  g.arc(w / 2, h / 2, r, 0, TAU);
  g.fill();
  g.lineWidth = h * 0.06;
  g.strokeStyle = '#1b1c22';
  g.stroke();
  g.fillStyle = '#1b1c22';
  g.lineWidth = h * 0.023;
  g.strokeStyle = spec.color;
  g.beginPath(); g.arc(w / 2, h / 2, r * 0.869, 0, TAU); g.stroke();
  g.font = `900 italic ${h * (String(spec.number).length > 1 ? 0.5 : 0.62)}px ${FONT}`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(String(spec.number), w / 2 - h * 0.02, h / 2 + h * 0.04);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

// ---------------------------------------------------------------- face
const BLINK_DURATION = 0.16;
const MOODS = {
  calm: { wide: 0, mouth: 'smile' },
  grin: { wide: 0.4, mouth: 'grin' },
  rev: { wide: 0, mouth: 'grin' },
  race: { wide: 0, mouth: 'smile' },
  fast: { wide: 0, mouth: 'open' },
  brake: { wide: 1, mouth: 'ooh' },
  happy: { wide: 0, mouth: 'open' },
};

function drawEyes(canvas, spec, s) {
  const g = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  const bg = g.createRadialGradient(W / 2, H * 0.6, H * 0.15, W / 2, H * 0.55, W * 0.62);
  bg.addColorStop(0, '#ffffff');
  bg.addColorStop(0.7, '#f1f4f9');
  bg.addColorStop(1, '#c3cedf');
  g.fillStyle = bg;
  g.fillRect(0, 0, W, H);
  const trim = spec.body === 'jeep' ? H * 0.078 : 0;
  if (trim) {
    g.fillStyle = spec.color;
    g.fillRect(0, 0, W, trim);
  }
  const shadow = g.createLinearGradient(0, trim, 0, trim + H * 0.12);
  shadow.addColorStop(0, '#1423413b');
  shadow.addColorStop(1, '#14234100');
  g.fillStyle = shadow;
  g.fillRect(0, trim, W, H * 0.12);

  const centerY = H * (spec.body === 'jeep' ? 0.54 : 0.52);
  const cy = centerY - s.gy * H * 0.12;
  const r = H * 0.33 * (1 + 0.1 * s.wide);
  const light = shade(spec.iris, 0.35), dark = shade(spec.iris, -0.55);
  // Compensate for the stretch of Plum's windshield, including the highlights.
  if (spec.body === 'truck') {
    g.save();
    g.translate(0, centerY);
    g.scale(1, 0.84);
    g.translate(0, -centerY);
  }
  for (const side of [-1, 1]) {
    const cx = W / 2 + side * W * 0.215 + s.gx * W * 0.07;
    const ig = g.createRadialGradient(cx, cy, r * 0.2, cx, cy, r);
    ig.addColorStop(0, light);
    ig.addColorStop(0.75, spec.iris);
    ig.addColorStop(1, dark);
    g.fillStyle = ig;
    g.beginPath(); g.arc(cx, cy, r, 0, TAU); g.fill();
    g.strokeStyle = 'rgba(255,255,255,0.26)';
    g.lineWidth = r * 0.018;
    g.beginPath();
    for (let k = 0; k < 32; k++) {
      const a = k * TAU / 32, x = Math.cos(a) * r, y = Math.sin(a) * r;
      const len = k % 2 ? 0.74 : 0.87;
      g.moveTo(cx + x * 0.5, cy + y * 0.5); g.lineTo(cx + x * len, cy + y * len);
    }
    g.stroke();
    g.fillStyle = '#0c0c12';
    g.beginPath(); g.arc(cx, cy, r * (0.5 - 0.08 * s.wide), 0, TAU); g.fill();
    g.fillStyle = '#ffffff';
    g.beginPath(); g.arc(cx - r * 0.32, cy - r * 0.36, r * 0.21, 0, TAU); g.fill();
    g.beginPath(); g.arc(cx + r * 0.3, cy + r * 0.3, r * 0.09, 0, TAU); g.fill();
  }
  if (spec.body === 'truck') g.restore();

  if (s.blink > 0) {
    const y = H * s.blink;
    const curve = y + y * 0.2 * (1 - s.blink);
    g.fillStyle = spec.color;
    g.beginPath();
    g.moveTo(0, 0);
    g.lineTo(0, y);
    g.quadraticCurveTo(W * 0.25, curve, W * 0.5, y);
    g.quadraticCurveTo(W * 0.75, curve, W, y);
    g.lineTo(W, 0);
    g.closePath();
    g.fill();
  }
}

function drawMouth(canvas, kind) {
  const g = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  g.clearRect(0, 0, W, H);
  const dark = '#2a0d14';
  g.lineCap = 'round';
  g.lineJoin = 'round';
  if (kind === 'smile') {
    g.strokeStyle = dark;
    g.lineWidth = H * 0.1;
    g.beginPath();
    g.moveTo(W * 0.24, H * 0.34);
    g.quadraticCurveTo(W * 0.5, H * 0.98, W * 0.76, H * 0.34);
    g.stroke();
    return;
  }
  if (kind === 'ooh') {
    g.fillStyle = dark;
    g.beginPath();
    g.ellipse(W / 2, H * 0.54, W * 0.11, H * 0.34, 0, 0, TAU);
    g.fill();
    g.fillStyle = '#ff6f8f';
    g.beginPath();
    g.ellipse(W / 2, H * 0.74, W * 0.07, H * 0.12, 0, 0, TAU);
    g.fill();
    return;
  }
  const open = kind === 'open';
  const top = H * 0.2, depth = open ? H * 1.25 : H * 1.0;
  const x0 = W * (open ? 0.2 : 0.23), x1 = W - x0;
  const path = () => {
    g.beginPath();
    g.moveTo(x0, top);
    g.quadraticCurveTo(W / 2, top + H * 0.1, x1, top);
    g.quadraticCurveTo(W / 2, top + depth, x0, top);
    g.closePath();
  };
  path();
  g.fillStyle = dark;
  g.fill();
  g.save();
  path();
  g.clip();
  g.fillStyle = '#ffffff'; // teeth
  g.fillRect(0, 0, W, top + H * (open ? 0.24 : 0.3));
  g.fillStyle = '#ff6f8f'; // tongue
  g.beginPath();
  g.ellipse(W / 2, H * (open ? 0.92 : 0.86), W * 0.2, H * 0.22, 0, 0, TAU);
  g.fill();
  g.restore();
  path();
  g.strokeStyle = dark;
  g.lineWidth = H * 0.06;
  g.stroke();
}

// ---------------------------------------------------------------- the car
const _m = new THREE.Matrix4();
const _v = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();

// Body fittings share a single draw and follow the suspension together.
// Paint the small parts with vertex colours so each team can have its own kit.
function fittings(spec, T, lamps) {
  const parts = [];
  const ink = '#182439', silver = '#c5d8e7', accent = spec.accent;
  const put = (g, hex) => {
    const color = new THREE.Color(hex), n = g.attributes.position.count;
    const rgb = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) color.toArray(rgb, 3 * i);
    g.setAttribute('color', new THREE.BufferAttribute(rgb, 3));
    parts.push(g);
  };
  const box = (size, at, color, angle = 0) =>
    put(new THREE.BoxGeometry(...size).rotateX(angle).translate(...at), color);
  for (const { mesh, lens } of lamps) {
    const [w, h] = lens.shape;
    // A dark gasket and a polished bezel just outside the lens.
    mesh.updateMatrix();
    for (const [r, width, z, color] of [[1.06, 0.15, 0, ink], [1, 0.068, 0.014, silver]]) {
      put(new THREE.TorusGeometry(r, width, 4, 16).scale(lens.r * w, lens.r * h, lens.r)
        .translate(0, 0, z).applyMatrix4(mesh.matrix), color);
    }
  }
  for (const [x, y, z] of T.exhausts) {
    put(new THREE.CircleGeometry(0.069, 16).rotateY(PI).translate(x, y, z - 0.151), '#080a10');
  }
  if (spec.livery === 'pixel' || spec.livery === 'science') return mergeGeometries(parts);
  const [mx, my, mz] = {
    classic: [0.93, 1.055, 0.38], sports: [0.92, 0.94, 0.28],
    police: [0.99, 1.23, 0.42], jeep: [1.02, 1.29, 0.47], truck: [1.02, 1.27, 0.8], racer: [0.63, 1.03, 0.23],
  }[spec.body];
  for (const side of [-1, 1]) {
    const x = side * mx;
    box([0.25, 0.043, 0.06], [x - side * 0.12, my - 0.05, mz], ink);
    put(new THREE.SphereGeometry(1, 12, 8).scale(0.131, 0.075, 0.076).translate(x, my, mz), spec.color);
    put(new THREE.SphereGeometry(1, 12, 6).scale(0.112, 0.059, 0.024).translate(x, my, mz - 0.051), '#83b9d8');
    if (spec.body === 'racer') {
      for (let i = 0; i < 6; i++) {
        box([0.045, 0.152, 0.035], [side * (0.542 - i * 0.006), 0.692, 0.6 + i * 0.085], ink, -0.24);
      }
    } else if (spec.body === 'police') {
      box([0.04, 0.055, 0.21], [side * 0.93, 0.95, -0.56], silver);
      box([0.048, 0.06, 1.58], [side * 0.936, 0.37, 0], silver);
    } else if (spec.body === 'jeep') {
      box([0.065, 0.075, 2.04], [side * 0.59, 1.981, -0.65], ink);
      for (const z of [-1.45, 0.15]) box([0.08, 0.17, 0.12], [side * 0.59, 1.9, z], silver);
      box([0.2, 0.07, 1.3], [side * 0.955, 0.446, 0], ink);
      box([0.035, 0.04, 1.22], [side * 1.05, 0.45, 0], silver);
    } else if (spec.body === 'truck') {
      box([0.13, 0.14, 1.51], [side * 0.95, 0.552, 0], ink);
      box([0.02, 0.026, 1.46], [side * 1.02, 0.568, 0], accent);
      for (const z of [-2.18, 2.11]) box([0.12, 0.06, 0.05], [side * 0.77, 0.69, z], '#ff9128');
    } else {
      const sport = spec.body === 'sports';
      box([0.13, 0.076, 1.4], [side * 0.88, 0.326, 0], ink);
      box([0.018, 0.023, 1.38], [side * 0.946, 0.33, 0], accent);
      for (let i = 0; i < 3; i++) {
        box([0.05, 0.034, 0.24 - i * 0.034], [side * (sport ? 0.91 : 0.93), 0.71 - i * 0.072, 0.46], ink, -0.14);
      }
    }
  }
  if (spec.body === 'police') {
    for (const z of [-2.04, 2.04]) {
      box([1.88, 0.15, 0.15], [0, 0.475, z], silver);
      box([1.72, 0.04, 0.16], [0, 0.455, z], ink);
    }
    box([0.8, 0.35, 0.035], [0, 0.755, 2.05], ink);
    for (const y of [0.61, 0.68, 0.75, 0.82, 0.89]) box([0.74, 0.027, 0.035], [0, y, 2.074], silver);
    put(new THREE.CircleGeometry(0.1, 6).translate(0, 0.75, 2.096), '#ffc228');
  } else if (spec.body === 'truck' || spec.body === 'jeep') {
    box([1.9, 0.15, 0.18], [0, 0.54, spec.body === 'truck' ? -2.16 : -2.01], ink);
    if (spec.body === 'truck') {
      box([1.86, 0.12, 0.14], [0, 0.58, 2.08], ink);
      for (let i = 0; i < 6; i++) {
        box([1.54, 0.044, 0.104], [0, 1.26 + i * 0.077, -1.92 + i * 0.222], ink, -0.32);
      }
    }
  } else if (spec.body !== 'racer') {
    const z = spec.body === 'sports' ? -1.91 : -1.88;
    box([1.26, 0.102, 0.29], [0, 0.33, z + 0.05], ink, 0.13);
    for (const x of [-0.56, -0.17, 0.17, 0.56]) box([0.035, 0.126, 0.28], [x, 0.29, z + 0.04], ink, 0.13);
    if (spec.spoiler === 'wing') {
      for (const side of [-1, 1]) box([0.015, 0.045, 0.43], [side * 0.887, 1.31, -1.74], accent, -0.27);
    }
  }
  return mergeGeometries(parts);
}

// The sun sees this layer in addition to the ordinary scene. A 120 m
// shadow map has 8 cm texels, far coarser than the paint and glass.
export const CAR_SHADOW = 1;
const depthOnly = new THREE.MeshBasicMaterial();

export class Car {
  constructor(spec, index = 0) {
    const S = shared();
    const K = kit(spec.body);
    const T = K.T;
    this.spec = spec;
    this.length = spec.length ?? CAR_L;
    this.index = index;
    this.eye = T.eye; // where the camera sits for the eyes view, before scaling
    const [sx, sy, sz] = spec.scale;
    this.root = new THREE.Group();
    this.chassis = new THREE.Group();
    this.shell = new THREE.Group();
    this.shell.scale.set(sx, sy, sz);
    this.root.add(this.chassis);
    this.chassis.add(this.shell);

    // angular bodies get flat panels and a brushed-steel sheen
    const finish = T.flat ? { flatShading: true, metalness: 0.55, roughness: 0.32 } : {};
    const paint = (opts) =>
      new THREE.MeshStandardMaterial({
        roughness: 0.22, metalness: 0.18, ...finish, ...opts,
      });
    this.paintMat = paint({ map: liveryTexture(spec, K.body) });
    this.plainMat = paint({ color: spec.color });
    const cabinMat = spec.livery === 'rainbow' ? paint({ map: rainbowTexture(K.cabin) }) : this.plainMat;
    const add = (geo, mat, parent = this.shell, shadow = true) => {
      const m = new THREE.Mesh(geo, mat);
      m.castShadow = shadow;
      parent.add(m);
      return m;
    };
    const striped = hasStripes(spec);
    if (striped) K.striped ??= stripedBody(K.bodyGeo);
    const bodyMesh = add(striped ? K.striped : K.bodyGeo, this.paintMat);
    this.cabinParts = [];
    // mud from the mud pits: fades in on a splat, wears off as you drive
    this.mudMat = new THREE.MeshStandardMaterial({
      map: K.mud, transparent: true, opacity: 0, roughness: 0.7, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
    });
    this.mudMesh = add(K.bodyGeo, this.mudMat, this.shell, false);
    this.mudMesh.visible = false;

    // --- face
    if (K.cabinGeo) {
      const cabinMesh = add(K.cabinGeo, cabinMat);
      this.eyeCanvas = makeCanvas(256, 144);
      this.eyeTex = new THREE.CanvasTexture(this.eyeCanvas);
      this.eyeTex.colorSpace = THREE.SRGBColorSpace;
      this.eyeTex.generateMipmaps = false;
      this.eyeTex.minFilter = THREE.LinearFilter;
      const windshieldMesh = add(K.windshield, new THREE.MeshStandardMaterial({
        map: this.eyeTex, emissive: 0xffffff, emissiveMap: this.eyeTex, emissiveIntensity: 0.14,
        roughness: 0.12,
        polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
      }), this.shell, false);
      this.mouthCanvas = makeCanvas(256, 112);
      this.mouthTex = new THREE.CanvasTexture(this.mouthCanvas);
      this.mouthTex.colorSpace = THREE.SRGBColorSpace;
      bodyMesh.updateMatrixWorld(true);
      const mouthGeo = new DecalGeometry(bodyMesh, new THREE.Vector3(...T.mouth.at), new THREE.Euler(0, 0, 0), new THREE.Vector3(...T.mouth.size));
      add(mouthGeo, new THREE.MeshStandardMaterial({
        map: this.mouthTex, transparent: true, roughness: 0.5, depthWrite: false,
        polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
      }), this.shell, false);

      this.cabinParts.push(cabinMesh, windshieldMesh);
      if (K.glass) this.cabinParts.push(add(K.glass, S.glassMat, this.shell, false));
    }

    // --- numbers and door art
    const roundel = spec.livery === 'science' ? scienceDecals()
      : spec.livery === 'patrol' ? shieldTexture(spec) : roundelTexture(spec);
    const decalMat = new THREE.MeshStandardMaterial({
      map: roundel, transparent: true, roughness: 0.4, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    });
    add(K.doors, decalMat, this.shell, false);
    if (K.roof) {
      const roof = add(K.roof, decalMat, this.shell, false);
      if (K.roofOnCabin) this.cabinParts.push(roof);
    }

    // A personalised plate in the chase camera, tucked under the tail lamps.
    const plateAt = { police: [0.75, -2.045], classic: [0.62, -1.998], sports: [0.574, -2.038], truck: [0.847, -2.168] }[spec.body];
    if (plateAt) {
      const c = makeCanvas(256, 80), g = c.getContext('2d');
      g.fillStyle = '#141c32'; g.fillRect(0, 0, 256, 80);
      g.strokeStyle = spec.color; g.lineWidth = 5; g.strokeRect(6, 6, 244, 68);
      g.fillStyle = '#fff9da'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.font = `900 48px ${FONT}`;
      g.fillText(spec.name.toUpperCase(), 128, 43, 207);
      const map = new THREE.CanvasTexture(c);
      map.colorSpace = THREE.SRGBColorSpace;
      const plate = add(new THREE.BoxGeometry(0.46, 0.144, 0.052), new THREE.MeshStandardMaterial({ map }), this.shell, false);
      plate.position.set(0, ...plateAt);
    }

    // --- lights
    const PI = Math.PI;
    const Z = new THREE.Vector3(0, 0, 1);
    const lenses = [];
    const lamps = (L, mat) => {
      if (!L) return;
      const geo = new THREE.SphereGeometry(L.r, 12, 8).scale(...L.shape);
      if (L.at) {
        // at a point, facing a direction; mirrored to the other side
        const [x, y, z] = L.at;
        for (const side of x ? [1, -1] : [1]) {
          const m = add(geo, mat, this.shell, false);
        lenses.push({ mesh: m, lens: L });
          m.position.set(x * side, y, z);
          m.quaternion.setFromUnitVectors(Z, _v.set(L.dir[0] * side, L.dir[1], L.dir[2]).normalize());
        }
        return;
      }
      // on the body surface, both sides
      const u = K.body.uAtZ(L.z);
      for (const phi of [PI / 2 + L.phi, (3 * PI) / 2 - L.phi]) {
        const m = add(geo, mat, this.shell, false);
        lenses.push({ mesh: m, lens: L });
        K.body.point(u, phi, m.position);
        K.body.normal(u, phi, _v);
        m.quaternion.setFromUnitVectors(Z, _v);
      }
    };
    lamps(T.heads, S.headMat);
    this.tailMat = new THREE.MeshStandardMaterial({ color: 0x8a0d0d, emissive: 0xff1a10, emissiveIntensity: 0.7, roughness: 0.3 });
    lamps(T.tails, this.tailMat);
    add(fittings(spec, T, lenses), S.trim, this.shell, false);

    // --- spoiler / fin, placed to suit the body
    const spot = T.spoilers[spec.spoiler];
    if (spec.spoiler === 'wing') {
      const [y, z] = spot;
      const wing = add(new RoundedBoxGeometry(1.74, 0.07, 0.44, 1, 0.03), this.plainMat);
      wing.position.set(0, y, z);
      wing.rotation.x = -0.14;
      for (const x of [-0.86, 0.86]) {
        const plate = add(new RoundedBoxGeometry(0.05, 0.3, 0.5, 1, 0.02), S.darkMat);
        plate.position.set(x, y - 0.02, z);
      }
      for (const x of [-0.5, 0.5]) {
        const strut = add(new THREE.BoxGeometry(0.07, 0.36, 0.14), S.darkMat);
        strut.position.set(x, y - 0.19, z + 0.04);
      }
    } else if (spec.spoiler === 'duck') {
      const lip = add(new RoundedBoxGeometry(1.5, 0.1, 0.34, 1, 0.045), this.plainMat);
      lip.position.set(0, spot[0], spot[1]);
      lip.rotation.x = -0.5;
    } else if (spec.spoiler === 'fin') {
      const [y, z, tall = 1] = spot;
      const sh = new THREE.Shape();
      sh.moveTo(-0.55, 0);
      sh.quadraticCurveTo(-0.45, 0.42, -0.62, 0.5);
      sh.quadraticCurveTo(0.0, 0.42, 0.5, 0);
      sh.closePath();
      const fin = add(new THREE.ExtrudeGeometry(sh, { depth: 0.05, bevelEnabled: true, bevelSize: 0.02, bevelThickness: 0.02, bevelSegments: 2 }), this.plainMat);
      fin.rotation.y = -PI / 2;
      fin.scale.y = tall;
      fin.position.set(0.025, y, z);
    }
    // exhausts
    for (const [x, y, z] of T.exhausts) {
      const pipe = add(new THREE.CylinderGeometry(0.075, 0.085, 0.3, 14).rotateX(PI / 2), S.chromeMat);
      pipe.position.set(x, y, z);
    }

    // --- wheels and arches
    this.rimMat = new THREE.MeshStandardMaterial({ color: spec.accent === '#22232c' ? 0xdfe3ea : spec.accent, roughness: 0.25, metalness: 0.75 });
    this.wheels = [];
    const W = T.wheels, wk = W.k;
    this.R = S.R * wk; // wheel radius
    const A = T.arches;
    // round arches, or flat-topped flares made of three straight panels
    const arch = A && (A.kind === 'flat'
      ? new THREE.TorusGeometry(S.R + 0.08, 0.07, 4, 3, PI).rotateY(PI / 2).scale(1.6 * wk, wk, wk)
      : new THREE.TorusGeometry(S.R + 0.06, 0.055, 6, 16, PI).rotateY(PI / 2).scale(1.5 * wk, wk, wk));
    const wx = W.x * sx, wzF = W.zF * sz, wzR = W.zR * sz;
    for (const [x, z, front] of [[wx, wzF, true], [-wx, wzF, true], [wx, wzR, false], [-wx, wzR, false]]) {
      const pivot = new THREE.Group();
      pivot.position.set(x, this.R, z);
      const spin = new THREE.Group();
      const flip = new THREE.Group();
      if (x < 0) flip.rotation.y = PI;
      flip.scale.setScalar(wk);
      pivot.add(spin);
      spin.add(flip);
      add(S.tyre, S.tyreMat, flip);
      add(S.rimWith(W.spokes), S.alloy, flip, false);
      add(S.hub, this.rimMat, flip, false);
      add(S.cap, S.chromeMat, flip, false);
      this.root.add(pivot);
      flip.updateMatrix();
      for (const part of flip.children) part.layers.set(OFF);
      this.wheels.push({ pivot, spin, flip, front, home: pivot.position.clone() });
      if (!arch) continue;
      const a = add(arch, A.dark ? S.darkMat : this.plainMat, this.chassis);
      a.position.set(Math.sign(x) * A.x * sx, this.R - 0.02, z);
    }
    // The crew still removes and clones individual wheels. Draw the fitted
    // ones together, including their steering, spin and the jack animation.
    const transforms = new THREE.InstancedBufferAttribute(new Float32Array(4 * 16), 16);
    transforms.setUsage(THREE.DynamicDrawUsage);
    // Enclose the farthest axle at rest and mid-hop, plus the whole
    // tyre in any steering or spin orientation.
    const halfHop = HOP_HEIGHT / 2;
    const wheelReach = Math.hypot(wx, Math.max(Math.abs(wzF), Math.abs(wzR)), halfHop)
      + Math.hypot(this.R, S.HW * wk);
    this.fitted = this.wheels[0].flip.children.map(part => {
      const copies = new THREE.InstancedMesh(part.geometry, part.material, 0);
      copies.castShadow = part.castShadow;
      copies.instanceMatrix = transforms;
      copies.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, this.R + halfHop, 0), wheelReach);
      this.root.add(copies);
      return copies;
    });
    this._fitWheels();
    // anything special to this body (spare wheel, light bars, side exhaust)
    if (T.extras) T.extras(this, { add, S, PI, roundel, R: this.R, W: { x: wx, zF: wzF, zR: wzR } });

    // --- soft contact shadow
    const blob = new THREE.Mesh(
      new THREE.PlaneGeometry(2.9 * sx, 5.0 * sz + (this.length - CAR_L)).rotateX(-PI / 2),
      new THREE.MeshBasicMaterial({ map: S.blob, transparent: true, opacity: 0.55, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6 })
    );
    blob.position.y = 0.035;
    blob.renderOrder = 1;
    this.root.add(blob);
    this.blob = blob;

    // --- animation state
    this.spinAngle = 0;
    this.pitch = 0;
    this.roll = 0;
    this.stretch = 0;
    this.hopT = -1;
    this.bumpT = -1;
    this.phase = index * 1.618;
    this.mood = 'calm';
    this.cockpit = false; // cabin hidden, camera in the windshield
    this.face = { gx: 0, gy: 0, wide: 0, blink: 0 };
    this.blinkAt = 1 + Math.random() * 3;
    this.blink = 0;
    this.glanceAt = 0;
    this.glance = { x: 0, y: 0 };
    this.lastEyeKey = '';
    this.lastMouth = '';
    this.eyeClock = 0;
    if (this.eyeTex) this._drawFace(true);
  }

  // Build once before placing the car. The entire chassis moves as one,
  // including the wing, arches and exhausts. The wheels move independently.
  bakeShadow() {
    const kitForCar = kit(this.spec.body);
    const positions = [], indices = [], point = new THREE.Vector3();
    this.chassis.updateMatrixWorld(true);
    this.chassis.traverse(part => {
      if (!part.isMesh || !part.castShadow) return;
      part.castShadow = false;
      let g = part.geometry;
      if (part.material === this.paintMat) g = kitForCar.body.geometry(12, 16);
      if (g === kitForCar.cabinGeo) g = kitForCar.cabin.geometry(10, 16);
      const start = positions.length / 3, p = g.attributes.position;
      for (let i = 0; i < p.count; i++) {
        point.fromBufferAttribute(p, i).applyMatrix4(part.matrixWorld);
        positions.push(point.x, point.y, point.z);
      }
      const count = g.index ? g.index.count : p.count;
      for (let i = 0; i < count; i++) indices.push(start + (g.index ? g.index.getX(i) : i));
    });
    const proxy = new THREE.BufferGeometry();
    proxy.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    proxy.setIndex(indices);
    const hull = new THREE.Mesh(proxy, depthOnly);
    hull.layers.set(CAR_SHADOW);
    hull.castShadow = true;
    this.chassis.add(hull);

    this.drawCockpit = batchPanels(this);
  }

  // Sit the car on the track frame, `lateral` metres left of the centre line.
  // y lifts it (ramp, jump), yaw turns the nose left, pitch lifts the nose.
  // ground is the height of the surface under it (the ramp), for the shadow.
  place(f, lateral, y = 0, yaw = 0, pitch = 0, ground = 0) {
    _m.makeBasis(f.side, f.up, f.tan);
    this.root.quaternion.setFromRotationMatrix(_m);
    if (yaw || pitch) this.root.quaternion.multiply(_q.setFromEuler(_e.set(-pitch, yaw, 0, 'YXZ')));
    this.root.position.copy(f.pos).addScaledVector(f.side, lateral);
    this.root.position.y += y;
    // the shadow stays on the ground and fades as the car flies higher
    const lift = Math.max(0, y - ground);
    this.blob.position.y = 0.035 - lift;
    this.blob.material.opacity = 0.55 / (1 + lift * 0.8);
  }

  // 0 = clean, 1 = covered in mud
  setMud(k) {
    this.mudMat.opacity = Math.min(1, k);
    this.mudMesh.visible = k > 0.01;
  }

  // squash on landing
  land() {
    this.hopT = 0.5;
  }

  hop() {
    this.hopT = 0;
  }

  // snappy speed-bump jolt when rolling over a fallen branch
  bump() {
    this.bumpT = 0;
  }

  setMood(m) {
    this.mood = MOODS[m] ? m : 'calm';
  }

  // d: { v, a, latAcc, curv, rev, braking, camPos, lookAt (optional world point) }
  update(dt, t, d) {
    if (this.beacon) this.beacon.value = Math.sin(t * TAU * 1.5);
    // wheels
    this.spinAngle += (d.v * dt) / this.R;
    const steer = clamp(d.curv * 10 + (d.steer || 0), -0.42, 0.42);
    for (const w of this.wheels) {
      w.spin.rotation.x = this.spinAngle;
      if (w.front) w.pivot.rotation.y = steer;
    }
    // body: squat under power, dive on the brakes, lean in the bends
    const sf = clamp(d.v / 62, 0, 1);
    this.pitch = damp(this.pitch, clamp(-d.a * 0.0042, -0.06, 0.075), 7, dt);
    this.roll = damp(this.roll, clamp(d.latAcc * 0.0034, -0.085, 0.085), 6, dt);
    this.stretch = damp(this.stretch, clamp(d.a / 16, -1, 1) * 0.035, 8, dt);
    const ph = this.phase;
    let heave = Math.sin(t * 11 + ph) * 0.01 * sf + Math.sin(t * 17.3 + ph * 2) * 0.007 * sf;
    let pitch = this.pitch, roll = this.roll;
    const rev = d.rev || 0;
    if (rev > 0.01) {
      heave += Math.sin(t * 54 + ph) * 0.012 * rev + rev * 0.015;
      roll += Math.sin(t * 37 + ph * 3) * 0.016 * rev;
      pitch += -0.035 * rev + Math.sin(t * 29 + ph) * 0.006 * rev;
    }
    let hopY = 0, squash = 0;
    if (this.hopT >= 0) {
      this.hopT += dt;
      const k = this.hopT / 0.5;
      if (k < 1) {
        hopY = Math.sin(k * Math.PI) * HOP_HEIGHT;
        pitch -= Math.sin(k * Math.PI) * 0.12;
      } else if (k < 1.5) {
        squash = Math.sin((k - 1) * 2 * Math.PI) * 0.09;
      } else this.hopT = -1;
    }
    if (this.bumpT >= 0) {
      this.bumpT += dt;
      const k = this.bumpT / 0.38;
      if (k < 1) {
        // front axle kicks nose up, rear axle kicks tail up, then settles
        hopY += Math.sin(k * Math.PI) * 0.34;
        // seen from inside (eyes view) the nose stays level: kicked up, the bonnet comes right up to the camera
        if (!this.cockpit) pitch -= Math.sin(k * Math.PI * 2) * 0.14 * (1 - k * 0.4);
        roll += Math.sin(k * Math.PI * 3) * 0.06 * (1 - k);
        squash += Math.max(0, -Math.sin(k * Math.PI * 2)) * 0.06;
      } else this.bumpT = -1;
    }
    this.chassis.position.y = heave + hopY;
    this.lift = hopY; // how high the body has hopped (the eyes-view camera rides it)
    this.chassis.rotation.set(pitch, 0, roll);
    this.chassis.scale.set(1 + squash * 0.5, 1 - this.stretch * 0.6 - squash, 1 + this.stretch);
    this.root.position.y += 0; // wheels stay planted; only the chassis moves
    for (const w of this.wheels) w.pivot.position.y = this.R + hopY;

    this._fitWheels();
    this.tailMat.emissiveIntensity = damp(this.tailMat.emissiveIntensity, d.braking ? 7 : 0.7, 14, dt);

    if (this.eyeTex) this._updateFace(dt, t, d);
  }

  // The four parts use the same wheel-local origin and the same buffer.
  _fitWheels() {
    const tyres = this.fitted[0];
    let n = 0;
    for (const { pivot, spin, flip } of this.wheels) {
      if (!pivot.visible) continue;
      pivot.updateMatrix();
      spin.updateMatrix();
      tyres.setMatrixAt(n++, _m.multiplyMatrices(pivot.matrix, spin.matrix).multiply(flip.matrix));
    }
    tyres.instanceMatrix.needsUpdate = true;
    for (const mesh of this.fitted) {
      mesh.count = n;
      mesh.visible = n > 0;
    }
  }

  _updateFace(dt, t, d) {
    if (this.cockpit) return; // the face is hidden while the camera sits behind it
    const mood = MOODS[this.mood];
    const f = this.face;
    // where is the camera, in the car's own frame?
    let gx = 0, gy = 0, facingCam = false, offScreen = false;
    if (d.camPos) {
      _q.copy(this.root.quaternion).invert();
      _v.copy(d.camPos).sub(this.root.position);
      // a car well behind the camera (every car chasing the player) cannot be on screen
      offScreen = !!d.camDir && _v.dot(d.camDir) > 3;
      _v.applyQuaternion(_q);
      const dist = Math.max(1, _v.length());
      facingCam = _v.z > 0.5 && dist < 60;
      if (facingCam) {
        gx = clamp((_v.x / dist) * 1.7, -1, 1);
        gy = clamp(((_v.y - 1.2) / dist) * 1.7, -0.8, 0.8);
      }
    }
    // idle glances and following the road
    if (t > this.glanceAt) {
      this.glanceAt = t + 0.7 + Math.random() * 2.2;
      const far = Math.random() < 0.35;
      this.glance.x = far ? (Math.random() - 0.5) * 1.6 : (Math.random() - 0.5) * 0.3;
      this.glance.y = far ? (Math.random() - 0.5) * 0.5 : 0;
    }
    if (!facingCam) {
      gx = clamp(d.curv * 90, -0.8, 0.8) + this.glance.x * 0.5;
      gy = 0.1 + this.glance.y * 0.5;
    } else {
      gx = clamp(gx + this.glance.x * 0.25, -1, 1);
      gy += this.glance.y * 0.3;
    }
    f.gx = damp(f.gx, gx, 12, dt);
    f.gy = damp(f.gy, gy, 12, dt);
    f.wide = damp(f.wide, mood.wide, 9, dt);
    // blinking
    if (t > this.blinkAt) {
      this.blinkAt = t + 1.6 + Math.random() * 3.6;
      this.blink = BLINK_DURATION;
    }
    this.blink = Math.max(0, this.blink - dt);
    this.eyeClock += dt;
    // Distant faces refresh slower than a blink. Sample them with open eyes,
    // and finish a blink already on screen if the camera pulls away.
    const refresh = this.blink === 0 && (this.eyeClock > 0.5 || f.blink > 0);
    if (!offScreen && (facingCam || refresh)) this._drawFace(false);
  }

  _drawFace(force) {
    const f = this.face;
    const q = (v, n) => Math.round(v * n);
    const blink = this.blink > 0 ? Math.sin(Math.PI * this.blink / BLINK_DURATION) : 0;
    const key = [q(f.gx, 24), q(f.gy, 20), q(f.wide, 6), q(blink, 14)].join(',');
    if (force || (f.blink > 0 && blink === 0) || (key !== this.lastEyeKey && this.eyeClock > 1 / 30)) {
      f.blink = blink;
      this.lastEyeKey = key;
      this.eyeClock = 0;
      drawEyes(this.eyeCanvas, this.spec, f);
      this.eyeTex.needsUpdate = true;
    }
    const mouth = MOODS[this.mood].mouth;
    if (force || mouth !== this.lastMouth) {
      this.lastMouth = mouth;
      drawMouth(this.mouthCanvas, mouth);
      this.mouthTex.needsUpdate = true;
    }
  }

  // Seeing the race through this car's eyes: hide the cabin so the camera
  // can sit where the eyes are, with the hood stretching out in front.
  setCockpit(on) {
    this.cockpit = on;
    if (this.drawCockpit) this.drawCockpit(on);
    else for (const m of this.cabinParts) m.visible = !on;
  }

  // World position of a point given in the car's own coordinates.
  worldPoint(x, y, z, out) {
    return out.set(x, y, z).applyQuaternion(this.root.quaternion).add(this.root.position);
  }
}

// Cars keep their own four-wheel transforms for steering and the pit crew.
// Submit the fitted wheels together across the field. Only the spoke shapes
// need separate groups. Each hub keeps its car's colour.
export function batchWheels(cars) {
  const group = new THREE.Group(), shapes = new Map();
  const copies = (geometry, material) => {
    const mesh = new THREE.InstancedMesh(geometry, material, cars.length * 4);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false; // select whole cars below before uploading
    group.add(mesh);
    return mesh;
  };
  const parts = cars.map(car => car.fitted.map(source => {
    source.removeFromParent();
    const { geometry, material } = source;
    if (!shapes.has(geometry)) {
      const hub = material === car.rimMat;
      const mesh = copies(geometry, hub ? material.clone() : material);
      if (hub) {
        mesh.material.color.set(0xffffff);
        mesh.setColorAt(0, material.color);
      }
      shapes.set(geometry, mesh);
    }
    return shapes.get(geometry);
  }));
  // An off-camera wheel can still shade the road. Keep all its transforms
  // in a separate shadow draw. The bevel is smaller than a shadow texel.
  const tyre = new THREE.CylinderGeometry(0.41, 0.41, 0.34, 12).rotateZ(-PI / 2);
  const shadow = copies(tyre, depthOnly);
  shadow.layers.set(CAR_SHADOW);
  shadow.castShadow = true;
  const bounds = new THREE.Sphere(), matrix = new THREE.Matrix4();
  function update(frustum) {
    for (const mesh of group.children) mesh.count = 0;
    for (let k = 0; k < cars.length; k++) {
      const car = cars[k], fitted = car.fitted[0];
      if (!car.root.visible || !fitted.count) continue;
      car.root.updateWorldMatrix(true, false);
      const visible = frustum.intersectsSphere(bounds.copy(fitted.boundingSphere).applyMatrix4(car.root.matrixWorld));
      for (let i = 0; i < fitted.count; i++) {
        fitted.getMatrixAt(i, matrix);
        matrix.premultiply(car.root.matrixWorld);
        shadow.setMatrixAt(shadow.count++, matrix);
        if (!visible) continue;
        for (const mesh of parts[k]) {
          if (mesh.instanceColor) mesh.setColorAt(mesh.count, car.rimMat.color);
          mesh.setMatrixAt(mesh.count++, matrix);
        }
      }
    }
    for (const mesh of group.children) {
      mesh.visible = mesh.count > 0;
      if (!mesh.visible) continue;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }
  return { group, update };
}
