// The fun bits beside and across the road: the foam-brick wall cars burst
// through, and the pit lane with its garages and crews who change the wheels
// in the 3-lap race.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Batch } from './batch.js';
import { CAR_L, LANE_COUNT, ROAD_HALF, WALL_T, BRANCH_FALL_TIME } from './course.js';
import { makeCanvas, mulberry32, clamp, lerp, smoothstep, TAU } from './util.js';
import { Track } from './track.js';
import { Figure, POSES, mixPose, runPose, crewMaterials } from './people.js';
import { SERVICE, GO_LEAD, LANE_FROM, LANE_TO, BOX_LAT, FAST_LAT, BOX_GAP, PitLane } from './pitlane.js';

const FONT = '"Arial Rounded MT Bold", "Avenir Next", "Helvetica Neue", Arial, sans-serif';
const GRAV = 24;

function signTexture(text, bg, fg, edge, w = 1024, h = 256) {
  const c = makeCanvas(w, h), g = c.getContext('2d');
  g.fillStyle = bg;
  g.fillRect(0, 0, w, h);
  g.strokeStyle = edge;
  g.lineWidth = h * 0.09;
  g.strokeRect(h * 0.06, h * 0.06, w - h * 0.12, h - h * 0.12);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  let size = h * 0.66;
  g.font = `900 ${size}px ${FONT}`;
  while (g.measureText(text).width > w * 0.86) g.font = `900 ${(size -= 4)}px ${FONT}`;
  g.lineJoin = 'round';
  g.lineWidth = size * 0.12;
  g.strokeStyle = edge;
  g.strokeText(text, w / 2, h * 0.54);
  g.fillStyle = fg;
  g.fillText(text, w / 2, h * 0.54);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

// A frame (pos, side = left, up, tan = forward) at lap distance s, as a matrix.
function frameMatrix(track, s, lat = 0) {
  const f = track.sample(s, Track.frame());
  const m = new THREE.Matrix4().makeBasis(f.side, new THREE.Vector3(0, 1, 0), f.tan.clone().setY(0).normalize());
  m.setPosition(f.pos.clone().addScaledVector(f.side, lat));
  return m;
}

// ------------------------------------------------------------------ foam wall
// Big soft bricks right across the road. A car bursts the ones in front of it
// (they tumble away and bounce), and they pop back up a couple of seconds later.
const COLS = 8, ROWS = 4, BRICK_H = 0.82;
const BRICK_COLORS = ['#ff5a4f', '#ffd21f', '#2f8cff', '#39c24f', '#ff7a1a', '#c86bff'];

export class FoamWall {
  constructor(track, wall) {
    this.group = new THREE.Group();
    this.basis = frameMatrix(track, wall.s);
    const span = (ROAD_HALF + 0.5) * 2;
    const bw = span / COLS;
    const geo = new RoundedBoxGeometry(bw * 0.97, BRICK_H * 0.95, WALL_T, 1, 0.12);
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.7 });
    this.mesh = new THREE.InstancedMesh(geo, mat, COLS * ROWS + ROWS);
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.bricks = [];
    const rnd = mulberry32(7);
    const c = new THREE.Color();
    // running bond: every other row is shifted half a brick; the row ends get
    // a half-width brick squeezed in (scaled), so the edges stay straight
    for (let r = 0; r < ROWS; r++) {
      const shift = r % 2 ? bw / 2 : 0;
      const n = r % 2 ? COLS + 1 : COLS;
      for (let k = 0; k < n; k++) {
        let lat = -span / 2 + bw / 2 + k * bw - shift;
        let sx = 1;
        if (r % 2 && (k === 0 || k === n - 1)) {
          sx = 0.5;
          lat = k === 0 ? -span / 2 + bw / 4 : span / 2 - bw / 4;
        }
        const b = {
          rest: new THREE.Vector3(lat, BRICK_H * (r + 0.5), 0),
          pos: new THREE.Vector3(lat, BRICK_H * (r + 0.5), 0),
          vel: new THREE.Vector3(),
          rot: new THREE.Euler(),
          spin: new THREE.Vector3(),
          sx, state: 'rest', t: 0,
        };
        this.mesh.setColorAt(this.bricks.length, c.set(BRICK_COLORS[(r * 3 + k + Math.floor(rnd() * 2)) % BRICK_COLORS.length]));
        this.bricks.push(b);
      }
    }
    this.mesh.count = this.bricks.length;
    this.group.add(this.mesh);

    // striped posts at each side and a sign over the top
    const postMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5, map: stripeTexture() });
    const H = BRICK_H * ROWS;
    for (const sx of [-1, 1]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.34, H + 2.6, 16), postMat);
      post.position.set(sx * (span / 2 + 0.55), (H + 2.6) / 2, 0);
      post.applyMatrix4(this.basis);
      this.group.add(post);
    }
    const tex = signTexture('CRASH WALL!', '#ffd21f', '#e2362b', '#1a1220');
    const signMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.5, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.2 });
    const edgeMat = new THREE.MeshStandardMaterial({ color: 0x1a1220, roughness: 0.6 });
    const board = new THREE.BoxGeometry(span + 1.6, 1.5, 0.3);
    board.clearGroups();
    board.addGroup(0, 24, 0);
    board.addGroup(24, 12, 1);
    const sign = new THREE.Mesh(board, [edgeMat, signMat]);
    sign.position.set(0, H + 2.0, 0);
    sign.castShadow = true;
    sign.applyMatrix4(this.basis);
    this.group.add(sign);

    this.active = 0;
    this._m = new THREE.Matrix4();
    this._q = new THREE.Quaternion();
    this._s = new THREE.Vector3();
    this._p = new THREE.Vector3();
    this.update(0, true);
    this.mesh.computeBoundingSphere();
  }

  // A car going at v m/s bursts through at lateral offset lat. Returns how
  // many bricks it knocked flying.
  hit(lat, v) {
    let n = 0;
    for (const b of this.bricks) {
      if (b.state === 'fly' || Math.abs(b.rest.x - lat) > 1.75) continue;
      const away = Math.sign(b.rest.x - lat) || (Math.random() < 0.5 ? -1 : 1);
      b.state = 'fly';
      b.t = 0;
      b.pos.copy(b.rest);
      // about the car's own speed, so they tumble along beside it for a moment
      b.vel.set(away * (3 + Math.random() * 6), 4 + Math.random() * 5 + b.rest.y * 0.8, v * (0.8 + Math.random() * 0.35));
      b.spin.set((Math.random() - 0.5) * 12, (Math.random() - 0.5) * 8, (Math.random() - 0.5) * 12);
      n++;
    }
    this.active += n;
    return n;
  }

  update(dt, force = false) {
    if (!this.active && !force) return;
    let busy = 0;
    this.bricks.forEach((b, i) => {
      if (b.state === 'fly') {
        b.t += dt;
        b.vel.y -= GRAV * dt;
        b.pos.addScaledVector(b.vel, dt);
        b.rot.x += b.spin.x * dt; b.rot.y += b.spin.y * dt; b.rot.z += b.spin.z * dt;
        const floor = BRICK_H * 0.47;
        if (b.pos.y < floor) {
          b.pos.y = floor;
          b.vel.y = Math.abs(b.vel.y) * 0.35;
          b.vel.x *= 0.55; b.vel.z *= 0.55;
          b.spin.multiplyScalar(0.5);
          if (b.vel.y < 1) { b.vel.y = 0; b.rot.x = Math.round(b.rot.x / (Math.PI / 2)) * (Math.PI / 2); b.rot.z = Math.round(b.rot.z / (Math.PI / 2)) * (Math.PI / 2); }
        }
        if (b.t > 2.4) { b.state = 'grow'; b.t = 0; b.pos.copy(b.rest); b.rot.set(0, 0, 0); }
      } else if (b.state === 'grow') {
        b.t += dt;
        if (b.t > 0.4) b.state = 'rest';
      }
      if (b.state !== 'rest') busy++;
      // fallen bricks shrink away, then pop back up in the wall with a little overshoot
      let k = 1;
      if (b.state === 'fly') k = 1 - smoothstep(2.0, 2.4, b.t);
      else if (b.state === 'grow') {
        const x = Math.min(1, b.t / 0.4) - 1;
        k = 1 + 2.7 * x * x * x + 1.7 * x * x;
      }
      k = Math.max(0.001, k);
      this._p.copy(b.pos);
      this._s.set(b.sx * k, k, k);
      this._q.setFromEuler(b.rot);
      this._m.compose(this._p, this._q, this._s).premultiply(this.basis);
      this.mesh.setMatrixAt(i, this._m);
    });
    this.active = busy;
    // Resting bricks fit the original bounds. Flying bricks can leave them.
    this.mesh.frustumCulled = busy === 0;
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

function stripeTexture() {
  const c = makeCanvas(64, 256), g = c.getContext('2d');
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, 64, 256);
  g.fillStyle = '#e2362b';
  for (let i = 0; i < 8; i += 2) g.fillRect(0, i * 32, 64, 32);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// ------------------------------------------------------------------ golden ring
// Hangs over the flight path past the jump. Fly through it and it bursts
// (the race rules bank a boost); it comes back for the next lap.
const SPARKLE_N = 12;

export class GoldRing {
  constructor(track, ring) {
    this.ring = ring;
    this.group = new THREE.Group();
    frameMatrix(track, ring.s, ring.lat).decompose(this.group.position, this.group.quaternion, this.group.scale);
    const tube = 0.34;
    this.mat = new THREE.MeshStandardMaterial({
      color: 0xffd447, metalness: 1, roughness: 0.18, emissive: 0xffb300, emissiveIntensity: 0.4, transparent: true,
    });
    this.hoop = new THREE.Group();
    this.hoop.position.y = ring.y;
    const torus = new THREE.Mesh(new THREE.TorusGeometry(ring.r + tube, tube, 10, 48), this.mat);
    torus.castShadow = true;
    this.hoop.add(torus);
    // twinkling studs round the rim, so you can see it spin
    this.sparkMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff2b0, emissiveIntensity: 2.2, transparent: true });
    const studGeo = new THREE.OctahedronGeometry(0.34, 0);
    this.studs = new THREE.InstancedMesh(studGeo, this.sparkMat, SPARKLE_N);
    this.studs.boundingSphere = new THREE.Sphere(new THREE.Vector3(), ring.r + tube + 0.45);
    const matrix = new THREE.Matrix4();
    for (let i = 0; i < SPARKLE_N; i++) {
      const a = (i / SPARKLE_N) * TAU;
      this.studs.setMatrixAt(i, matrix.makeTranslation(Math.cos(a) * (ring.r + tube), Math.sin(a) * (ring.r + tube), 0));
    }
    this.hoop.add(this.studs);
    this.group.add(this.hoop);
    this.state = 'on'; // 'on' | 'pop' (bursting) | 'off' | 'in' (coming back)
    this.t = 0;
  }

  // world position of the hoop's centre
  centre(out) {
    return this.hoop.getWorldPosition(out);
  }

  collect() {
    if (this.state === 'on' || this.state === 'in') { this.state = 'pop'; this.t = 0; }
  }

  reset(animate = true) {
    if (this.state === 'on') return;
    this.state = animate ? 'in' : 'on';
    this.t = 0;
    if (!animate) this._look(1, 1);
  }

  _look(scale, opacity) {
    this.hoop.scale.setScalar(Math.max(0.001, scale));
    this.mat.opacity = this.sparkMat.opacity = opacity;
    this.group.visible = opacity > 0.01;
  }

  update(dt, time) {
    this.t += dt;
    this.hoop.rotation.z = time * 0.9;
    this.hoop.position.y = this.ring.y + Math.sin(time * 2.2) * 0.12;
    const matrices = this.studs.instanceMatrix;
    for (let i = 0; i < SPARKLE_N; i++) {
      const k = i * 16, scale = 0.7 + 0.5 * Math.abs(Math.sin(time * 3 + i * 1.3));
      matrices.array[k] = matrices.array[k + 5] = matrices.array[k + 10] = scale;
    }
    matrices.needsUpdate = true;
    if (this.state === 'pop') {
      const k = clamp(this.t / 0.5, 0, 1);
      this._look(1 + k * 0.8, 1 - k);
      if (k >= 1) this.state = 'off';
    } else if (this.state === 'in') {
      const k = clamp(this.t / 0.6, 0, 1);
      this._look(smoothstep(0, 1, k) * (1 + Math.sin(k * Math.PI) * 0.25), 1);
      if (k >= 1) this.state = 'on';
    } else if (this.state === 'on') this._look(1, 1);
  }
}

// ------------------------------------------------------------------ pit lane
// A pit lane beside the main straight (on the right), with a row of garages,
// one for each car. In the 3-lap race every car pulls in on lap 2: its crew
// run out of their garage, the car is jacked up, all four wheels are changed
// at once, the lollipop turns from STOP to GO and it launches back into the
// race. Where each car is comes from the race rules (pitlane.js); this is
// everything you see.
export const PIT_LAT = BOX_LAT; // where a car stops, left of centre = +
const LANE_IN = -(ROAD_HALF + 1.0); // the lane's road-side edge (the curb's outer edge)
const LANE_W = 9.0; // out to past the boxes
const DOOR_X = -(ROAD_HALF + 14.1); // the garage doors
const GX = DOOR_X - 4; // the middle of a garage, across
const BAY = BOX_GAP - 0.6; // a garage's length along the lane (a little gap between two)
const CREW_LEAD = 3.4; // the crew set off from the garage this long before their car stops
const CARRY_RUN = 1.35; // seconds to run out of the garage carrying a fresh tyre
const PLACE_T = 0.48; // seconds to lower the fresh tyre onto the paving and let go
const STEP_T = 0.42; // seconds to step aside from the tyre into the ready crouch
const NOT_YET = 1e9;
const JACK_LIFT = 0.26;
const TYRE_HALF = 0.17 / 0.41; // half a tyre's width, as a share of its radius (car.js)
// the jack's handle: its length, and how far back it tips with the jack man's
// hands up (POSES.jackUp) and pushed down (POSES.jackDown), so they stay on it
const JACK_BAR = 0.95, JACK_TIP = [0.44, 0.97];
export const PAVING = 0.06; // the pit lane's surface above the road's
// when things happen, in seconds after the car stops (wheel k starts STAGGER * k later)
const STAGGER = 0.1;
const W = { kneel: 0.3, gun: 0.85, pull: 1.3, down: 1.8, turn: 2.25, lift: 2.75, on: 3.05, tight: 3.5 };
// the last wheel is tight at W.tight + 3 * STAGGER; only then does the car come down
const JACK = { in: 0.02, up: 0.36, upEnd: 0.72, down: SERVICE - 0.5, downEnd: SERVICE - 0.36 };

function roundSign(text, bg) {
  const c = makeCanvas(256, 256), g = c.getContext('2d');
  g.fillStyle = '#ffffff';
  g.beginPath(); g.arc(128, 128, 126, 0, TAU); g.fill();
  g.fillStyle = bg;
  g.beginPath(); g.arc(128, 128, 110, 0, TAU); g.fill();
  g.fillStyle = '#ffffff';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = `900 ${text.length > 2 ? 78 : 120}px ${FONT}`;
  g.fillText(text, 128, 136);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

// The paved lane: a ribbon beside the road that widens out of the curb and
// closes back into it, with a skirt down its outer edge to meet the bank.
function laneGeometry(track, s0, s1) {
  const F = Track.frame(), pos = [], uv = [], idx = [];
  const n = Math.ceil((s1 - s0) / 2);
  for (let k = 0; k <= n; k++) {
    const s = s0 + ((s1 - s0) * k) / n;
    const w = LANE_W * smoothstep(0, 26, s - s0) * smoothstep(0, 26, s1 - s);
    track.sample(s, F);
    for (const [lat, y] of [[LANE_IN + 0.05, PAVING], [LANE_IN - w, PAVING], [LANE_IN - w - 0.8, -1.8]]) {
      pos.push(F.pos.x + F.side.x * lat, F.pos.y + y, F.pos.z + F.side.z * lat);
      uv.push(-lat / 6, s / 6);
    }
    if (k < n) {
      const i = k * 3;
      idx.push(i, i + 1, i + 4, i, i + 4, i + 3, i + 1, i + 2, i + 5, i + 1, i + 5, i + 4);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function laneTexture() {
  const c = makeCanvas(128, 128), g = c.getContext('2d'), rnd = mulberry32(7);
  g.fillStyle = '#aaa59c';
  g.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 900; i++) {
    const v = 150 + Math.floor(rnd() * 50);
    g.fillStyle = `rgba(${v},${v - 4},${v - 10},0.35)`;
    g.fillRect(rnd() * 128, rnd() * 128, 1 + rnd() * 2, 1 + rnd() * 2);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

const _v = new THREE.Vector3(), _v2 = new THREE.Vector3();
const _gl = new THREE.Vector3(), _gr = new THREE.Vector3(); // where a crewman's left and right hands go
const GUN_REACH = 0.37; // from the wrist to the nose of the wheel gun in the fist
const ease = (a, b, v) => smoothstep(a, b, v);

// The paved lane, its lines, the apron and the row of garages, and a crew
// for every box. n: how many boxes (one a car).
export class PitBox {
  constructor(track, pit, n = LANE_COUNT) {
    this.track = track;
    this.pit = pit;
    this.n = n;
    this.group = new THREE.Group();
    const kit = (this.kit = kitMaterials());
    const paint = (color) => new THREE.MeshStandardMaterial({ color, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    const white = paint(0xf4f4f0), yellow = paint(0xffd21f);
    this.paints = [white, yellow];
    // --- the lane, from before the turn-in point to past the merge
    const lane = new THREE.Mesh(laneGeometry(track, pit.s - LANE_FROM, pit.s + LANE_TO), new THREE.MeshStandardMaterial({ map: laneTexture(), roughness: 0.88 }));
    lane.receiveShadow = true;
    this.group.add(lane);
    const offs = Array.from({ length: n }, (_, k) => PitLane.boxOffset(k, n));
    const first = offs[0], last = offs[n - 1];
    // white lines along the lane's far edge and between the fast lane and the
    // boxes; yellow where it leaves and rejoins the road
    const stripe = (a, b, s0, s1, mat) => {
      const m = new THREE.Mesh(track.strip(a, b, 0.075, 0.075, { s0: pit.s + s0, s1: pit.s + s1, step: 2 }), mat);
      m.receiveShadow = true;
      this.group.add(m);
    };
    stripe(LANE_IN - LANE_W + 0.5, LANE_IN - LANE_W + 0.32, -LANE_FROM + 27, LANE_TO - 27, white);
    const split = (FAST_LAT + BOX_LAT) / 2 + 0.6;
    stripe(split + 0.09, split - 0.09, first - BOX_GAP, last + BOX_GAP / 2, white);
    stripe(LANE_IN - 0.15, LANE_IN - 0.33, -LANE_FROM + 22, first - BOX_GAP - 8, yellow);
    stripe(LANE_IN - 0.15, LANE_IN - 0.33, last + BOX_GAP, LANE_TO - 8, yellow);
    // the apron between the lane and the garage doors, and under the garages
    const apron = new THREE.Mesh(apronGeometry(track, pit.s + first - BOX_GAP / 2 - 1, pit.s + last + BOX_GAP / 2 + 1, LANE_IN - LANE_W + 0.4, GX - 4.6), kit.concrete);
    apron.receiveShadow = true;
    this.group.add(apron);
    // --- a garage and a crew for each box, each in its own frame: x = left
    // (towards the road), y = up, z = the way the cars go. It tips with the
    // road, so the lane, the apron and a car sitting on its marks all agree on a hill.
    const parts = { wall: [], roof: [], dark: [], marks: [], tyres: [] };
    this.crews = [];
    this.boards = [];
    const F = Track.frame();
    for (let k = 0; k < n; k++) {
      const s = pit.s + offs[k];
      const f = track.sample(s, F);
      const basis = new THREE.Matrix4().makeBasis(f.side, f.up, f.tan).setPosition(f.pos);
      const put = (list, geo, x, y, z) => list.push(geo.translate(x, y, z).applyMatrix4(basis));
      // back, sides, roof, and a dark inside behind the open front
      put(parts.wall, new THREE.BoxGeometry(0.4, 6.5, BAY), GX - 4, 1.25, 0);
      for (const z of [BAY / 2 - 0.2, -BAY / 2 + 0.2]) put(parts.wall, new THREE.BoxGeometry(8.4, 6.5, 0.4), GX, 1.25, z);
      put(parts.dark, new THREE.BoxGeometry(8.4, 7, BAY - 0.8), GX - 0.4, 1.0, 0); // the dark inside, seen through the open front
      put(parts.roof, new THREE.BoxGeometry(9.6, 0.4, BAY + 0.6), GX + 0.3, 4.7, 0);
      // the painted box the car stops in, and a line for its nose
      for (const [w, d, x, z] of [[3.4, 0.2, 0, 3.3], [3.4, 0.2, 0, -3.3], [0.2, 6.8, 1.6, 0], [0.2, 6.8, -1.6, 0]]) {
        put(parts.marks, new THREE.BoxGeometry(w, 0.02, d), BOX_LAT + x, 0.075, z);
      }
      // a stack of tyres each side of the doorway
      for (const z of [-BAY / 2 + 1.4, BAY / 2 - 1.4]) {
        for (let j = 0; j < 4; j++) parts.tyres.push(new THREE.Matrix4().makeTranslation(GX + 4.3, 0.19 + j * 0.31, z).premultiply(basis));
      }
      // a board over the door, in the colours of the car it is waiting for
      const board = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.7, BAY - 1.6), new THREE.MeshStandardMaterial({ color: BOARD_IDLE, roughness: 0.5, emissive: 0x000000 }));
      board.position.set(GX + 4.95, 3.95, 0);
      board.applyMatrix4(basis);
      this.group.add(board);
      this.boards.push(board);
      const crew = new PitCrew(track, s, kit);
      this.group.add(crew.group);
      this.crews.push(crew);
    }
    // every crew's figures and kit drawn together, a kind of piece at a time
    this.batch = new Batch();
    for (const crew of this.crews) this.batch.add(crew.root);
    this.group.add(this.batch.group);
    const merged = (list, mat, shadow = true) => {
      const m = new THREE.Mesh(mergeGeometries(list), mat);
      m.castShadow = shadow;
      m.receiveShadow = true;
      this.group.add(m);
      return m;
    };
    merged(parts.wall, kit.wallMat);
    merged(parts.dark, kit.dark, false);
    merged(parts.roof, kit.red);
    merged(parts.marks, yellow, false);
    const tyres = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.42, 0.42, 0.3, 18), new THREE.MeshStandardMaterial({ color: 0x17171b, roughness: 0.8 }), parts.tyres.length);
    parts.tyres.forEach((m, j) => tyres.setMatrixAt(j, m));
    tyres.receiveShadow = true;
    this.group.add(tyres);
    // a big sign on the roof over the middle garage
    {
      const f = track.sample(pit.s + offs[Math.floor(n / 2)], F);
      const basis = new THREE.Matrix4().makeBasis(f.side, f.up, f.tan).setPosition(f.pos);
      const tex = signTexture('PIT STOP', '#e2362b', '#ffffff', '#1a1220');
      const signMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.5, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.2 });
      this.signMat = signMat;
      const panel = new THREE.BoxGeometry(0.3, 2.4, 12);
      panel.clearGroups();
      panel.addGroup(0, 6, 0);
      panel.addGroup(6, 30, 1);
      const sign = new THREE.Mesh(panel, [signMat, kit.dark]);
      sign.position.set(GX + 4.2, 6.2, 0);
      sign.applyMatrix4(basis);
      sign.castShadow = true;
      this.group.add(sign);
    }
    this.sparkles = []; // world points where a new wheel has just gone on (for a twinkle); the game empties it
  }

  // A race with stops to come (on) or none: either way the crews wait inside.
  prepare() {
    this.stop();
  }
  clear() {
    this.stop();
  }

  // Car `car` has been called in to box `slot` (its stop: run).
  call(slot, car, run, audio) {
    const crew = this.crews[slot];
    this.boards[slot].material.color.set(car.spec.color);
    this.boards[slot].material.emissive.set(car.spec.color).multiplyScalar(0.25);
    return crew.start(car, run, audio);
  }

  update(dt, t) {
    let active = false;
    for (let k = 0; k < this.n; k++) {
      const crew = this.crews[k];
      if (!crew.show) continue;
      active = true;
      crew.update(dt, t);
      for (const p of crew.sparkles) this.sparkles.push(p);
      crew.sparkles.length = 0;
      if (!crew.show) this._idle(k);
    }
    if (active) this.batch.update();
  }

  _idle(k) {
    this.boards[k].material.color.set(BOARD_IDLE);
    this.boards[k].material.emissive.set(0x000000);
  }

  // Everyone back inside, every wheel back on its car.
  stop() {
    for (let k = 0; k < this.n; k++) {
      this.crews[k].stop();
      this._idle(k);
    }
    this.sparkles.length = 0;
    this.batch.update();
  }

  // The track is being taken down: what is not in the scene (a sign face not
  // showing, the shared textures) has to be let go of by hand.
  dispose() {
    this.stop();
    this.batch.dispose();
    this.disposeSigns();
  }

  disposeSigns() {
    for (const m of Object.values(this.kit.signs)) { m.map.dispose(); m.dispose(); }
  }
}

const BOARD_IDLE = 0x5b5f6b;

// Materials the garages and every crew's kit share.
function kitMaterials() {
  const face = (text, bg) => { const t = roundSign(text, bg); return new THREE.MeshStandardMaterial({ map: t, roughness: 0.5, emissive: 0xffffff, emissiveMap: t, emissiveIntensity: 0.25 }); };
  return {
    concrete: new THREE.MeshStandardMaterial({ color: 0xc9c4bb, roughness: 0.9 }),
    wallMat: new THREE.MeshStandardMaterial({ color: 0xf2efe8, roughness: 0.8 }),
    dark: new THREE.MeshStandardMaterial({ color: 0x2a2730, roughness: 0.9 }),
    red: new THREE.MeshStandardMaterial({ color: 0xe2362b, roughness: 0.5 }),
    steel: new THREE.MeshStandardMaterial({ color: 0x8a909a, roughness: 0.4, metalness: 0.7 }),
    chrome: new THREE.MeshStandardMaterial({ color: 0xd9dee6, roughness: 0.22, metalness: 0.9 }),
    // the lollipop: STOP on a pole, GO when the car may leave
    signs: { stop: face('STOP', '#e2362b'), go: face('GO', '#2fb24f') },
  };
}

// The apron: flat concrete from the lane's far edge back under the garages,
// following the road, with a skirt down its outer edge and its ends.
function apronGeometry(track, s0, s1, latA, latB) {
  const F = Track.frame(), pos = [], idx = [];
  const n = Math.ceil((s1 - s0) / 2), Y = 0.04, DOWN = -2.6;
  for (let k = 0; k <= n; k++) {
    const s = s0 + ((s1 - s0) * k) / n;
    track.sample(s, F);
    for (const [lat, y] of [[latA, Y], [latB, Y], [latB - 0.3, DOWN]]) {
      pos.push(F.pos.x + F.side.x * lat + F.up.x * y, F.pos.y + F.up.y * y, F.pos.z + F.side.z * lat + F.up.z * y);
    }
    if (k < n) {
      const i = k * 3;
      idx.push(i, i + 1, i + 4, i, i + 4, i + 3, i + 1, i + 2, i + 5, i + 1, i + 5, i + 4);
    }
  }
  // the two ends, down to the ground
  for (const [k, flip] of [[0, false], [n, true]]) {
    track.sample(s0 + ((s1 - s0) * k) / n, F);
    const b = pos.length / 3;
    for (const [lat, y] of [[latA, Y], [latB, Y], [latA, DOWN], [latB, DOWN]]) {
      pos.push(F.pos.x + F.side.x * lat + F.up.x * y, F.pos.y + F.up.y * y, F.pos.z + F.side.z * lat + F.up.z * y);
    }
    if (flip) idx.push(b, b + 2, b + 1, b + 1, b + 2, b + 3);
    else idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// The shapes of a crew's kit, shared by every crew (so that each is drawn
// with the others': see batch.js).
let KIT = null;
function kitShapes() {
  return (KIT ??= {
    gunBody: new THREE.CylinderGeometry(0.05, 0.056, 0.2, 10).rotateX(Math.PI / 2).translate(0, 0, 0.05),
    gunNose: new THREE.CylinderGeometry(0.024, 0.034, 0.16, 10).rotateX(Math.PI / 2).translate(0, 0, 0.22),
    gunGrip: new THREE.BoxGeometry(0.05, 0.13, 0.055).translate(0, -0.08, -0.02),
    deck: new THREE.BoxGeometry(0.34, 0.07, 0.95),
    pad: new THREE.BoxGeometry(0.26, 0.05, 0.22),
    caster: new THREE.CylinderGeometry(0.06, 0.06, 0.05, 10).rotateZ(Math.PI / 2),
    bar: new THREE.CylinderGeometry(0.022, 0.022, JACK_BAR, 8).translate(0, JACK_BAR / 2, 0),
    grip: new THREE.CylinderGeometry(0.028, 0.028, 0.5, 8).rotateZ(Math.PI / 2).translate(0, JACK_BAR, 0),
    pole: new THREE.CylinderGeometry(0.02, 0.02, 1.75, 8).translate(0, 0.875, 0),
    rim: new THREE.CylinderGeometry(0.33, 0.33, 0.03, 28).rotateX(Math.PI / 2),
    face: new THREE.CircleGeometry(0.32, 28).translate(0, 0, 0.017),
  });
}

// Three updates transforms even on invisible groups. While a team is in the
// garage its entire rig is still, so skip that traversal. It stays attached
// for resource disposal when the player switches tracks.
class CrewGroup extends THREE.Group {
  updateMatrixWorld(force) {
    if (this.visible) super.updateMatrixWorld(force);
  }
}

// One box's crew of six and their kit (wheel guns, jack, lollipop), in the
// box's own frame. They wait inside their garage until their car is called in.
export class PitCrew {
  constructor(track, s, kit = kitMaterials()) {
    this.track = track;
    this.s = s; // the box, along the lap
    this.group = new CrewGroup();
    const f = track.sample(s, Track.frame());
    const basis = new THREE.Matrix4().makeBasis(f.side, f.up, f.tan).setPosition(f.pos);
    this.basis = basis;
    const { dark, red, steel, chrome, wallMat } = kit;
    // --- the crew and their kit live in the box's own frame
    const root = (this.root = new THREE.Group());
    basis.decompose(root.position, root.quaternion, root.scale);
    root.position.addScaledVector(f.up, PAVING); // on the paving, like the car
    this.group.add(root);
    this.mats = crewMaterials();
    // they wait inside the garage, out of sight in the dark, and come running out
    const homeX = GX + 2.2;
    // four wheel changers (one per wheel, in the car's wheel order: front-left,
    // front-right, rear-left, rear-right), the jack man and the lollipop man;
    // lined up inside the garage from back (jack) to front (lollipop) so nobody
    // crosses paths running out
    const homeZ = [2.2, 0.75, -0.7, -2.15, -3.6, 3.65];
    this.crew = [0, 1, 2, 3, 'jack', 'lolly'].map((job, i) => {
      const fig = new Figure(this.mats, { scale: 1.08 });
      fig.group.visible = false;
      root.add(fig.group);
      return { fig, job, home: new THREE.Vector3(homeX - (i % 2) * 0.9, 0, homeZ[i]), pos: new THREE.Vector3(), yaw: Math.PI / 2, ph: i * 1.7 };
    });
    // wheel guns: one for each changer's right hand
    const K = kitShapes();
    for (const c of this.crew.slice(0, 4)) {
      const gun = new THREE.Group();
      gun.add(new THREE.Mesh(K.gunBody, red), new THREE.Mesh(K.gunNose, chrome), new THREE.Mesh(K.gunGrip, this.mats.dark));
      // the forearm points down its own -y: turn the gun to point along it
      gun.rotation.x = Math.PI / 2;
      gun.position.set(0, -0.07, 0.03);
      c.fig.armR.hand.add(gun);
      c.gun = gun;
    }
    // the jack: a low trolley that slides under the tail, with a long handle
    const jack = (this.jack = new THREE.Group());
    const jm = (geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; jack.add(m); return m; };
    jm(K.deck, red, 0, 0.1, 0.42);
    jm(K.pad, steel, 0, 0.16, 0.8); // the pad under the car
    for (const [x, z] of [[-0.19, 0.08], [0.19, 0.08], [-0.19, 0.82], [0.19, 0.82]]) jm(K.caster, dark, x, 0.06, z);
    this.jackHandle = new THREE.Group();
    this.jackHandle.position.set(0, 0.13, 0);
    jack.add(this.jackHandle);
    const bar = new THREE.Mesh(K.bar, steel);
    const grip = new THREE.Mesh(K.grip, dark);
    bar.castShadow = true;
    this.jackHandle.add(bar, grip);
    jack.visible = false;
    root.add(jack);
    // the lollipop: STOP on a pole, GO when the car may leave
    const lolly = (this.lolly = new THREE.Group());
    const pole = new THREE.Mesh(K.pole, steel);
    this.signs = kit.signs;
    // a face each way, so the word reads the right way round from both sides
    const rim = new THREE.Mesh(K.rim, wallMat);
    rim.castShadow = true;
    this.faces = [0, Math.PI].map((turn) => {
      const m = new THREE.Mesh(K.face, this.signs.stop);
      m.rotation.y = turn;
      rim.add(m);
      return m;
    });
    rim.position.y = 1.95;
    this.sign = rim;
    lolly.add(pole, rim);
    lolly.visible = false;
    root.add(lolly);

    this.show = null;
    this.lift = 0; // how high the jack has the car, metres
    this.gain = 1; // how loud their work is (the game turns down crews far from the camera)
    this.sparkles = []; // world points where a new wheel has just gone on (for a twinkle); the game empties it
    this.stop();
  }

  // The old wheel comes off the car (once): a copy of it is what the changer
  // carries and lays down, and the car's own is hidden until the new one is on.
  _takeOff(wh, w) {
    if (wh.stage >= 2) return;
    wh.stage = 2;
    w.pivot.rotation.z = 0;
    wh.old = w.pivot.clone();
    wh.old.rotation.set(0, 0, 0);
    this.root.add(wh.old);
    w.pivot.visible = false;
  }

  _put(c, pose) {
    c.fig.group.position.copy(c.pos);
    c.fig.group.rotation.y = c.yaw;
    c.fig.pose(pose);
  }

  // car: the Car coming in. run: its stop (pitlane.js), the clock they work
  // to: t, tIn, tLaunch, phase, done.
  start(car, run, audio) {
    this.stop();
    this.group.visible = true;
    this.mats.suit.color.set(car.spec.color);
    const middle = (Math.max(...car.wheels.map((w) => w.home.z)) + Math.min(...car.wheels.map((w) => w.home.z))) / 2;
    const wheels = car.wheels.map((w, i) => {
      const side = Math.sign(w.home.x);
      // where its changer works, and where he waits clear of the car's path
      const work = new THREE.Vector3(PIT_LAT + w.home.x + side * 0.98, 0, w.home.z + side * 0.1);
      const ready = work.clone().setX(work.x + side * 0.55);
      // Each wheel is within reach of the man on his knees. The fresh one
      // stands beside him on the side of the car's middle, the old one is
      // laid flat on his other side, beyond the car's ends: so the front
      // man's and the rear man's never land on each other. The two fresh
      // ones stand between them, one nearer the car than the other.
      const mid = w.home.z > middle ? -1 : 1; // which way along the car its middle is
      const hw = car.R * TYRE_HALF;
      const fresh = w.pivot.clone();
      fresh.visible = false; // carried out of the garage by its changer, not sitting out already
      fresh.rotation.set(0, 0, 0);
      fresh.scale.setScalar(1);
      const freshAt = new THREE.Vector3(work.x + side * (mid < 0 ? -0.1 : 0.38), car.R, work.z + mid * 0.9);
      const carryDist = 0.4 + hw;
      const dropDir = new THREE.Vector3(side * 0.9, 0, -mid * 0.43).normalize();
      const drop = new THREE.Vector3(freshAt.x + dropDir.x * carryDist, 0, freshAt.z + dropDir.z * carryDist);
      const dropYaw = Math.atan2(freshAt.x - drop.x, freshAt.z - drop.z);
      const dropRotY = dropYaw + side * (Math.PI / 2);
      const carryY = Math.max(car.R + 0.56, 0.98);
      fresh.position.copy(this.crew[i].home).setY(carryY);
      this.root.add(fresh);
      const oldAt = new THREE.Vector3(work.x + side * 0.18, hw, work.z - mid * (0.42 + car.R));
      // which way he turns for the fresh one: 1 to his left, -1 to his right
      const hand = mid * side;
      return { i, side, mid, hand, hw, work, ready, fresh, freshAt, carryDist, carryY, drop, dropYaw, dropRotY, old: null, oldAt, stage: 0, hub: new THREE.Vector3(PIT_LAT + w.home.x, car.R, w.home.z) };
    });
    this.show = { car, run, audio, wheels, went: false, dropped: false, jacked: false, after: 0 };
    this.crew.forEach((c) => {
      c.from = c.pos.clone();
      c.out = NOT_YET; // when he sets off, seconds into the run (not known yet)
    });
    this.jack.visible = false;
    this.lolly.visible = false;
    for (const f of this.faces) f.material = this.signs.stop;
    // spots for the two without a wheel
    const tail = Math.min(...car.wheels.map((w) => w.home.z)) - car.R - 0.75;
    const nose = Math.max(...car.wheels.map((w) => w.home.z)) + car.R + 1.55;
    this.spots = {
      // well behind the old rear tyre, which is laid just here beyond the tail:
      // the trolley is rolled out past it, not into it
      jackReady: new THREE.Vector3(PIT_LAT - 2.1, 0, tail - 2.4),
      jackWork: new THREE.Vector3(PIT_LAT, 0, tail - 1.25),
      jackTip: tail + 0.55, // how far under the tail the trolley goes
      lolly: new THREE.Vector3(PIT_LAT + 1.95, 0, nose + 0.45),
      lollyClear: new THREE.Vector3(PIT_LAT + 3.0, 0, nose + 0.2),
      nose,
    };
    return this.show;
  }

  // Once a frame while a show is on (and for a little after, while the crew
  // walk home). t: the game clock, for the small movements.
  update(dt, t) {
    const sh = this.show;
    if (!sh) return;
    const run = sh.run, car = sh.car;
    if (run.done) sh.after += dt; // the run's clock has stopped; the crew still have to walk home
    const T = run.t + sh.after; // seconds since the turn-in
    const a = T - run.tIn; // seconds since the car stopped (negative on the way in)
    const x = T - run.tLaunch; // seconds since it launched
    const gone = run.phase === 'out' || run.done;
    const goAt = run.tLaunch - run.tIn - GO_LEAD; // when the lollipop says GO, seconds after the stop
    const audio = sh.audio && this.gain > 0.02 ? sh.audio : null, gain = this.gain;
    // out of the garage in good time for the car (one after another)
    if (this.crew[0].out === NOT_YET && T >= run.tIn - CREW_LEAD) this.crew.forEach((c, k) => { c.out = T + k * 0.09; });
    // out of sight in the garage until he sets off (a shadow would give him away)
    if (!gone) for (const c of this.crew) c.fig.group.visible = T >= c.out;

    // --- the jack
    const up = ease(JACK.up, JACK.upEnd, a) * (1 - ease(JACK.down, JACK.downEnd, a));
    this.lift = gone ? 0 : up * JACK_LIFT;
    if (a > JACK.up && !sh.jacked) {
      sh.jacked = true; // a hiss as it goes up
      if (audio) audio.noiseBurst({ dur: 0.32, vol: 0.16 * gain, f0: 1400, f1: 3200, f2: 900, q: 0.7, attack: 0.02 });
    }
    if (a > JACK.downEnd && !sh.dropped) {
      sh.dropped = true; // and a thump as it comes back down on its new wheels
      car.land();
      if (audio) audio.noiseBurst({ dur: 0.26, vol: 0.3 * gain, f0: 130, f1: 400, f2: 90, q: 0.8, attack: 0.004 });
    }

    // --- the four wheels and their changers
    for (const wh of sh.wheels) {
      const c = this.crew[wh.i], w = car.wheels[wh.i];
      const k = wh.i * STAGGER, lt = a - k;
      // sets off from the garage carrying the fresh tyre, sets it down, and
      // steps into the ready crouch before the car arrives
      const go = ease(c.out, c.out + CARRY_RUN, T);
      const place = ease(c.out + CARRY_RUN, c.out + CARRY_RUN + PLACE_T, T);
      const toReady = ease(c.out + CARRY_RUN + PLACE_T, c.out + CARRY_RUN + PLACE_T + STEP_T, T);
      const stepIn = ease(-0.12, W.kneel, a);
      const workYaw = wh.side > 0 ? -Math.PI / 2 : Math.PI / 2;
      let pose, yaw = workYaw;
      let holdL = 0, holdR = 0, gunOn = 0; // how firmly each hand is on the tyre, and the gun on the nut (0..1)
      if (!gone) {
        if (go < 1) c.pos.lerpVectors(c.from, wh.drop, go);
        else if (place < 1) c.pos.copy(wh.drop);
        else c.pos.lerpVectors(wh.drop, wh.ready, toReady);
        c.pos.lerp(wh.work, stepIn);
      }
      if (wh.stage < 4) wh.fresh.visible = T >= c.out;
      if (go < 1 && a < -0.12) {
        // running out carrying the fresh tyre in front, turning to set it down
        c.ph += dt * 12.5;
        const dir = Math.atan2(wh.drop.x - c.from.x, wh.drop.z - c.from.z);
        yaw = lerpAngle(dir, wh.dropYaw, ease(0.72, 1, go));
        const endRun = ease(0.75, 1, go);
        pose = mixPose(runPose(c.ph, 0.68), mixPose(POSES.stand, POSES.place, 0.25, _pa), endRun);
        const bob = Math.abs(Math.sin(c.ph)) * 0.045 * (1 - endRun);
        const wheelYaw = yaw + wh.side * (Math.PI / 2);
        wh.fresh.position.set(c.pos.x + Math.sin(yaw) * wh.carryDist, wh.carryY + bob, c.pos.z + Math.cos(yaw) * wh.carryDist);
        wh.fresh.rotation.set(0, wheelYaw, 0);
        this._carryGrips(wh, wh.fresh.position, wheelYaw, 0);
        holdL = holdR = 1;
      } else if (place < 1 && a < -0.12) {
        // lowering the tyre smoothly onto its spot on the paving, then letting go
        const settle = ease(0, 0.85, place);
        yaw = wh.dropYaw;
        pose = mixPose(mixPose(POSES.stand, POSES.place, 0.25, _pa), POSES.place, settle);
        const wheelYaw = lerpAngle(wh.dropRotY, 0, settle);
        wh.fresh.position.set(wh.freshAt.x, lerp(wh.carryY, wh.freshAt.y, settle), wh.freshAt.z);
        wh.fresh.rotation.set(0, wheelYaw, 0);
        this._carryGrips(wh, wh.fresh.position, wheelYaw, settle);
        holdL = holdR = 1 - ease(0.82, 1, place);
      } else if (toReady < 1 && a < -0.12) {
        // tyre is standing at freshAt; step aside to ready and face the car
        wh.fresh.position.copy(wh.freshAt);
        wh.fresh.rotation.set(0, 0, 0);
        c.ph += dt * 9;
        yaw = lerpAngle(wh.dropYaw, workYaw, toReady);
        pose = mixPose(mixPose(POSES.place, POSES.ready, toReady, _pa), runPose(c.ph, 0.35), Math.sin(toReady * Math.PI) * 0.45);
      } else if (a < W.kneel) {
        wh.fresh.position.copy(wh.freshAt);
        wh.fresh.rotation.set(0, 0, 0);
        pose = mixPose(POSES.ready, POSES.kneel, stepIn);
      } else if (lt < W.gun) {
        // gun on the nut: brrrt, and the wheel rattles
        pose = mixPose(POSES.kneel, POSES.gun, ease(W.kneel, W.kneel + 0.16, lt));
        if (wh.stage === 0 && lt > W.kneel + 0.14) { wh.stage = 1; audio && audio.wrench(0, gain); }
        w.pivot.rotation.z = wh.stage === 1 ? Math.sin(t * 95) * 0.035 : 0;
        gunOn = ease(W.kneel, W.kneel + 0.16, lt);
        this._grips(wh, c, _v.copy(wh.hub).setY(wh.hub.y + this.lift), 0, 0);
        holdL = gunOn;
      } else if (lt < W.pull) {
        // both hands on it, and off it comes
        const q = ease(W.gun, W.pull, lt);
        pose = mixPose(mixPose(POSES.gun, POSES.grip, ease(0, 0.4, q), _pa), POSES.pull, ease(0.4, 1, q));
        this._takeOff(wh, w);
        wh.old.position.copy(wh.hub).setX(wh.hub.x + wh.side * 0.5 * ease(0.4, 1, q));
        wh.old.position.y += this.lift;
        gunOn = 1 - ease(0, 0.25, q);
        this._grips(wh, c, wh.old.position, 0, 0);
        holdL = 1;
        holdR = ease(0.1, 0.4, q);
      } else if (lt < W.down) {
        // swing round and lay the old one down, flat, beside him
        const q = ease(W.pull, W.down, lt);
        this._takeOff(wh, w); // (if he got to it late, it comes off now)
        pose = mixPose(POSES.pull, turned(-wh.hand, _pt, 0.8), q);
        _v.copy(wh.hub).setX(wh.hub.x + wh.side * 0.5);
        _v.y += this.lift;
        // round him, not through him: along the car first, until it is clear
        // of his knees, and only then back beside him and over onto its side
        wh.old.position.set(lerp(_v.x, wh.oldAt.x, ease(0.4, 1, q)), lerp(_v.y, wh.oldAt.y, q) + Math.sin(q * Math.PI) * 0.12, lerp(_v.z, wh.oldAt.z, ease(0, 0.6, q)));
        wh.old.rotation.z = wh.side * ease(0.35, 1, q) * Math.PI / 2;
        this._grips(wh, c, wh.old.position, ease(0, 0.5, q), 1, wh.mid);
        holdL = holdR = 1;
      } else if (lt < W.turn) {
        // round the other way for the new one
        this._takeOff(wh, w);
        if (wh.stage < 3) { wh.stage = 3; wh.old.position.copy(wh.oldAt); wh.old.rotation.z = wh.side * Math.PI / 2; }
        const q = ease(W.down, W.turn, lt);
        pose = mixPose(turned(-wh.hand, _pb, 0.8), turned(wh.hand, _pt, 0.45), q);
        // hands off the old one, then onto the new one as he comes round to it
        if (q < 0.5) { this._grips(wh, c, wh.oldAt, 1, 1, wh.mid); holdL = holdR = 1 - ease(0, 0.3, q); }
        else { this._grips(wh, c, wh.freshAt, 1, 0, -wh.mid); holdL = holdR = ease(0.6, 1, q); }
      } else if (lt < W.lift) {
        // carry it across to the hub
        const q = ease(W.turn, W.lift, lt);
        pose = mixPose(turned(wh.hand, _pt, 0.45), POSES.pull, q);
        _v.copy(wh.hub).setX(wh.hub.x + wh.side * 0.5);
        _v.y += this.lift;
        // the same way back: in towards the car beside him, then along it to the hub
        wh.fresh.position.set(lerp(wh.freshAt.x, _v.x, ease(0, 0.6, q)), lerp(wh.freshAt.y, _v.y, q) + Math.sin(q * Math.PI) * 0.12, lerp(wh.freshAt.z, _v.z, ease(0.4, 1, q)));
        wh.fresh.rotation.x = q * 2.2;
        this._grips(wh, c, wh.fresh.position, 1 - ease(0.45, 1, q), 0, -wh.mid);
        holdL = holdR = 1;
      } else if (lt < W.on) {
        // and push it home
        const q = ease(W.lift, W.on, lt);
        pose = mixPose(POSES.pull, POSES.grip, q);
        wh.fresh.position.copy(wh.hub).setX(wh.hub.x + wh.side * 0.5 * (1 - q));
        wh.fresh.position.y += this.lift;
        this._grips(wh, c, wh.fresh.position, 0, 0);
        holdL = holdR = 1;
      } else if (lt < W.tight) {
        // the real wheel is back on the car; gun it tight
        if (wh.stage < 4) {
          wh.stage = 4;
          wh.fresh.visible = false;
          w.pivot.visible = true;
          audio && audio.wrench(0, gain);
        }
        pose = mixPose(POSES.grip, POSES.gun, ease(W.on, W.on + 0.14, lt));
        w.pivot.rotation.z = Math.sin(t * 95) * 0.03;
        gunOn = ease(W.on, W.on + 0.14, lt);
        this._grips(wh, c, _v.copy(wh.hub).setY(wh.hub.y + this.lift), 0, 0);
        holdL = 1;
        holdR = 1 - gunOn;
      } else if (!gone) {
        // done: fist in the air, then up and back out of the way
        if (wh.stage < 5) {
          wh.stage = 5;
          w.pivot.rotation.z = 0;
          audio && audio.ding(0, gain);
          this.sparkles.push(w.pivot.getWorldPosition(new THREE.Vector3()));
        }
        const back = ease(JACK.down - 0.05, SERVICE - GO_LEAD + 0.1, a);
        pose = mixPose(mixPose(POSES.gun, POSES.done, ease(W.tight, W.tight + 0.18, lt), _pa), POSES.ready, back);
        c.pos.lerpVectors(wh.work, wh.ready, back);
        gunOn = holdL = 1 - ease(W.tight, W.tight + 0.18, lt);
        this._grips(wh, c, _v.copy(wh.hub).setY(wh.hub.y + this.lift), 0, 0);
      }
      if (gone) pose = this._after(c, x, dt, POSES.ready);
      else c.yaw = yaw;
      this._put(c, pose);
      // what he is working with is in his hands: the tyre, and the gun's nose on the nut
      if (!gone) {
        if (holdL > 0) c.fig.reach(c.fig.armL, _gl, holdL);
        if (holdR > 0) c.fig.reach(c.fig.armR, _gr, holdR);
        if (gunOn > 0) c.fig.reach(c.fig.armR, _v.set(wh.hub.x + wh.side * (wh.hw + 0.04), wh.hub.y + this.lift, wh.hub.z), gunOn, GUN_REACH);
      }
    }

    // --- the jack man: steps in behind as the car stops, pumps it up, lets it down
    {
      const c = this.crew[4], sp = this.spots;
      this.jack.visible = gone || T >= c.out;
      const go = ease(c.out, c.out + 1.5, T);
      const stepIn = ease(JACK.in, JACK.up, a), stepOut = ease(JACK.downEnd, JACK.downEnd + 0.4, a);
      if (!gone) c.pos.lerpVectors(c.from, sp.jackReady, go).lerp(sp.jackWork, stepIn * (1 - stepOut));
      let pose, yaw = 0;
      if (go < 1) {
        c.ph += dt * 13;
        yaw = lerpAngle(Math.atan2(sp.jackReady.x - c.from.x, sp.jackReady.z - c.from.z), 0, ease(0.75, 1, go));
        pose = mixPose(runPose(c.ph, 1), POSES.jackUp, ease(0.8, 1, go));
      } else {
        const push = ease(JACK.up, JACK.upEnd, a) * (1 - ease(JACK.down - 0.12, JACK.down, a));
        pose = mixPose(POSES.jackUp, POSES.jackDown, push);
        // the handle follows his hands; the trolley is under the tail while he works
        this.jackHandle.rotation.x = -lerp(JACK_TIP[0], JACK_TIP[1], push);
      }
      // the trolley rolls with him: beside the box, under the tail, and out
      // again; once the car has gone it is left where it stands
      const under = stepIn * (1 - stepOut);
      if (!gone) this.jack.position.set(c.pos.x, 0, lerp(c.pos.z + 0.55, sp.jackTip - 0.82, under));
      if (go < 1) this.jackHandle.rotation.x = -JACK_TIP[0];
      if (gone) pose = this._after(c, x, dt, POSES.jackUp);
      else c.yaw = yaw;
      this._put(c, pose);
      // both hands on the handle's grip, wherever the trolley is: rolling in
      // front of him as much as under the tail; let go of as the car leaves.
      // He takes hold as he turns to face up the lane behind it: sooner, while
      // he is still running across, the grip is beside him and his arms would
      // go through his chest to reach it
      const hold = gone ? 1 - ease(0, 0.35, x) : ease(0.86, 1, go);
      if (hold > 0) {
        const tip = -this.jackHandle.rotation.x, j = this.jack.position;
        _v.set(j.x, this.jackHandle.position.y + Math.cos(tip) * JACK_BAR, j.z - Math.sin(tip) * JACK_BAR);
        c.fig.reach(c.fig.armL, _v2.copy(_v).setX(_v.x + 0.17), hold);
        c.fig.reach(c.fig.armR, _v2.copy(_v).setX(_v.x - 0.17), hold);
      }
    }

    // --- the lollipop man: STOP over the nose, then up and GO
    {
      const c = this.crew[5], sp = this.spots;
      const go = ease(c.out, c.out + 1.5, T);
      const up = ease(goAt, goAt + 0.22, a);
      if (!gone) c.pos.lerpVectors(c.from, sp.lolly, go).lerp(sp.lollyClear, ease(goAt + 0.05, goAt + 0.4, a));
      const face = Math.PI + 0.35; // back down the lane, towards the car
      let pose, yaw = face;
      if (go < 1) {
        c.ph += dt * 13;
        yaw = lerpAngle(Math.atan2(sp.lolly.x - c.from.x, sp.lolly.z - c.from.z), face, ease(0.75, 1, go));
        pose = mixPose(runPose(c.ph, 1), POSES.lolly, ease(0.7, 1, go));
      } else pose = mixPose(POSES.lolly, POSES.lollyUp, up);
      if (up > 0 && !sh.went) {
        sh.went = true;
        for (const f of this.faces) f.material = this.signs.go;
      }
      if (gone) pose = this._after(c, x, dt, POSES.lollyUp);
      else c.yaw = yaw;
      this._put(c, pose);
      this.lolly.visible = c.fig.group.visible;
      // the pole is in his hands, a little in front of him: held out level
      // over the nose, then swung straight up; it goes where he goes
      const hold = ease(0.55, 1, go);
      const pole = this.lolly, f = c.fig;
      pole.position.set(c.pos.x + Math.sin(c.yaw) * 0.3, c.pos.y + (gone ? 1.55 : lerp(1.0, lerp(1.36, 1.55, up), hold)), c.pos.z + Math.cos(c.yaw) * 0.3);
      pole.rotation.z = gone ? -0.12 : lerp(-0.2, lerp(Math.PI / 2 - 0.06, -0.12, up), hold);
      this.sign.rotation.z = -pole.rotation.z; // the word stays the right way up
      // the right hand takes it near its foot, as near his shoulder as the pole
      // comes, the left a hand's width further along; once the car has gone
      // the right arm is free to wave
      _v2.set(-Math.sin(pole.rotation.z), Math.cos(pole.rotation.z), 0); // which way the pole points
      const along = clamp(f.shoulderAt(f.armR, _v).sub(pole.position).dot(_v2), 0.03, 0.35);
      f.reach(f.armR, _v.copy(pole.position).addScaledVector(_v2, along), gone ? 1 - ease(0, 0.35, x) : hold);
      f.reach(f.armL, _v.copy(pole.position).addScaledVector(_v2, along + 0.22));
    }

    // everyone back inside and the car long gone: out of sight till next time
    if (run.done && x > 7) this.stop();
  }

  // Where a changer's hands hold a fresh tyre while running it out from the
  // garage (settle = 0) and lowering it upright onto the paving (settle = 1).
  _carryGrips(wh, p, wheelYaw, settle) {
    const R = wh.hub.y, s = wh.side;
    const ang = lerp(0.18, 0.82, settle);
    const sideOff = R * 0.9 * Math.cos(ang), upOff = R * 0.9 * Math.sin(ang), backOff = wh.hw * 0.4;
    const lx = s * Math.sin(wheelYaw), lz = s * Math.cos(wheelYaw);
    const bx = s * Math.cos(wheelYaw), bz = -s * Math.sin(wheelYaw);
    _gl.set(p.x + lx * sideOff + bx * backOff, p.y + upOff, p.z + lz * sideOff + bz * backOff);
    _gr.set(p.x - lx * sideOff + bx * backOff, p.y + upOff, p.z - lz * sideOff + bz * backOff);
  }

  // Where a changer's hands go on a wheel at p (into _gl and _gr). In front
  // of him on the hub, they take it at three and nine o'clock. beside (0..1):
  // the wheel is to one side of him, and he has it by the part nearest him,
  // a hand on each wall of the tyre. flat (0..1): it is lying down there, and
  // he has it by the near edge.
  // near: which way along the lane he is from the spot the wheel is laid or
  // stood at (the old one's or the fresh one's). Not worked out from where
  // the wheel is now: carried across in front of him it changes sides, and
  // his hands would hop to the mirror-image spots in one frame.
  _grips(wh, c, p, beside, flat, near = 1) {
    const R = wh.hub.y, s = wh.side;
    const turn = -near * s; // 1: the wheel is on his left
    for (const [out, hand] of [[_gl, 1], [_gr, -1]]) {
      const x0 = s * wh.hw * 0.7, z0 = hand * s * R * 0.92; // in front
      const x1 = hand * s * turn * lerp(wh.hw * 0.95, 0.2, flat), y1 = lerp(R * 0.5, wh.hw * 0.4, flat), z1 = near * R * lerp(0.78, 0.9, flat);
      out.set(p.x + lerp(x0, x1, beside), p.y + y1 * beside, p.z + lerp(z0, z1, beside));
    }
  }

  // After the launch (x seconds ago): jump and wave as the car leaves, then
  // stroll home. from: the pose they were working in, to spring up out of.
  _after(c, x, dt, from) {
    if (c.state !== 'after') { c.state = 'after'; c.left = c.pos.clone(); c.yaw0 = c.yaw; c.lag = c.ph % 0.4; }
    const walk = ease(2.2 + c.lag, 5.6, x);
    c.pos.lerpVectors(c.left, c.home, walk);
    c.ph += dt * (walk > 0 && walk < 1 ? 7 : 9);
    if (walk <= 0) {
      // face the way it went, bouncing on the spot
      c.yaw = lerpAngle(c.yaw0, 0.25, ease(0, 0.5, x));
      const up = ease(0, 0.3, x); // out of the crouch and off the ground over a few frames, not in one
      const hop = Math.abs(Math.sin(c.ph));
      const pose = mixPose(POSES.cheer, POSES.wave, 0.5 + 0.5 * Math.sin(c.ph * 0.7 + c.home.z), _pa);
      c.pos.y = hop * 0.16 * up;
      return mixPose(from, pose, up, _pb);
    }
    c.pos.y = 0;
    if (walk < 1) {
      c.yaw = lerpAngle(Math.atan2(c.home.x - c.left.x, c.home.z - c.left.z), Math.PI / 2, ease(0.85, 1, walk));
      return mixPose(runPose(c.ph, 0.45), POSES.stand, ease(0.9, 1, walk));
    }
    c.yaw = Math.PI / 2;
    c.fig.group.visible = false; // back inside
    return POSES.stand;
  }

  // Put everything back as it was: wheels on, kit away, crew inside the garage.
  stop() {
    this.group.visible = false;
    const sh = this.show;
    this.lift = 0;
    this.sparkles.length = 0;
    this.jack.visible = false;
    this.lolly.visible = false;
    for (const c of this.crew) {
      c.pos.copy(c.home);
      c.yaw = Math.PI / 2;
      c.state = 'home';
      this._put(c, POSES.stand);
      c.fig.group.visible = false;
    }
    if (!sh) return;
    for (const w of sh.car.wheels) {
      w.pivot.visible = true;
      w.pivot.scale.setScalar(1);
      w.pivot.position.x = w.home.x;
      w.pivot.rotation.z = 0;
    }
    for (const wh of sh.wheels) {
      if (wh.old) this.root.remove(wh.old);
      this.root.remove(wh.fresh);
    }
    this.show = null;
  }

  // The camera for the stop, as one take: `out` comes in holding the racing
  // camera's pose for the car you see; it is swung round the garage side of
  // the car to a spot ahead of it, looking back past the crew at the road and
  // the others racing by, and swung behind again for the launch.
  // wide: how much to pull back on a tall screen.
  cameraPose(out, t, wide = 1) {
    const sh = this.show;
    if (!sh || sh.run.done) return;
    const run = sh.run, car = sh.car;
    const T = run.t;
    const kIn = ease(run.tIn - 1.6, run.tIn + 0.3, T);
    const kOut = run.phase === 'out' ? ease(run.tLaunch + 0.15, run.tLaunch + 1.6, T) : 0;
    const k = kIn * (1 - kOut);
    if (k <= 0) return;
    // how far round from straight ahead, drifting towards the nose while the crew work
    const work = 0.78 - 0.26 * ease(run.tIn, run.tLaunch, T) + Math.sin(t * 0.4) * 0.03;
    const ang = lerp(Math.PI, work, kIn) + (Math.PI - work) * kOut;
    // never further out than the garage door leaves room for
    // up and over the crew on the way round
    const over = Math.sin(Math.PI * kIn) * 0.9 + Math.sin(Math.PI * kOut) * 1.5;
    // an upright screen stands a fifth further back again, or the lollipop man,
    // ahead of the nose on the road side, is off the edge of its narrow picture
    const back = wide * lerp(1, 1.2, clamp((wide - 1) / 0.6, 0, 1));
    // The sign and the crew stand farther forward with a longer wheelbase.
    const distance = 8.2 + (car.length - CAR_L);
    car.worldPoint(-Math.sin(ang) * 4.9, lerp(2.75, 2.9, k) + over, Math.cos(ang) * distance * back, _v);
    car.worldPoint(0.45, 0.7, 0.1, _v2);
    out.pos.lerp(_v, k);
    out.look.lerp(_v2, smoothstep(0, 0.5, k)); // eyes on the car before the camera has swung far
    out.fov = lerp(out.fov, 46, k);
  }
}

const _pa = {}, _pb = {}, _pt = {};
// The 'turn' pose, to the left (1) or to the right (-1). Two turns blended
// together need a scratch pose each (out).
function turned(dir, out = _pt, lean = POSES.turn.lean) {
  const p = mixPose(POSES.turn, POSES.turn, 0, out);
  p.twist *= dir;
  p.head[1] *= dir;
  p.lean = lean; // further over to lay a wheel flat on the ground than to take one standing
  return p;
}
function lerpAngle(a, b, k) {
  let d = (b - a) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d < -Math.PI) d += TAU;
  return a + d * k;
}

// ------------------------------------------------------------------ falling branch
// A tall snow-laden pine right beside the snow track. As the player approaches,
// its heavy lower bough snaps off and tumbles across half the road like a
// rustic speed bump; steering into the open half avoids it cleanly.
export class FallingBranch {
  constructor(track, branch) {
    this.def = branch;
    this.side = branch.side; // +1 left of road, -1 right of road
    this.dir = -branch.side; // inward toward the centre line
    this.group = new THREE.Group();
    frameMatrix(track, branch.s).decompose(this.group.position, this.group.quaternion, this.group.scale);

    const barkMat = new THREE.MeshStandardMaterial({ color: 0x5c3a21, roughness: 0.92, flatShading: true });
    const needleMat = new THREE.MeshStandardMaterial({ color: 0x265e3f, roughness: 0.82, flatShading: true });
    const needleDark = new THREE.MeshStandardMaterial({ color: 0x1d4d33, roughness: 0.85, flatShading: true });
    const snowMat = new THREE.MeshStandardMaterial({ color: 0xf4f8fd, roughness: 0.72, flatShading: true });

    const trunkX = this.side * (ROAD_HALF + 3.4);
    this.trunkX = trunkX;

    // --- hero roadside pine tree
    const tree = new THREE.Group();
    tree.position.set(trunkX, -0.35, 0);
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.54, 5.4, 9), barkMat);
    trunk.position.y = 2.7;
    trunk.castShadow = trunk.receiveShadow = true;
    tree.add(trunk);

    this.canopy = new THREE.Group();
    this.canopy.position.y = 2.6;
    const tiers = [
      [3.3, 3.2, 2.2],
      [2.65, 2.9, 4.1],
      [2.0, 2.6, 5.8],
      [1.25, 2.2, 7.2],
    ];
    tiers.forEach(([r, h, y], idx) => {
      const cone = new THREE.Mesh(new THREE.ConeGeometry(r, h, 10), idx % 2 ? needleDark : needleMat);
      cone.position.y = y;
      cone.castShadow = cone.receiveShadow = true;
      this.canopy.add(cone);
      // bright snow cap resting on each bough tier
      const cap = new THREE.Mesh(new THREE.ConeGeometry(r * 0.78, h * 0.58, 10), snowMat);
      cap.position.y = y + h * 0.24;
      cap.castShadow = true;
      this.canopy.add(cap);
    });
    tree.add(this.canopy);
    this.group.add(tree);

    // --- the heavy snow-covered pine branch (extends along this.dir * X from 0 to LEN)
    const LEN = 7.4;
    this.branch = new THREE.Group();
    const rotToInward = -this.dir * (Math.PI / 2);

    // main gnarled wooden limb in two gently angled segments
    const seg1 = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.3, LEN * 0.52, 9), barkMat);
    seg1.rotation.z = rotToInward;
    seg1.position.set(this.dir * (LEN * 0.26), 0.02, 0);
    seg1.castShadow = seg1.receiveShadow = true;
    this.branch.add(seg1);

    const seg2 = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.22, LEN * 0.52, 9), barkMat);
    seg2.rotation.z = rotToInward;
    seg2.rotation.y = this.dir * 0.06;
    seg2.position.set(this.dir * (LEN * 0.74), -0.02, 0.1);
    seg2.castShadow = seg2.receiveShadow = true;
    this.branch.add(seg2);

    // forking sub-twigs, dark green pine needle boughs, and bright snow pillows
    const forks = [
      [1.5, 0.42, 0.55, 1.35],
      [2.8, -0.46, -0.5, 1.45],
      [4.2, 0.44, 0.48, 1.35],
      [5.5, -0.38, -0.45, 1.2],
      [6.6, 0.22, 0.3, 0.95],
    ];
    for (const [d, zOff, yaw, fLen] of forks) {
      const twig = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.11, fLen, 7), barkMat);
      twig.rotation.z = rotToInward;
      twig.rotation.y = yaw;
      twig.position.set(this.dir * d, 0.01, zOff * 0.65);
      twig.castShadow = true;
      this.branch.add(twig);

      const tuft = new THREE.Mesh(new THREE.ConeGeometry(0.46 * (fLen / 1.3), 1.35 * (fLen / 1.3), 7), needleMat);
      tuft.rotation.z = rotToInward;
      tuft.rotation.y = yaw * 1.1;
      tuft.scale.set(1, 1, 0.62); // low profile so it reads like a speed bump
      tuft.position.set(this.dir * (d + 0.35), 0.14, zOff * 0.95);
      tuft.castShadow = true;
      this.branch.add(tuft);
    }

    // pine needle tuft at the tip + snow drifts along the top of the branch
    const tipTuft = new THREE.Mesh(new THREE.ConeGeometry(0.42, 1.2, 7), needleDark);
    tipTuft.rotation.z = rotToInward;
    tipTuft.scale.set(1, 1, 0.65);
    tipTuft.position.set(this.dir * (LEN - 0.2), 0.1, 0.16);
    tipTuft.castShadow = true;
    this.branch.add(tipTuft);

    for (const [d, r, zOff] of [[1.1, 0.34, 0.05], [2.4, 0.36, -0.1], [3.8, 0.35, 0.12], [5.1, 0.31, -0.08], [6.2, 0.26, 0.1]]) {
      const snow = new THREE.Mesh(new THREE.IcosahedronGeometry(r, 1), snowMat);
      snow.scale.set(1.9, 0.52, 1.15);
      snow.position.set(this.dir * d, 0.24, zOff);
      snow.castShadow = true;
      this.branch.add(snow);
    }

    this.group.add(this.branch);

    this.treeX = this.side * (ROAD_HALF + 3.1);
    this.downX = this.side * (ROAD_HALF + 0.5);
    this.prevState = 'tree';
    this.landAge = 10;
    this.shakeT = 0;
    this.bumpT = 0;
    this.update(0, 0, { state: 'tree', fallT: 0 });
  }

  // Trigger a quick shudder when a car drives over the fallen branch.
  bump() {
    this.bumpT = 0.42;
  }

  treePos(out) {
    return out.set(this.trunkX, 0, 0).applyMatrix4(this.group.matrixWorld);
  }

  treeTopWorld(out) {
    return out.set(this.treeX + this.dir * 2.0, 5.2, 0).applyMatrix4(this.group.matrixWorld);
  }

  roadMidWorld(out) {
    return out.set(this.def.lat, 0.4, 0).applyMatrix4(this.group.matrixWorld);
  }

  update(dt, time, stateObj) {
    const state = stateObj ? stateObj.state : 'tree';
    const fallT = stateObj ? stateObj.fallT : 0;
    if (state === 'falling' && this.prevState === 'tree') this.shakeT = 0.85;
    if (state === 'down' && this.prevState !== 'down') this.landAge = 0;
    this.prevState = state;

    if (this.shakeT > 0) {
      this.shakeT = Math.max(0, this.shakeT - dt);
      const s = this.shakeT / 0.85;
      this.canopy.rotation.z = Math.sin(this.shakeT * 34) * s * s * 0.09;
    } else {
      this.canopy.rotation.z = Math.sin(time * 1.1 + this.def.s) * 0.012;
    }

    if (this.bumpT > 0) this.bumpT = Math.max(0, this.bumpT - dt);

    if (state === 'tree') {
      this.branch.position.set(this.treeX, 4.9, 0);
      this.branch.rotation.set(0, 0, -this.dir * 0.14 + Math.sin(time * 1.9 + this.def.s) * 0.025);
    } else if (state === 'falling') {
      const k = clamp(fallT / BRANCH_FALL_TIME, 0, 1);
      const grav = k * k;
      this.branch.position.set(lerp(this.treeX, this.downX, k), lerp(4.9, 0.24, grav), 0);
      this.branch.rotation.set(Math.sin(k * Math.PI) * 0.48, 0, lerp(-this.dir * 0.14, 0, k));
    } else {
      this.landAge += dt;
      const bounce = this.landAge < 0.45 ? Math.abs(Math.sin(this.landAge * 17)) * Math.exp(-this.landAge * 8.5) * 0.34 : 0;
      const jolt = this.bumpT > 0 ? Math.sin(this.bumpT * 42) * (this.bumpT / 0.42) * 0.14 : 0;
      this.branch.position.set(this.downX, 0.24 + bounce + Math.abs(jolt) * 0.5, 0);
      this.branch.rotation.set(jolt * 0.9 + bounce * 0.3, 0, jolt * 0.18);
    }
  }
}

