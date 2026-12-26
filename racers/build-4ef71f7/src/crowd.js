// People in the grandstands: grown-ups and a few children, with real
// proportions (small heads, shoulders, arms that bend at the elbow), who clap,
// cheer, wave, punch the air and look about. The more exciting the moment, the
// more of them join in.
//
// One body mesh per stretch of stand (each person's shirt, trousers, skin and
// hair colours are picked in the shader) plus one mesh per hairstyle, all
// animated in the vertex shader: nothing is uploaded per frame. Chunks are one
// stretch of stand each, so stands behind the camera are culled, and a stretch
// a long way off is drawn with simpler people (see LOD below).
import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { makeCanvas, TAU } from './util.js';

const SHIRTS = ['#ff5a4f', '#2f8cff', '#ffd21f', '#27c9a0', '#ff7a1a', '#8b44e0', '#f4f6fb', '#ff3d7f', '#39c24f', '#f4f6fb', '#27406e', '#59b8e6'];
const WINTER_COATS = ['#e63b3b', '#2368d8', '#f5b81f', '#1fa688', '#ff6e24', '#7a44d6', '#e8eef7', '#d83678', '#2a8f58', '#334d7a', '#3a3f4c'];
const PANTS = ['#2c3f63', '#39465e', '#4c525f', '#6b5542', '#2b2f3a', '#485b7c', '#7a6953', '#c9b995', '#35507f'];
const SKINS = ['#f6d4b3', '#ecc096', '#d9a273', '#a86d44', '#7a4a2b', '#f9dfc5', '#c48a5c'];
const HAIRS = ['#261b14', '#4e3322', '#7a4f2c', '#c88e3d', '#d9b45b', '#a84426', '#8d8884', '#1b1b1f'];
const CAPS = ['#e2362b', '#2f8cff', '#ffd21f', '#27c9a0', '#ff7a1a', '#8b44e0', '#2b2f3a', '#ff3d7f', '#f4f6fb'];
const BEANIES = ['#e2362b', '#2f8cff', '#ffd21f', '#27c9a0', '#ff7a1a', '#b45cff', '#ff4f8b', '#39c24f'];
const CHUNK = 480; // about 48 m of a nine-row stand
// How far away (metres, to the nearest edge of a stretch) the people are drawn
// in full; from there to `far` with every limb but few triangles; beyond that
// as moving silhouettes. Keep the same beat and hop at all three distances.
export const LOD = { near: 22, far: 86 };

// A grown-up is 1.72 m; the rig below is in metres.
const SHOULDER_X = 0.215, SHOULDER_Y = 1.41, UPPER = 0.28, NECK_Y = 1.47, HEAD_Y = 1.6, HEAD_R = 0.105;
// which of a person's colours a piece takes (aRig.x)
const SHIRT = 0, PANTS_ = 1, SKIN = 2, HAIR = 3, PLAIN = 4, SLEEVE = 5; // SLEEVE: shirt if long sleeves, else skin
const FACES = 4; // faces in the texture, one above the other

// A piece of a person, ready to merge: every piece carries the same attributes.
// part: whose colour (above). color: a tint on top (grey shades it).
// arm: +1 left / -1 right, seg: 1 upper arm, 2 forearm and hand. head: turns and grows with the head.
function piece(geo, { part = PLAIN, color = '#ffffff', arm = 0, seg = 0, head = 0, face = false } = {}) {
  const g = geo.index ? geo : mergeVertices(geo);
  if (!g.attributes.normal) g.computeVertexNormals();
  const n = g.attributes.position.count;
  if (!face) {
    // everything but the face looks at a clear corner of the face texture
    const uv = new Float32Array(n * 2).fill(0.03);
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  }
  const c = new THREE.Color(color);
  const col = new Float32Array(n * 3), rig = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    col.set([c.r, c.g, c.b], i * 3);
    rig.set([part, arm, seg, head], i * 4);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('aRig', new THREE.BufferAttribute(rig, 4));
  for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv', 'color', 'aRig'].includes(k)) g.deleteAttribute(k);
  return g;
}

// Four faces, one above the other (the shader picks one per person): a smile,
// a cheer, sunglasses, a beard. Clear everywhere else, so the skin colour shows.
function faceTexture(winter) {
  const W = 256, H = 128;
  const c = makeCanvas(W, H * FACES), g = c.getContext('2d');
  g.clearRect(0, 0, W, H * FACES);
  g.lineCap = 'round';
  const eyes = (y0, dark = '#1d1a20') => {
    for (const sx of [-1, 1]) {
      const ex = 128 + sx * 12, ey = y0 + 61;
      g.fillStyle = '#fbfbf7';
      g.beginPath(); g.ellipse(ex, ey, 5.2, 4.3, 0, 0, TAU); g.fill();
      g.fillStyle = dark;
      g.beginPath(); g.arc(ex + sx * 0.3, ey + 0.3, 2.9, 0, TAU); g.fill();
      g.fillStyle = '#ffffff';
      g.beginPath(); g.arc(ex - 1, ey - 1.1, 0.9, 0, TAU); g.fill();
    }
  };
  const brows = (y0, lift = 0) => {
    g.strokeStyle = 'rgba(45, 31, 24, 0.85)';
    g.lineWidth = 2.1;
    for (const sx of [-1, 1]) {
      const ex = 128 + sx * 12, ey = y0 + 61;
      g.beginPath();
      g.moveTo(ex - 5.5, ey - 7.5 - lift * 0.5);
      g.quadraticCurveTo(ex, ey - 10 - lift, ex + 5.5, ey - 7.5 - lift * 0.5);
      g.stroke();
    }
  };
  const nose = (y0) => {
    g.strokeStyle = 'rgba(120, 70, 50, 0.42)';
    g.lineWidth = 1.7;
    g.beginPath(); g.moveTo(126, y0 + 73.5); g.quadraticCurveTo(128.5, y0 + 76, 131, y0 + 73.5); g.stroke();
  };
  const cheeks = (y0, a = 0.3) => {
    g.fillStyle = `rgba(240, 112, 122, ${a})`;
    for (const sx of [-1, 1]) { g.beginPath(); g.ellipse(128 + sx * 19, y0 + 73, 5.2, 3.6, 0, 0, TAU); g.fill(); }
  };
  const smile = (y0) => {
    g.strokeStyle = '#5a2029';
    g.lineWidth = 2.2;
    g.beginPath(); g.moveTo(120, y0 + 81); g.quadraticCurveTo(128, y0 + 87.5, 136, y0 + 81); g.stroke();
  };
  const cheer = (y0) => {
    g.fillStyle = '#4a1824';
    g.beginPath(); g.ellipse(128, y0 + 84, 6.4, 5.6, 0, 0, TAU); g.fill();
    g.fillStyle = '#ffffff';
    g.fillRect(123.2, y0 + 79.6, 9.6, 2.4);
    g.fillStyle = '#f0728a';
    g.beginPath(); g.ellipse(128, y0 + 87.2, 3.6, 1.9, 0, 0, TAU); g.fill();
  };
  // rows from the top of the canvas; face k (0 at the bottom of the texture) is row FACES - 1 - k
  const row = (k) => (FACES - 1 - k) * H;
  // 0: a smile
  cheeks(row(0), winter ? 0.5 : 0.3); eyes(row(0)); brows(row(0)); nose(row(0)); smile(row(0));
  // 1: cheering
  cheeks(row(1), winter ? 0.5 : 0.3); eyes(row(1)); brows(row(1), 2.5); nose(row(1)); cheer(row(1));
  // 2: sunglasses (ski goggles' cousins in the snow)
  {
    const y0 = row(2);
    cheeks(y0, 0.25);
    g.fillStyle = '#15161c';
    for (const sx of [-1, 1]) { g.beginPath(); g.ellipse(128 + sx * 12, y0 + 60.5, 7.6, 5.6, 0, 0, TAU); g.fill(); }
    g.fillRect(122, y0 + 58, 12, 2.2);
    g.fillRect(96, y0 + 58, 20, 2.2);
    g.fillRect(140, y0 + 58, 20, 2.2);
    g.fillStyle = 'rgba(255,255,255,0.35)';
    for (const sx of [-1, 1]) g.fillRect(128 + sx * 12 - 5, y0 + 57.5, 4, 2);
    nose(y0); smile(y0);
  }
  // 3: a beard
  {
    const y0 = row(3);
    g.fillStyle = 'rgba(58, 40, 30, 0.82)';
    g.beginPath();
    g.moveTo(105, y0 + 70); g.quadraticCurveTo(110, y0 + 78, 119, y0 + 77.5);
    g.quadraticCurveTo(128, y0 + 74.5, 137, y0 + 77.5); g.quadraticCurveTo(146, y0 + 78, 151, y0 + 70);
    g.quadraticCurveTo(150, y0 + 100, 128, y0 + 103); g.quadraticCurveTo(106, y0 + 100, 105, y0 + 70);
    g.fill();
    eyes(y0); brows(y0, 1.5); nose(y0); cheer(y0);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function buildParts(winter) {
  const cyl = (rt, rb, h, seg, open = false) => new THREE.CylinderGeometry(rt, rb, h, seg, 1, open);
  const ball = (r, w, h, ...rest) => new THREE.SphereGeometry(r, w, h, ...rest);
  const body = [];
  for (const sx of [-1, 1]) {
    // shoes, legs
    body.push(piece(new THREE.BoxGeometry(0.1, 0.075, 0.25).translate(sx * 0.092, 0.038, 0.035), { color: sx > 0 ? '#e8e9ee' : '#e2e3e9' }));
    body.push(piece(cyl(0.086, 0.056, 0.8, 6, true).translate(sx * 0.092, 0.47, 0), { part: PANTS_ }));
    // arm: short sleeve, forearm, hand (the shader swings them from the shoulder and the elbow)
    body.push(piece(cyl(0.05, 0.043, UPPER, 5).translate(sx * SHOULDER_X, SHOULDER_Y - UPPER / 2, 0), { part: SHIRT, arm: sx, seg: 1 }));
    body.push(piece(cyl(0.039, 0.031, 0.25, 5).translate(sx * SHOULDER_X, SHOULDER_Y - UPPER - 0.125, 0), { part: SLEEVE, arm: sx, seg: 2 }));
    body.push(piece(new THREE.IcosahedronGeometry(0.043, 0).scale(0.8, 1.2, 1).translate(sx * SHOULDER_X, SHOULDER_Y - UPPER - 0.285, 0), { part: SKIN, arm: sx, seg: 2 }));
  }
  // hips (a coat comes down over them), chest, shoulders
  body.push(piece(cyl(0.155, 0.165, 0.22, 8).scale(1.08, 1, 0.72).translate(0, 0.93, 0), { part: winter ? SHIRT : PANTS_, color: winter ? '#f1f1f1' : '#ffffff' }));
  body.push(piece(cyl(0.176, 0.15, 0.42, 8).scale(1.12, 1, 0.68).translate(0, 1.21, 0), { part: SHIRT }));
  body.push(piece(new THREE.CapsuleGeometry(0.072, 0.3, 2, 6).rotateZ(Math.PI / 2).scale(1, 1, 0.95).translate(0, 1.395, 0), { part: SHIRT }));
  // neck and head; the face is on the front of the head (+Z, u = 0.5)
  body.push(piece(cyl(0.043, 0.05, 0.12, 6, true).translate(0, 1.485, 0), { part: SKIN, color: '#f2ebe6' }));
  const face = piece(ball(HEAD_R, 10, 8).rotateY(-Math.PI / 2).scale(0.94, 1.14, 1).translate(0, HEAD_Y, 0), { part: SKIN, head: 1, face: true });
  // Ears and a projected nose turn with the face. Taper the jaw below the
  // cheeks, keeping the hairline at the same height for all the hats.
  body.push(face);
  const pos = face.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const jaw = Math.max(0, (HEAD_Y - pos.getY(i)) / HEAD_R);
    pos.setX(i, pos.getX(i) * (1 - 0.24 * jaw));
  }
  face.computeVertexNormals();
  body.push(piece(new THREE.OctahedronGeometry(0.019).scale(0.8, 1.4, 1).translate(0, HEAD_Y - 0.018, 0.103), { part: SKIN, head: 1 }));
  for (const side of [-1, 1]) {
    body.push(piece(new THREE.OctahedronGeometry(0.021).scale(0.8, 1.45, 1).translate(side * 0.096, HEAD_Y - 0.012, 0), { part: SKIN, head: 1 }));
    body.push(piece(cyl(0.052, 0.05, 0.035, 5, true).translate(side * SHOULDER_X, SHOULDER_Y - 0.242, 0), { arm: side, seg: 1, color: '#f8f5eb' }));
  }
  body.push(piece(cyl(0.079, 0.105, 0.04, 8, true).translate(0, 1.455, 0), { part: SHIRT, color: '#b1b6c3' }));
  if (winter) {
    // a scarf in the hat's colour
    body.push(piece(new THREE.TorusGeometry(0.075, 0.034, 4, 8).rotateX(Math.PI / 2).translate(0, 1.475, 0), { part: HAIR, color: '#eef1f6' }));
    body.push(piece(new THREE.BoxGeometry(0.07, 0.2, 0.035).translate(0.05, 1.37, 0.115), { part: HAIR, color: '#eef1f6' }));
  }

  // --- hair and hats (each its own mesh); they turn with the head
  const hr = HEAD_R * 1.09, hy = HEAD_Y + 0.012;
  // Tilt the hairline back around the centre of the skull. Longer styles
  // drop behind the ears while the forehead stays clear of the eyes.
  const top = (cover, sy = 1.14) => piece(ball(hr, 9, 4, 0, TAU, 0, Math.PI * cover)
    .rotateX(-Math.PI * (cover - 0.39)).scale(0.96, sy, 1.02).translate(0, hy, 0), { part: HAIR, head: 1 });
  const bit = (geo, color = '#ffffff') => piece(geo, { part: HAIR, head: 1, color });
  const shortHair = mergeGeometries([
    top(0.56),
    bit(ball(0.05, 5, 3).scale(1.5, 0.6, 0.9).translate(0.01, HEAD_Y + 0.105, 0.06)), // a fringe
  ]);
  const longHair = mergeGeometries([
    top(0.6),
    bit(ball(0.1, 7, 5).scale(1.02, 1.5, 0.62).translate(0, HEAD_Y - 0.085, -0.06), '#f1f1f1'), // down to the shoulders
  ]);
  const ponytail = mergeGeometries([
    top(0.57),
    bit(ball(0.05, 5, 4).scale(0.8, 1.7, 0.8).translate(0, HEAD_Y - 0.02, -0.135), '#f1f1f1'),
  ]);
  const cap = mergeGeometries([
    top(0.5, 1.2),
    bit(new THREE.CylinderGeometry(0.085, 0.088, 0.014, 8).scale(1, 1, 0.95).rotateX(0.04).translate(0, HEAD_Y + 0.059, 0.11), '#e4e6ec'), // the peak
  ]);
  const beanie = mergeGeometries([
    top(0.55, 1.28),
    bit(new THREE.TorusGeometry(hr * 0.94, 0.024, 4, 9).rotateX(Math.PI / 2).translate(0, HEAD_Y + 0.061, -0.006), '#e9edf3'),
    bit(new THREE.IcosahedronGeometry(0.036, 0).translate(0, HEAD_Y + 0.155, -0.006)),
  ]);
  const earFlaps = mergeGeometries([
    top(0.54, 1.2),
    bit(new THREE.BoxGeometry(0.03, 0.1, 0.07).translate(0.104, HEAD_Y - 0.02, -0.005), '#e5e9f0'),
    bit(new THREE.BoxGeometry(0.03, 0.1, 0.07).translate(-0.104, HEAD_Y - 0.02, -0.005), '#e5e9f0'),
    bit(new THREE.BoxGeometry(0.15, 0.045, 0.03).translate(0, HEAD_Y + 0.062, 0.1), '#f0f4fa'),
  ]);
  // share: how many people in a hundred wear it (the rest are bald, or their hair is cut very short)
  const tops = winter
    ? [{ geo: beanie, palette: BEANIES, share: 46 }, { geo: earFlaps, palette: BEANIES, share: 22 }, { geo: shortHair, palette: HAIRS, share: 14 }, { geo: longHair, palette: HAIRS, share: 16 }]
    : [{ geo: cap, palette: CAPS, share: 24 }, { geo: shortHair, palette: HAIRS, share: 34 }, { geo: longHair, palette: HAIRS, share: 24 }, { geo: ponytail, palette: HAIRS, share: 13 }];
  return { bodyGeo: mergeGeometries(body), tops };
}

// In the middle rows use open triangular sleeves and legs. The two halves
// of each arm still turn at the elbow. The last few pixels include the hand.
function buildFarParts(winter) {
  const tube = (rt, rb, h) => new THREE.CylinderGeometry(rt, rb, h, 3, 1, true);
  const mid = [];
  for (const sx of [-1, 1]) {
    mid.push(piece(tube(0.105, 0.07, 0.89).translate(sx * 0.092, 0.445, 0), { part: PANTS_ }));
    mid.push(piece(tube(0.064, 0.053, UPPER).translate(sx * SHOULDER_X, SHOULDER_Y - UPPER / 2, 0), { part: SHIRT, arm: sx, seg: 1 }));
    mid.push(piece(tube(0.05, 0.044, 0.32).translate(sx * SHOULDER_X, SHOULDER_Y - UPPER - 0.16, 0), { part: SLEEVE, arm: sx, seg: 2 }));
  }
  mid.push(piece(new THREE.CylinderGeometry(0.21, 0.16, 0.61, 4, 1, true).rotateY(Math.PI / 4)
    .scale(1.38, 1, 0.85).translate(0, 1.15, 0), { part: SHIRT }));
  mid.push(piece(new THREE.SphereGeometry(HEAD_R, 4, 3).rotateY(-Math.PI / 2)
    .scale(1.03, 1.37, 1.08).translate(0, 1.585, 0), { part: SKIN, head: 1, face: true }));
  mid.push(piece(new THREE.SphereGeometry(HEAD_R * 1.2, 4, 2, 0, TAU, 0, Math.PI * 0.42)
    .scale(1, winter ? 1.37 : 1.18, 1).translate(0, HEAD_Y, -0.009), { part: HAIR, head: 1 }));
  // Raised arms reach 40 cm either side of the seat centre.
  return { midGeo: mergeGeometries(mid), farGeo: new THREE.PlaneGeometry(0.82, 2.05).translate(0, 1.025, 0) };
}

// Below about 15 pixels tall, draw a moving silhouette on a single quad.
// It faces the camera even when looking down a row of seats. Keep the same
// feet, colours, build, gesture, beat and jump as the jointed figure.
function distantFans(uniforms) {
  const mat = new THREE.MeshBasicMaterial();
  const varyings = `
    varying vec2 vLocal, vHands;
    varying vec3 vShirt, vPants, vSkin, vHair;
    varying float vHead;
  `;
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = varyings + `
      attribute vec3 aShirt, aPants, aSkin, aHair;
      attribute vec4 aAnim;
      attribute vec2 aBuild;
      uniform float uClock, uExcite, uSlow;
    ` + sh.vertexShader.replace('#include <project_vertex>', `
      float ph = aAnim.x, kind = aAnim.z;
      float act = smoothstep(aAnim.y, aAnim.y + 0.22, uExcite);
      float beat = uClock * (0.82 + 0.36 * fract(ph * 3.7)) + ph;
      float hop = abs(sin(beat)) * act * uExcite * (kind > 0.5 && kind < 1.5 ? 0.17 : 0.03);
      vec2 hands = kind < 0.5 ? vec2(1.32) : kind < 1.5 ? vec2(1.98)
                 : kind < 2.5 ? vec2(0.88, 1.92) : vec2(1.7 + 0.27 * sin(beat * 2.0), 0.96);
      vHands = mix(vec2(0.84), hands, act);
      vShirt = aShirt; vPants = aPants; vHair = aHair; vSkin = aSkin;
      vHead = aBuild.x;
      vLocal = position.xy;
      vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(0., position.y + hop, 0., 1.);
      mvPosition.x += (position.x + sin(uSlow * 0.9 + ph) * 0.018 * position.y) * length(instanceMatrix[0].xyz);
      gl_Position = projectionMatrix * mvPosition;
    `);
    sh.fragmentShader = varyings + sh.fragmentShader.replace('#include <color_fragment>', `
      float x = abs(vLocal.x), y = vLocal.y;
      float hand = vLocal.x < 0.0 ? vHands.x : vHands.y;
      vec2 head = vec2(x, y - 1.47) / vHead - vec2(0., 0.13);
      if (length(head) < 0.127) diffuseColor.rgb = head.y > 0.046 ? vHair : vSkin;
      else if (x < 0.19 && y < 1.46) diffuseColor.rgb = y < 0.99 ? vPants : vShirt;
      else if (abs(x - 0.215 - abs(y - 1.4) * 0.22) < 0.06 && (y - hand) * (y - 1.4) <= 0.)
        diffuseColor.rgb = abs(y - hand) < 0.22 ? vSkin : vShirt;
      else discard;
      diffuseColor.rgb *= 0.72 + 0.18 * y;
    `);
  };
  mat.customProgramCacheKey = () => 'distant-fans';
  return mat;
}

const VERT = /* glsl */ `
attribute vec4 aRig;   // whose colour, arm side, arm segment, head
attribute vec3 aShirt;
attribute vec3 aPants;
attribute vec3 aSkin;
attribute vec3 aHair;
attribute vec4 aAnim;  // phase, how much it takes to get them going, what they do, which face
attribute vec2 aBuild; // head size, long sleeves
uniform float uClock;  // the beat: faster when the crowd is excited
uniform float uSlow;   // plain seconds
uniform float uExcite;
vec3 cRx(vec3 v, float a) { float c = cos(a), s = sin(a); return vec3(v.x, v.y * c - v.z * s, v.y * s + v.z * c); }
vec3 cRy(vec3 v, float a) { float c = cos(a), s = sin(a); return vec3(v.x * c + v.z * s, v.y, -v.x * s + v.z * c); }
vec3 cRz(vec3 v, float a) { float c = cos(a), s = sin(a); return vec3(v.x * c - v.y * s, v.x * s + v.y * c, v.z); }
// Move one vertex (and its normal) of a person into their pose right now.
void crowdPose(inout vec3 p, inout vec3 n) {
  float ph = aAnim.x, kind = aAnim.z;
  // the keen ones are always at it; the rest join in as things hot up
  float act = smoothstep(aAnim.y, aAnim.y + 0.22, uExcite);
  float beat = uClock * (0.82 + 0.36 * fract(ph * 3.7)) + ph;
  float up = 0.5 + 0.5 * sin(beat * 2.0);
  if (aRig.w > 0.5) {
    // the head: its size (children's are bigger for their bodies), and a look about
    float hs = aBuild.x;
    p = vec3(p.x * hs, ${NECK_Y.toFixed(3)} + (p.y - ${NECK_Y.toFixed(3)}) * hs, p.z * hs);
    float yaw = sin(uSlow * (0.45 + 0.5 * fract(ph * 1.3)) + ph * 2.0) * 0.5 * (1.0 - 0.45 * act);
    p = cRy(p, yaw);
    n = cRy(n, yaw);
  }
  if (abs(aRig.y) > 0.5) {
    float side = aRig.y;
    // at rest: arms by their sides
    float raise = 0.06, spread = 0.1, bend = 0.2, twist = 0.0;
    float r2, s2, b2, t2;
    if (kind < 0.5) {
      // clapping, in front of the chest
      r2 = 0.55; s2 = 0.02; b2 = 1.55; t2 = 0.36 + 0.36 * up;
    } else if (kind < 1.5) {
      // both arms in the air
      r2 = 2.72 + 0.2 * sin(beat + side); s2 = 0.36; b2 = 0.28 + 0.3 * up; t2 = 0.0;
    } else if (kind < 2.5) {
      // a big wave with one arm
      if (side > 0.0) { r2 = 2.55; s2 = 0.32 + 0.36 * sin(beat * 1.5); b2 = 0.4; t2 = 0.0; }
      else { r2 = 0.1; s2 = 0.12; b2 = 0.3; t2 = 0.0; }
    } else {
      // punching the air with the other one
      if (side < 0.0) { r2 = 1.75 + 0.95 * up; s2 = 0.14; b2 = 1.5 - 1.15 * up; t2 = 0.0; }
      else { r2 = 0.3; s2 = 0.08; b2 = 0.9; t2 = 0.3; }
    }
    raise = mix(raise, r2, act); spread = mix(spread, s2, act); bend = mix(bend, b2, act); twist = mix(twist, t2, act);
    vec3 sh = vec3(side * ${SHOULDER_X.toFixed(3)}, ${SHOULDER_Y.toFixed(3)}, 0.0);
    vec3 q = p - sh;
    if (aRig.z > 1.5) {
      // forearm and hand: bend at the elbow
      vec3 el = vec3(0.0, -${UPPER.toFixed(3)}, 0.0);
      q = el + cRx(q - el, -bend);
      n = cRx(n, -bend);
    }
    // turn the forearm inwards, out to the side, then swing forward and up
    q = cRx(cRz(cRy(q, -side * twist), side * spread), -raise);
    n = cRx(cRz(cRy(n, -side * twist), side * spread), -raise);
    p = sh + q;
  }
  // everyone: a bob on the beat (a real hop for the ones with their arms up), and a sway
  float hop = abs(sin(beat)) * act * uExcite * (kind > 0.5 && kind < 1.5 ? 0.17 : 0.03);
  // Shift weight at the waist, leaving shoes planted between jumps.
  float lean = smoothstep(0.82, 1.55, p.y);
  p.z += lean * (0.036 + 0.035 * sin(ph + uSlow * 1.3) + 0.044 * act * up);
  p.y += hop;
  p.x += sin(uSlow * 0.9 + ph) * 0.018 * p.y;
}
`;

// spots: flat [x, y, z, yaw, ...] seat positions and facing angles (yaw points
// +Z toward the road), in order along the stands so each chunk is one stretch.
// Returns { count, update(dt, excite) }.
export function buildCrowd(scene, spots, rnd, { winter = false } = {}) {
  // uClock runs faster when the crowd is excited (kept on the CPU so a change
  // of pace never makes anyone jump mid-clap)
  const uniforms = { uClock: { value: 0 }, uSlow: { value: 0 }, uExcite: { value: 0.2 } };
  const mat = new THREE.MeshBasicMaterial({ vertexColors: true, map: faceTexture(winter) });
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = VERT + 'varying vec3 vLight;\n' + sh.vertexShader
      // which face
      .replace('#include <uv_vertex>', `#include <uv_vertex>
        #ifdef USE_MAP
          vMapUv.y = (vMapUv.y + aAnim.w) / ${FACES.toFixed(1)};
        #endif`)
      // whose colour
      .replace('#include <color_vertex>', `#include <color_vertex>
        vColor.rgb *= aRig.x < 0.5 ? aShirt : aRig.x < 1.5 ? aPants : aRig.x < 2.5 ? aSkin : aRig.x < 3.5 ? aHair
          : aRig.x < 4.5 ? vec3(1.0) : (aBuild.y > 0.5 ? aShirt : aSkin);`)
      // Matte figures receive no moving shadows. Evaluate the sky and the
      // fixed sun on the posed vertices, with no environment-map sampling.
      .replace('#include <begin_vertex>', `
        vec3 transformed = position, n = normal;
        crowdPose(transformed, n);
        n = normalize(mat3(instanceMatrix) * n);
        float sun = max(0., dot(n, vec3(0.821, 0.407, 0.400)));
        vLight = vec3(0.65, 0.55, 0.49) + n.y * vec3(0.12, 0.20, 0.30)
               + sun * vec3(1.04, 0.75, 0.44);
      `);
    // the face is painted over the skin colour, not multiplied into it
    sh.fragmentShader = 'varying vec3 vLight;\n' + sh.fragmentShader
      .replace('#include <map_fragment>', '')
      .replace('#include <color_fragment>', `#include <color_fragment>
        #ifdef USE_MAP
          vec4 sampledFace = texture2D( map, vMapUv );
          diffuseColor.rgb = mix( diffuseColor.rgb, sampledFace.rgb, sampledFace.a ) * vLight;
        #endif`);
  };
  mat.customProgramCacheKey = () => 'crowd-people';

  const { bodyGeo, tops } = buildParts(winter);
  const farMat = distantFans(uniforms);
  const { midGeo, farGeo } = buildFarParts(winter);
  const stride = 4;
  const count = Math.floor(spots.length / stride);
  const palette = list => list.map(hex => new THREE.Color(hex));
  const shirts = palette(winter ? WINTER_COATS : SHIRTS), pants = palette(PANTS);
  const skin = palette(SKINS), hair = palette(HAIRS), hats = tops.map(t => palette(t.palette));
  const pick = list => list[Math.floor(rnd() * list.length)];

  // One interleaved upload per group for all six traits. Keep the matrix
  // separate as Three also reads it from the CPU for instanced culling.
  const PER_PERSON = [
    ['aShirt', 3, 0], ['aPants', 3, 3], ['aSkin', 3, 6],
    ['aHair', 3, 9], ['aAnim', 4, 12], ['aBuild', 2, 16],
  ];
  const width = 18;
  // Only the per-seat attributes differ between stretches. Share the static
  // vertex buffers too, as the entire stand is disposed of together.
  const stretch = (base) => {
    const g = new THREE.BufferGeometry().setIndex(base.index);
    for (const [name, attr] of Object.entries(base.attributes)) g.setAttribute(name, attr);
    return g;
  };
  // Write the whole row straight into GPU-ready arrays. Only hairstyles
  // need a subset. They share the row's conservative animation bounds.
  const makeMesh = (baseGeo, matrices, traits, sphere, who = null) => {
    const g = stretch(baseGeo);
    const sub = (src, size) => {
      if (!who) return src;
      const out = new Float32Array(who.length * size);
      for (let j = 0; j < who.length; j++) for (let e = 0; e < size; e++) out[j * size + e] = src[who[j] * size + e];
      return out;
    };
    const data = new THREE.InstancedInterleavedBuffer(sub(traits, width), width);
    for (const [name, size, offset] of PER_PERSON) {
      g.setAttribute(name, new THREE.InterleavedBufferAttribute(data, size, offset));
    }
    const mesh = new THREE.InstancedMesh(g, mat, 0);
    mesh.instanceMatrix = new THREE.InstancedBufferAttribute(sub(matrices, 16), 16);
    mesh.count = mesh.instanceMatrix.count;
    mesh.boundingSphere = sphere;
    scene.add(mesh);
    return mesh;
  };
  // The same people as `like` (a mesh of everyone in the chunk) in another
  // shape: it uses that mesh's per-person data, so nothing is stored twice.
  const sameAs = (like, baseGeo, material = mat) => {
    const g = stretch(baseGeo);
    for (const [name] of PER_PERSON) g.setAttribute(name, like.geometry.getAttribute(name));
    const mesh = new THREE.InstancedMesh(g, material, 0);
    mesh.count = like.count;
    mesh.instanceMatrix = like.instanceMatrix;
    mesh.boundingSphere = like.boundingSphere;
    mesh.visible = false;
    scene.add(mesh);
    return mesh;
  };
  const chunks = []; // { sphere, full: [meshes], mid, far, level }

  for (let i0 = 0; i0 < count;) {
    // Seat order jumps across the track between grandstands. A group that
    // spans that gap can appear close even with every seat behind the camera.
    let n = 1;
    while (n < CHUNK && i0 + n < count) {
      const j = (i0 + n) * stride;
      const dx = spots[j] - spots[j - stride], dz = spots[j + 2] - spots[j + 2 - stride];
      if (dx * dx + dz * dz > 32 ** 2) break;
      n++;
    }
    const matrices = new Float32Array(n * 16), traits = new Float32Array(n * width);
    const bounds = new THREE.Box3(), point = new THREE.Vector3(), wearing = tops.map(() => []);
    for (let k = 0; k < n; k++) {
      const i = (i0 + k) * stride;
      // one in eight is a child: smaller all over, with a bigger head for their body
      const child = rnd() < 0.125;
      const tall = child ? 0.6 + rnd() * 0.14 : 0.93 + rnd() * 0.15;
      const broad = child ? tall * 1.1 : tall * (1.0 + rnd() * 0.22);
      const yaw = spots[i + 3] + (rnd() - 0.5) * 0.34;
      const cos = Math.cos(yaw) * broad, sin = Math.sin(yaw) * broad;
      const a = matrices, j = k * 16, h = k * width;
      a[j] = a[j + 10] = cos;
      a[j + 2] = -sin;
      a[j + 5] = tall;
      a[j + 8] = sin;
      a[j + 12] = spots[i];
      a[j + 13] = spots[i + 1];
      a[j + 14] = spots[i + 2];
      a[j + 15] = 1;
      bounds.expandByPoint(point.fromArray(spots, i));
      pick(shirts).toArray(traits, h);
      pick(pants).toArray(traits, h + 3);
      pick(skin).toArray(traits, h + 6);
      // hair or hat: tops[] by share, and a few with none
      let style = -1, roll = rnd() * 100;
      for (let t = 0; t < tops.length; t++) {
        if (roll < tops[t].share) { style = t; break; }
        roll -= tops[t].share;
      }
      if (style >= 0) wearing[style].push(k);
      pick(style >= 0 ? hats[style] : hair).toArray(traits, h + 9);
      // nothing on their head: from far away, where everyone has a cap of hair,
      // theirs is the colour of their skin (in the snow the scarf has this colour, so there it stays)
      if (style < 0 && !winter) traits.copyWithin(h + 9, h + 6, h + 9);
      // what they do: clap (most), both arms up, wave, punch the air
      const r = rnd();
      const kind = r < 0.46 ? 0 : r < 0.7 ? 1 : r < 0.85 ? 2 : 3;
      // the face: smiling, cheering, sunglasses, beard (grown-ups only)
      const f = rnd();
      const face = child ? (f < 0.5 ? 0 : 1) : f < 0.36 ? 0 : f < 0.72 ? 1 : f < (winter ? 0.8 : 0.9) ? 2 : 3;
      traits[h + 12] = rnd() * TAU;
      traits[h + 13] = 0.02 + rnd() * 0.76;
      traits[h + 14] = kind;
      traits[h + 15] = face;
      traits[h + 16] = child ? 1.34 : 1.08 + rnd() * 0.1;
      traits[h + 17] = winter || rnd() < 0.3 ? 1 : 0;
    }
    i0 += n;
    const sphere = bounds.getBoundingSphere(new THREE.Sphere());
    sphere.radius += 2.7; // adult with raised hands at the top of a jump
    const body = makeMesh(bodyGeo, matrices, traits, sphere);
    const full = [body];
    tops.forEach((top, t) => { if (wearing[t].length) full.push(makeMesh(top.geo, matrices, traits, sphere, wearing[t])); });
    chunks.push({ bounds, sphere, full, mid: sameAs(body, midGeo), far: sameAs(body, farGeo, farMat), level: 0 });
  }

  bodyGeo.dispose();
  midGeo.dispose();
  farGeo.dispose();
  for (const t of tops) t.geo.dispose();

  // A long row may pass right behind the camera while only its far end
  // is in view. Only promote a whole row when a visible fan needs that detail.
  const fan = new THREE.Sphere(new THREE.Vector3(), 1.8);
  const visibleLevel = (chunk, eye, frustum) => {
    const d = chunk.bounds.distanceToPoint(eye);
    if (d >= LOD.far) return 2;
    if (!frustum) return d < LOD.near ? 0 : 1;
    const seats = chunk.full[0].instanceMatrix.array;
    let level = 2;
    for (let i = 12; i < seats.length; i += 16) {
      fan.center.fromArray(seats, i);
      const dist = fan.center.distanceToSquared(eye);
      if (dist >= (level === 2 ? LOD.far : LOD.near) ** 2) continue;
      fan.center.y += 1.1; // allow for heads, raised hands and jumping
      if (!frustum.intersectsSphere(fan)) continue;
      if (dist < LOD.near ** 2) return 0;
      if (d >= LOD.near) return 1;
      level = 1;
    }
    return level;
  };

  return {
    count,
    chunks,
    // eye: where the camera is (a Vector3); without it everyone is drawn in full
    update(dt, excite, eye = null, frustum = null) {
      const e = (uniforms.uExcite.value += (excite - uniforms.uExcite.value) * Math.min(1, dt * 2));
      uniforms.uClock.value += dt * (3.2 + e * 4.4);
      uniforms.uSlow.value += dt;
      for (const c of chunks) {
        const level = eye ? visibleLevel(c, eye, frustum) : 0;
        if (level === c.level) continue;
        c.level = level;
        for (const m of c.full) m.visible = level === 0;
        c.mid.visible = level === 1;
        c.far.visible = level === 2;
      }
    },
  };
}
