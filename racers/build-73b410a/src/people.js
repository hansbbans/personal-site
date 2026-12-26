// A person with grown-up proportions and real joints (hips, knees, shoulders,
// elbows), for the pit crew: they run, crouch, kneel at a wheel, lift and
// cheer. Posed by a handful of angles; poses blend into each other.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { lerp, TAU } from './util.js';

// metres
const THIGH = 0.44, SHIN = 0.43, FOOT_H = 0.09;
export const HIP = THIGH + SHIN + FOOT_H; // hip joint above the ground, standing
const SPINE = 0.5; // hip joint to shoulder line
const UPPER = 0.29, FORE = 0.26;
const SHOULDER_X = 0.215, HIP_X = 0.105;
export const HEIGHT = HIP + SPINE + 0.34;

// A pose is a flat set of numbers (radians / metres). How high the hips are
// is not one of them: the figure works that out, so that whichever is lowest
// (a foot, or a knee it is kneeling on) rests on the ground.
//   lean   spine tipped forward, twist: the whole upper body turned left
//   lift   (optional) how far off the ground: the top of a running stride
//   aL/aR  arm: [raise forward, out to the side, elbow bend]
//   lL/lR  leg: [thigh forward, knee bend]
//   head   [nod down (negative looks up), turn left]
export const POSES = {
  stand: { lean: 0.03, twist: 0, aL: [0.05, 0.1, 0.18], aR: [0.05, 0.1, 0.18], lL: [0, 0], lR: [0, 0], head: [0, 0] },
  // on the toes, knees bent, hands ready: waiting for the car
  ready: { lean: 0.48, twist: 0, aL: [0.75, 0.2, 0.9], aR: [0.75, 0.2, 0.9], lL: [0.85, 1.5], lR: [0.6, 1.3], head: [-0.3, 0] },
  // leaning forward at the hips to set a fresh tyre down in front of the knees
  place: { lean: 0.78, twist: 0, aL: [0.95, 0.22, 0.35], aR: [0.95, 0.22, 0.35], lL: [0.44, 0.9], lR: [0.3, 0.68], head: [-0.35, 0] },
  // on both knees, the left a little forward, reaching for the wheel. (No
  // foot planted out in front: the wheel comes off to just there.)
  kneel: { lean: 0.32, twist: 0, aL: [1.2, 0.12, 0.45], aR: [1.2, 0.12, 0.45], lL: [0.3, 2.02], lR: [-0.12, 1.6], head: [-0.15, 0] },
  // kneeling, wheel gun pushed onto the nut
  gun: { lean: 0.42, twist: -0.12, aL: [1.05, 0.05, 0.7], aR: [1.32, 0.02, 0.22], lL: [0.3, 2.02], lR: [-0.12, 1.6], head: [-0.2, 0] },
  // kneeling, both hands on the tyre
  grip: { lean: 0.36, twist: 0, aL: [1.25, 0.3, 0.3], aR: [1.25, 0.3, 0.3], lL: [0.3, 2.02], lR: [-0.12, 1.6], head: [-0.15, 0] },
  // leaning back with the wheel pulled clear
  pull: { lean: 0.02, twist: 0, aL: [1.0, 0.32, 0.95], aR: [1.0, 0.32, 0.95], lL: [0.3, 2.02], lR: [-0.12, 1.6], head: [0, 0] },
  // turned away, setting the old wheel down / picking the new one up
  turn: { lean: 0.38, twist: 1.15, aL: [1.0, 0.3, 0.55], aR: [1.0, 0.3, 0.55], lL: [0.3, 2.02], lR: [-0.12, 1.6], head: [-0.1, 0.5] },
  // kneeling, one fist in the air: this wheel is done
  done: { lean: 0.12, twist: 0, aL: [0.5, 0.15, 0.6], aR: [2.9, 0.12, 0.12], lL: [0.3, 2.02], lR: [-0.12, 1.6], head: [-0.2, 0] },
  cheer: { lean: -0.06, twist: 0, aL: [2.75, 0.32, 0.25], aR: [2.75, 0.32, 0.25], lL: [0, 0], lR: [0, 0], head: [-0.25, 0] },
  wave: { lean: 0, twist: 0, aL: [0.1, 0.12, 0.25], aR: [2.6, 0.5, 0.5], lL: [0, 0], lR: [0, 0], head: [-0.1, 0] },
  // both hands low on the jack handle, pushing down
  jackUp: { lean: 0.3, twist: 0, aL: [0.95, 0.05, 0.25], aR: [0.95, 0.05, 0.25], lL: [0.55, 0.9], lR: [0.2, 0.6], head: [-0.2, 0] },
  jackDown: { lean: 0.7, twist: 0, aL: [0.55, 0.05, 0.15], aR: [0.55, 0.05, 0.15], lL: [0.95, 1.6], lR: [0.5, 1.3], head: [-0.45, 0] },
  // the lollipop held out over the car's nose, then swung up and away
  lolly: { lean: 0.1, twist: 0, aL: [1.25, 0.0, 0.25], aR: [1.42, 0.0, 0.12], lL: [0.25, 0.3], lR: [-0.2, 0.15], head: [-0.1, 0] },
  lollyUp: { lean: -0.05, twist: 0, aL: [2.2, 0.15, 0.5], aR: [2.55, 0.1, 0.25], lL: [0.05, 0.1], lR: [-0.05, 0.05], head: [-0.15, 0] },
};

const _p = {};
// Mix pose b into pose a by k (0..1) and return the mix (a fresh scratch pose).
export function mixPose(a, b, k, out = _p) {
  out.lift = lerp(a.lift || 0, b.lift || 0, k);
  out.lean = lerp(a.lean, b.lean, k);
  out.twist = lerp(a.twist, b.twist, k);
  for (const key of ['aL', 'aR', 'lL', 'lR', 'head']) {
    const x = a[key], y = b[key], o = (out[key] ||= []);
    for (let i = 0; i < x.length; i++) o[i] = lerp(x[i], y[i], k);
  }
  return out;
}

// One stride of a run, ph in radians. speed 0..1 scales the stride.
const _run = { aL: [], aR: [], lL: [], lR: [], head: [] };
export function runPose(ph, speed = 1) {
  const s = Math.sin(ph), k = speed;
  _run.lift = 0.05 * Math.abs(Math.sin(ph)) * k; // both feet off the ground mid-stride
  _run.lean = 0.1 + 0.16 * k;
  _run.twist = -0.12 * s * k;
  // legs half a stride apart; the knee folds as the leg comes through
  _run.lL[0] = 0.15 + 0.75 * s * k; _run.lL[1] = 0.25 + 1.05 * Math.max(0, -Math.cos(ph)) * k;
  _run.lR[0] = 0.15 - 0.75 * s * k; _run.lR[1] = 0.25 + 1.05 * Math.max(0, Math.cos(ph)) * k;
  // arms pump against the legs, elbows bent
  _run.aL[0] = -0.75 * s * k; _run.aL[1] = 0.1; _run.aL[2] = 1.35;
  _run.aR[0] = 0.75 * s * k; _run.aR[1] = 0.1; _run.aR[2] = 1.35;
  _run.head[0] = 0; _run.head[1] = 0;
  return _run;
}

// Shared shapes for every figure.
let SHAPES = null;
function shapes() {
  if (SHAPES) return SHAPES;
  const cap = (r, len, seg = 10) => new THREE.CapsuleGeometry(r, len, 2, seg);
  // Limb ends sit inside joints, gloves or boots. Omit their hidden caps.
  const limb = (r0, r1, len, seg = 8) => new THREE.CylinderGeometry(r0, r1, len, seg, 1, true).translate(0, -len / 2, 0);
  SHAPES = {
    pelvis: cap(0.118, 0.14, 10).rotateZ(Math.PI / 2).scale(1, 0.92, 0.86),
    // chest: wider at the shoulders, flatter front to back
    torso: new THREE.CylinderGeometry(0.205, 0.162, SPINE - 0.06, 12).scale(1, 1, 0.7).translate(0, (SPINE - 0.06) / 2 + 0.02, 0),
    shoulders: cap(0.092, SHOULDER_X * 2 - 0.02, 10).rotateZ(Math.PI / 2).scale(1, 0.92, 0.84),
    belt: new THREE.CylinderGeometry(0.168, 0.168, 0.05, 12).scale(1, 1, 0.72),
    neck: new THREE.CylinderGeometry(0.052, 0.058, 0.09, 10),
    head: new THREE.SphereGeometry(0.098, 14, 10).scale(0.92, 1.12, 1),
    helmet: new THREE.SphereGeometry(0.142, 16, 10).scale(0.96, 1.02, 1.1),
    // tinted visor: a band round the front, just proud of the shell
    visor: new THREE.SphereGeometry(0.1445, 12, 4, Math.PI * 0.5 - 1.02, 2.04, Math.PI * 0.36, Math.PI * 0.21).scale(0.96, 1.02, 1.1),
    // a stripe from the nape over the crown to the top of the visor
    stripe: new THREE.TorusGeometry(0.1428, 0.015, 4, 14, 2.7).rotateY(Math.PI / 2).scale(0.96, 1.02, 1.1),
    chin: new THREE.BoxGeometry(0.15, 0.035, 0.05),
    upper: limb(0.067, 0.056, UPPER),
    fore: limb(0.055, 0.045, FORE),
    joint: new THREE.SphereGeometry(0.058, 8, 4),
    glove: new THREE.SphereGeometry(0.056, 8, 4).scale(0.85, 1.25, 1.05),
    thigh: limb(0.097, 0.074, THIGH, 8),
    shin: limb(0.071, 0.054, SHIN, 8),
    knee: new THREE.SphereGeometry(0.075, 8, 4),
    kneePad: new THREE.SphereGeometry(0.082, 8, 4, 0, TAU, 0, Math.PI * 0.55).rotateX(Math.PI / 2),
    boot: new THREE.BoxGeometry(0.112, FOOT_H, 0.27).translate(0, FOOT_H / 2 - 0.005, 0.06),
    sole: new THREE.BoxGeometry(0.118, 0.022, 0.28).translate(0, 0.006, 0.06),
    panel: new THREE.BoxGeometry(0.22, 0.13, 0.012),
  };
  // Parts that move together and wear the same cloth are one shape, so each is
  // one draw: a figure is 25 draws, not 33.
  const S = SHAPES, ball = (g, k) => g.clone().scale(k, k, k);
  S.chest = mergeGeometries([S.torso, S.shoulders.clone().translate(0, SPINE - 0.07, 0)]);
  // a team panel on the chest and across the back
  const piping = [];
  for (const side of [-1, 1]) {
    piping.push(new THREE.BoxGeometry(0.023, 0.29, 0.025).translate(side * 0.114, 0.279, 0.105));
    piping.push(new THREE.BoxGeometry(0.058, 0.044, 0.185).translate(side * 0.177, SPINE - 0.028, 0));
  }
  S.panels = mergeGeometries([
    ...piping, S.panel.clone().translate(0, SPINE - 0.2, 0.134),
    S.panel.clone().translate(0, SPINE - 0.17, -0.136),
    new THREE.CylinderGeometry(0.085, 0.104, 0.046, 12).translate(0, SPINE - 0.012, 0),
    new THREE.BoxGeometry(0.011, 0.2, 0.015).translate(0, 0.171, 0.128),
  ]);
  // Mould the cuffs, thumbs and boot toes into the existing pieces so all
  // eight teams can still share the same draw calls and wrist targets.
  S.glove = mergeGeometries([
    S.glove, new THREE.CapsuleGeometry(0.021, 0.047, 1, 6).rotateX(-0.52).translate(0, 0.008, 0.049),
    new THREE.CylinderGeometry(0.058, 0.051, 0.067, 10).translate(0, 0.065, 0),
  ]);
  S.boot = mergeGeometries([
    S.boot, new THREE.SphereGeometry(0.056, 8, 4).scale(1, 0.74, 1.2).translate(0, 0.043, 0.146),
    new THREE.CylinderGeometry(0.068, 0.062, 0.102, 8).translate(0, 0.113, 0),
  ]);
  const vents = [S.chin];
  for (const side of [-1, 1]) {
    vents.push(new THREE.CylinderGeometry(0.032, 0.032, 0.016, 8).rotateZ(Math.PI / 2).translate(side * 0.138, 0.1, -0.12));
    for (let i = 0; i < 3; i++) vents.push(new THREE.BoxGeometry(0.008, 0.021, 0.02)
      .rotateZ(side * 0.28).translate(side * (0.017 + 0.014 * i), 0.037, 0.016));
  }
  S.chin = mergeGeometries(vents);
  S.upperArm = mergeGeometries([ball(S.joint, 1.25), S.upper]);
  S.foreArm = mergeGeometries([ball(S.joint, 0.98), S.fore]);
  S.lowerLeg = mergeGeometries([S.knee, S.shin]);
  return SHAPES;
}

// mats: { suit, trim, dark, visor, skin, sole }. helmet: true for a full-face
// helmet (the crew), false for a bare head with hair (mats.hair).
export class Figure {
  constructor(mats, { helmet = true, scale = 1 } = {}) {
    const S = shapes();
    const mesh = (geo, mat, parent, x = 0, y = 0, z = 0, shadow = true) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.castShadow = shadow;
      parent.add(m);
      return m;
    };
    this.group = new THREE.Group();
    this.group.scale.setScalar(scale);
    const body = (this.body = new THREE.Group());
    body.position.y = HIP;
    this.group.add(body);
    mesh(S.pelvis, mats.suit, body, 0, 0.02, 0);
    mesh(S.belt, mats.dark, body, 0, 0.1, 0, false);

    const spine = (this.spine = new THREE.Group());
    spine.position.y = 0.06;
    body.add(spine);
    mesh(S.chest, mats.suit, spine);
    mesh(S.panels, mats.trim, spine, 0, 0, 0, false);
    mesh(S.neck, helmet ? mats.dark : mats.skin, spine, 0, SPINE + 0.005, 0, false);

    const head = (this.head = new THREE.Group());
    head.position.y = SPINE + 0.13;
    spine.add(head);
    if (helmet) {
      mesh(S.helmet, mats.helmet || mats.trim, head, 0, 0.03, 0.005);
      mesh(S.visor, mats.visor, head, 0, 0.03, 0.005, false);
      mesh(S.stripe, mats.suit, head, 0, 0.03, 0.005, false);
      mesh(S.chin, mats.dark, head, 0, -0.07, 0.125, false);
    } else {
      mesh(S.head, mats.skin, head, 0, 0.02, 0);
    }

    const arm = (sx) => {
      const shoulder = new THREE.Group();
      shoulder.position.set(sx * SHOULDER_X, SPINE - 0.075, 0);
      spine.add(shoulder);
      mesh(S.upperArm, mats.suit, shoulder);
      const elbow = new THREE.Group();
      elbow.position.y = -UPPER;
      shoulder.add(elbow);
      mesh(S.foreArm, mats.suit, elbow);
      const hand = new THREE.Group();
      hand.position.y = -FORE;
      elbow.add(hand);
      mesh(S.glove, mats.dark, hand, 0, -0.035, 0);
      return { shoulder, elbow, hand, sx };
    };
    this.armL = arm(1);
    this.armR = arm(-1);

    const leg = (sx) => {
      const hip = new THREE.Group();
      hip.position.set(sx * HIP_X, 0, 0);
      body.add(hip);
      mesh(S.thigh, mats.suit, hip);
      const knee = new THREE.Group();
      knee.position.y = -THIGH;
      hip.add(knee);
      mesh(S.kneePad, mats.dark, knee, 0, -0.005, 0.012, false);
      mesh(S.lowerLeg, mats.suit, knee);
      const foot = new THREE.Group();
      foot.position.y = -SHIN - FOOT_H + 0.005;
      knee.add(foot);
      mesh(S.boot, mats.dark, foot);
      mesh(S.sole, mats.sole || mats.trim, foot, 0, 0, 0, false);
      return { hip, knee, foot, sx };
    };
    this.legL = leg(1);
    this.legR = leg(-1);
    this.pose(POSES.stand);
  }

  // Take up a pose (see POSES). Feet are not pinned: poses are built so they
  // land on the ground.
  pose(p) {
    this.body.position.y = hipHeight(p);
    // the twist is at the waist: the legs stay where they are planted
    this.spine.rotation.set(p.lean, p.twist, 0, 'YXZ');
    this.head.rotation.set(p.head[0] - p.lean * 0.55, p.head[1], 0); // eyes stay up as the back tips over
    for (const [a, v] of [[this.armL, p.aL], [this.armR, p.aR]]) {
      // out to the side first, then swing forward and up: raised arms make a V
      a.shoulder.rotation.set(-v[0], 0, a.sx * v[1], 'XZY');
      a.elbow.rotation.x = -v[2];
    }
    for (const [l, v] of [[this.legL, p.lL], [this.legR, p.lR]]) {
      l.hip.rotation.x = -v[0];
      l.knee.rotation.x = v[1];
      // keep the sole flat-ish on the ground whatever the leg is doing
      l.foot.rotation.x = clampFoot(v[0] - v[1]);
    }
  }

  // Put a hand on a point, so that what he carries is in his hands. target is
  // in the space the figure stands in (its group's parent). The arm's two bones
  // bend to reach it, the elbow down and a little out; too far away, the arm
  // stretches straight towards it. Call after pose(); k (0..1) blends from the
  // pose's own arm to the reach. tool: for something held in the fist that
  // sticks out that many metres along the forearm (a wheel gun): its tip goes
  // on the point, not the hand.
  reach(arm, target, k = 1, tool = 0) {
    if (k <= 0) return;
    // a tool on the forearm's own line just makes the forearm longer
    const sh = arm.shoulder, U = UPPER, F = FORE + (tool || PALM);
    _q0.copy(sh.quaternion);
    const bend0 = arm.elbow.rotation.x;
    const d = _d.copy(target).applyMatrix4(this._toSpine(_m)).sub(sh.position);
    const far = clampTo(d.length(), Math.abs(U - F) + 0.02, U + F - 0.004);
    const bend = Math.PI - Math.acos((U * U + F * F - far * far) / (2 * U * F));
    // hanging loose with that bend, the hand is at _a1 from the shoulder and
    // the elbow sticks out towards _a2; turn those onto the line to the point
    // and onto down-and-out
    _a1.set(0, -U - F * Math.cos(bend), F * Math.sin(bend)).normalize();
    _a2.set(0, -_a1.z, _a1.y);
    _b1.copy(d).normalize();
    _b2.set(arm.sx * 0.45, -1, -0.35);
    _b2.addScaledVector(_b1, -_b1.dot(_b2)).normalize();
    _b3.crossVectors(_b1, _b2);
    _mb.makeBasis(_b1, _b2, _b3).multiply(_ma.makeBasis(_a1, _a2, _X).transpose());
    sh.quaternion.setFromRotationMatrix(_mb);
    arm.elbow.rotation.x = -bend;
    if (k < 1) {
      _q1.copy(sh.quaternion);
      sh.quaternion.copy(_q0).slerp(_q1, k);
      arm.elbow.rotation.x = lerp(bend0, -bend, k);
    }
  }

  // Where a shoulder is, in the space the figure stands in.
  shoulderAt(arm, out) {
    this._toSpine(_m);
    return out.copy(arm.shoulder.position).applyMatrix4(_mi);
  }

  // _m: from the space the figure stands in to the spine's own; _mi: back again
  _toSpine(m) {
    const g = this.group, b = this.body, s = this.spine;
    g.updateMatrix(); b.updateMatrix(); s.updateMatrix();
    _mi.multiplyMatrices(g.matrix, b.matrix).multiply(s.matrix);
    return m.copy(_mi).invert();
  }
}

const PALM = 0.04; // wrist to the middle of the glove
const clampTo = (x, a, b) => Math.max(a, Math.min(b, x));
const _m = new THREE.Matrix4(), _mi = new THREE.Matrix4(), _ma = new THREE.Matrix4(), _mb = new THREE.Matrix4();
const _d = new THREE.Vector3(), _X = new THREE.Vector3(1, 0, 0);
const _a1 = new THREE.Vector3(), _a2 = new THREE.Vector3(), _b1 = new THREE.Vector3(), _b2 = new THREE.Vector3(), _b3 = new THREE.Vector3();
const _q0 = new THREE.Quaternion(), _q1 = new THREE.Quaternion();

// The shin leans by (thigh forward - knee bend); the foot turns back by that
// much, as far as an ankle goes. A kneeling leg's toes point down behind.
// How high the hip joint is in pose p: the lowest of the two soles and the two
// knees (a knee on the ground rests on its pad) sits on the ground.
const KNEE_PAD = 0.08;
export function hipHeight(p) {
  let low = Infinity;
  for (const [fwd, bend] of [p.lL, p.lR]) {
    const knee = -THIGH * Math.cos(fwd), lean = bend - fwd;
    // an ankle only bends so far (clampFoot): past that the boot tips over with
    // the shin, and its toe (0.2 m ahead of the ankle) or heel is the lowest part
    const tip = Math.sin(lean + clampFoot(-lean));
    low = Math.min(low, knee - KNEE_PAD, knee - (SHIN + FOOT_H - 0.005) * Math.cos(lean) - Math.max(0.2 * tip, -0.08 * tip));
  }
  return -low + (p.lift || 0);
}

const clampFoot = (shinLean) => Math.max(-0.9, Math.min(0.75, shinLean)) * 1.0;

// The standard crew kit, in the colours of the car they look after.
export function crewMaterials(color = '#e2362b') {
  const suit = new THREE.MeshStandardMaterial({ color, roughness: 0.62 });
  return {
    suit,
    trim: new THREE.MeshStandardMaterial({ color: 0xf2f4f8, roughness: 0.5 }),
    helmet: new THREE.MeshStandardMaterial({ color: 0xf4f6fa, roughness: 0.22, metalness: 0.1 }),
    dark: new THREE.MeshStandardMaterial({ color: 0x1c1e25, roughness: 0.6 }),
    visor: new THREE.MeshStandardMaterial({ color: 0x173457, roughness: 0.13, metalness: 0.63 }),
    sole: new THREE.MeshStandardMaterial({ color: 0xd9dde4, roughness: 0.7 }),
  };
}
