// The Johan Cup and its prize-giving: a big golden cup with swoopy handles, a
// chequered band, a ring of gems (one in every racer's colour) and a winged
// racing wheel on the lid, standing on a black-lacquer plinth with an engraved
// plaque. At the end of the cup it flies down out of the sky in a beam of
// light onto the champion, who stands on the top step of a podium.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { makeCanvas, clamp, lerp, smoothstep, TAU } from './util.js';
import { Track } from './track.js';

const FONT = '"Arial Rounded MT Bold", "Avenir Next", "Helvetica Neue", Arial, sans-serif';
const INK = '#1b1220';

function tex(canvas, aniso = 8) {
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = aniso;
  return t;
}

// A brushed-gold plate with the words engraved in it.
function plaqueTexture(top, bottom, bottomColor, texture = tex(makeCanvas(512, 256))) {
  const W = 1024, H = 512, g = texture.image.getContext('2d');
  g.setTransform(0.5, 0, 0, 0.5, 0, 0);
  g.clearRect(0, 0, W, H);
  const grad = g.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, '#fff2b0');
  grad.addColorStop(0.35, '#ffcf4a');
  grad.addColorStop(0.7, '#e0a020');
  grad.addColorStop(1, '#ffe08a');
  g.fillStyle = grad;
  g.beginPath();
  g.roundRect(0, 0, W, H, 70);
  g.fill();
  g.strokeStyle = '#8a5a08';
  g.lineWidth = 18;
  g.beginPath();
  g.roundRect(26, 26, W - 52, H - 52, 52);
  g.stroke();
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const write = (text, y, size, fill) => {
    g.font = `900 ${size}px ${FONT}`;
    while (g.measureText(text).width > W * 0.84) g.font = `900 ${(size -= 4)}px ${FONT}`;
    g.fillStyle = 'rgba(255,255,255,0.55)'; // the lit edge of the engraving
    g.fillText(text, W / 2 + 3, y + 4);
    g.fillStyle = fill;
    g.fillText(text, W / 2, y);
  };
  write(top, bottom ? H * 0.38 : H * 0.52, bottom ? 190 : 230, '#4a2a04');
  if (bottom) {
    g.font = `900 120px ${FONT}`;
    write(bottom, H * 0.74, 120, bottomColor || '#4a2a04');
  }
  texture.needsUpdate = true;
  return texture;
}

// Black and white squares that wrap round the bowl.
function checkerTexture() {
  const cols = 28, rows = 2, s = 48, c = makeCanvas(cols * s, rows * s), g = c.getContext('2d');
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      g.fillStyle = (x + y) % 2 ? '#111016' : '#fbfbff';
      g.fillRect(x * s, y * s, s, s);
    }
  }
  const t = tex(c);
  t.wrapS = THREE.RepeatWrapping;
  return t;
}

// A five-pointed gold star decal for the side faces of the plinth.
function starTexture() {
  const S = 128, c = makeCanvas(S, S), g = c.getContext('2d');
  g.translate(S / 2, S / 2);
  g.beginPath();
  for (let k = 0; k < 10; k++) {
    const r = k % 2 ? S * 0.19 : S * 0.44, a = (k / 10) * TAU - Math.PI / 2;
    g.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  g.closePath();
  const grad = g.createLinearGradient(0, -S / 2, 0, S / 2);
  grad.addColorStop(0, '#fff3b8');
  grad.addColorStop(1, '#e8a417');
  g.fillStyle = grad;
  g.fill();
  g.lineWidth = 5;
  g.strokeStyle = '#8a5a08';
  g.stroke();
  return tex(c);
}

// A soft round glow, for the halo round the cup.
function glowTexture() {
  const S = 128, c = makeCanvas(S, S), g = c.getContext('2d');
  const grad = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  grad.addColorStop(0, 'rgba(255,240,190,1)');
  grad.addColorStop(0.25, 'rgba(255,214,110,0.55)');
  grad.addColorStop(0.6, 'rgba(255,190,60,0.15)');
  grad.addColorStop(1, 'rgba(255,190,60,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, S, S);
  return tex(c);
}

// A soft shaft of light: brightest down the middle, fading at its edges and
// towards the sky.
function beamMaterial() {
  const m = new THREE.ShaderMaterial({
    uniforms: { opacity: { value: 0 }, color: { value: new THREE.Color(1.6, 1.3, 0.7) } },
    vertexShader: /* glsl */ `
      varying vec3 vN; varying vec3 vV; varying float vY;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vN = normalize(normalMatrix * normal);
        vV = normalize(-mv.xyz);
        vY = uv.y;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform float opacity; uniform vec3 color;
      varying vec3 vN; varying vec3 vV; varying float vY;
      void main() {
        float face = pow(abs(dot(normalize(vN), normalize(vV))), 2.5);
        float a = face * (1.0 - smoothstep(0.35, 1.0, vY)) * opacity;
        gl_FragColor = vec4(color * a, a);
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  return m;
}

// A big number for the front of a podium step.
function numberTexture(n, fill) {
  const S = 128, c = makeCanvas(S, S), g = c.getContext('2d');
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = `900 italic 115px ${FONT}`;
  g.lineJoin = 'round';
  g.lineWidth = 13;
  g.strokeStyle = INK;
  g.strokeText(String(n), S / 2, S * 0.56);
  g.fillStyle = fill;
  g.fillText(String(n), S / 2, S * 0.56);
  return tex(c);
}

// One wing of the winged wheel: a swept shape with rounded feathers along the
// trailing edge. x runs out from the wheel, y up.
function wingShape() {
  const s = new THREE.Shape();
  s.moveTo(0, -0.02);
  s.bezierCurveTo(0.18, 0.2, 0.46, 0.4, 0.84, 0.52); // leading edge up to the tip
  const feathers = [[0.84, 0.52], [0.7, 0.3], [0.54, 0.2], [0.38, 0.1], [0.22, 0.0], [0.06, -0.12]];
  for (let k = 1; k < feathers.length; k++) {
    const [x0, y0] = feathers[k - 1], [x1, y1] = feathers[k];
    // each feather bulges down and out
    s.quadraticCurveTo((x0 + x1) / 2 + 0.05, Math.min(y0, y1) - 0.12, x1, y1);
  }
  s.lineTo(0, -0.02);
  return s;
}

// The Johan Cup itself, about 2.4 m tall, standing on y = 0, facing +z.
// winner: { name, color } engraved on the plaque. env: environment map for the shine.
export function buildJohanCup({ winner = null, colors = [], env = null } = {}) {
  const group = new THREE.Group();
  group.name = 'JohanCup';
  const gold = new THREE.MeshPhysicalMaterial({
    color: 0xffb52e, metalness: 1, roughness: 0.2, clearcoat: 0.6, clearcoatRoughness: 0.08,
    envMap: env, envMapIntensity: 1.25, emissive: 0x1a0c00, emissiveIntensity: 0.2,
  });
  const lacquer = new THREE.MeshPhysicalMaterial({ color: 0x25142f, roughness: 0.22, metalness: 0.1, clearcoat: 1, clearcoatRoughness: 0.05, envMap: env, envMapIntensity: 1.2 });
  const rubber = new THREE.MeshStandardMaterial({ color: 0x18161c, roughness: 0.6 });
  const add = (geo, mat, x = 0, y = 0, z = 0) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.castShadow = true;
    group.add(m);
    return m;
  };

  // --- the plinth: two lacquered octagons with gold trim
  const oct = (rt, rb, h, mat, y) => {
    const m = add(new THREE.CylinderGeometry(rt, rb, h, 8), mat, 0, y);
    m.rotation.y = Math.PI / 8; // a flat face to the front
    return m;
  };
  oct(0.9, 0.98, 0.24, lacquer, 0.12);
  oct(1.0, 1.0, 0.045, gold, 0.0225);
  oct(0.92, 0.92, 0.04, gold, 0.24);
  oct(0.72, 0.78, 0.42, lacquer, 0.47);
  oct(0.74, 0.74, 0.04, gold, 0.68);
  // plaques front and back, stars on the sides
  const facet = (mat, angle, w, h) => {
    const r = 0.75 * Math.cos(Math.PI / 8) + 0.006; // the middle of the upper face
    const m = add(new THREE.PlaneGeometry(w, h), mat, Math.sin(angle) * r, 0.47, Math.cos(angle) * r);
    m.rotation.order = 'YXZ';
    m.rotation.y = angle;
    m.rotation.x = -Math.atan2(0.06, 0.42); // the face leans in a little
    m.castShadow = false;
    return m;
  };
  const plaqueMat = (t) => new THREE.MeshPhysicalMaterial({ map: t, metalness: 0.75, roughness: 0.28, envMap: env, envMapIntensity: 1.4, clearcoat: 0.5 });
  const plaque = plaqueTexture('JOHAN CUP', winner?.name, winner?.color);
  facet(plaqueMat(plaque), 0, 0.56, 0.3);
  facet(plaqueMat(plaqueTexture('CHAMPION')), Math.PI, 0.56, 0.3);
  const starMat = new THREE.MeshStandardMaterial({ map: starTexture(), transparent: true, metalness: 0.6, roughness: 0.3, envMap: env });
  for (const a of [Math.PI / 2, -Math.PI / 2, Math.PI / 4, -Math.PI / 4, (3 * Math.PI) / 4, (-3 * Math.PI) / 4]) facet(starMat, a, 0.3, 0.3);

  // --- the cup: one turned profile for foot, stem and bowl (r, y)
  const Y0 = 0.7;
  const P = (r, y) => new THREE.Vector2(r, Y0 + y);
  const outer = [
    P(0, 0), P(0.46, 0), P(0.46, 0.04), P(0.4, 0.08), P(0.24, 0.15), P(0.14, 0.25), P(0.095, 0.36),
    P(0.09, 0.5), P(0.1, 0.6), P(0.15, 0.68), P(0.26, 0.76),
    P(0.38, 0.86), P(0.47, 0.99), P(0.53, 1.14), P(0.555, 1.3), P(0.59, 1.43), P(0.66, 1.53), P(0.7, 1.56),
    P(0.69, 1.585), P(0.62, 1.56), P(0.54, 1.47), P(0.5, 1.3), P(0.44, 1.08), P(0.28, 0.9), P(0, 0.86),
  ];
  add(new THREE.LatheGeometry(outer, 40), gold);
  // a knot on the stem, with a gem for every racer round it
  add(new THREE.SphereGeometry(0.15, 16, 10), gold, 0, Y0 + 0.43);
  add(new THREE.TorusGeometry(0.155, 0.025, 6, 24), gold, 0, Y0 + 0.43).rotation.x = Math.PI / 2;
  group.userData.gems = [];
  colors.forEach((col, k) => {
    const a = (k / colors.length) * TAU + Math.PI / 2 - TAU / colors.length / 2;
    const gem = add(
      new THREE.OctahedronGeometry(0.06, 0),
      new THREE.MeshPhysicalMaterial({ color: col, emissive: col, emissiveIntensity: 0.45, roughness: 0.05, metalness: 0.1, clearcoat: 1, envMap: env, envMapIntensity: 2 }),
      Math.cos(a) * 0.17, Y0 + 0.43, Math.sin(a) * 0.17
    );
    group.userData.gems.push(gem.material);
    gem.scale.set(0.8, 1.25, 0.8);
  });
  // the chequered band round the bowl, between two gold rims
  const band = [P(0.465, 0.97), P(0.505, 1.07), P(0.54, 1.18)];
  for (const v of band) v.x += 0.008;
  add(new THREE.LatheGeometry(band, 40), new THREE.MeshPhysicalMaterial({ map: checkerTexture(), roughness: 0.25, clearcoat: 1, envMap: env, envMapIntensity: 0.8 }));
  add(new THREE.TorusGeometry(0.472, 0.024, 6, 40), gold, 0, Y0 + 0.965).rotation.x = Math.PI / 2;
  add(new THREE.TorusGeometry(0.55, 0.024, 6, 40), gold, 0, Y0 + 1.185).rotation.x = Math.PI / 2;
  // a rolled lip on the rim
  add(new THREE.TorusGeometry(0.695, 0.03, 8, 40), gold, 0, Y0 + 1.575).rotation.x = Math.PI / 2;

  // --- two big swoopy handles with a curl at the bottom and a ball on top
  for (const side of [1, -1]) {
    const pts = [
      [0.54, 1.36], [0.74, 1.52], [0.96, 1.52], [1.06, 1.36], [1.0, 1.14], [0.84, 0.98],
      [0.66, 0.9], [0.56, 0.8], [0.6, 0.7], [0.7, 0.72], [0.7, 0.82], [0.62, 0.84],
    ].map(([x, y]) => new THREE.Vector3(side * x, Y0 + y, 0));
    const curve = new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.5);
    add(new THREE.TubeGeometry(curve, 48, 0.055, 10, false), gold);
    add(new THREE.SphereGeometry(0.055, 14, 10), gold, pts[pts.length - 1].x, pts[pts.length - 1].y, 0);
    add(new THREE.SphereGeometry(0.075, 12, 8), gold, side * 0.98, Y0 + 1.53, 0);
  }

  // --- the lid, and the winged racing wheel on top
  const lid = [P(0, 1.86), P(0.12, 1.84), P(0.32, 1.76), P(0.5, 1.66), P(0.62, 1.59), P(0.63, 1.57), P(0, 1.57)];
  add(new THREE.LatheGeometry(lid, 40), gold);
  add(new THREE.LatheGeometry([P(0, 2.02), P(0.06, 2.0), P(0.05, 1.93), P(0.1, 1.88), P(0.14, 1.84), P(0, 1.84)], 32), gold);
  const top = new THREE.Group();
  top.position.set(0, Y0 + 2.27, 0);
  group.add(top);
  const tyre = new THREE.Mesh(new THREE.TorusGeometry(0.21, 0.075, 10, 30), rubber);
  tyre.castShadow = true;
  top.add(tyre);
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.07, 32), gold);
  hub.rotation.x = Math.PI / 2;
  top.add(hub);
  // five spokes in the hub's own frame (its axis is its local y)
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * TAU;
    const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.09, 0.15), gold);
    spoke.position.set(Math.sin(a) * 0.09, 0, Math.cos(a) * 0.09);
    spoke.rotation.y = a;
    hub.add(spoke);
  }
  top.add(new THREE.Mesh(new THREE.SphereGeometry(0.05, 16, 10), new THREE.MeshPhysicalMaterial({ color: 0xff3b30, emissive: 0xff3b30, emissiveIntensity: 0.4, clearcoat: 1, roughness: 0.1 })).translateZ(0.04));
  const wingGeo = new THREE.ExtrudeGeometry(wingShape(), { depth: 0.04, bevelEnabled: true, bevelThickness: 0.015, bevelSize: 0.015, bevelSegments: 2, curveSegments: 6 });
  wingGeo.translate(0, 0, -0.02);
  const wingMat = gold.clone();
  wingMat.side = THREE.DoubleSide;
  for (const side of [1, -1]) {
    const w = new THREE.Mesh(wingGeo, wingMat);
    w.scale.set(side * 0.62, 0.62, 1);
    w.position.set(side * 0.24, 0.02, 0);
    w.rotation.y = side * -0.35; // swept back a little
    w.castShadow = true;
    top.add(w);
  }
  group.userData.plaque = plaque;
  group.userData.gold = [gold, wingMat];
  group.userData.top = top;
  group.userData.height = Y0 + 2.6;
  return group;
}

// Podium steps by place: height and colour. 2nd stands on the viewer's left.
const STEPS = [
  { h: 1.5, color: '#ffd21f', lat: 0 },
  { h: 1.0, color: '#d5deea', lat: -3.1 },
  { h: 0.62, color: '#e08a4e', lat: 3.1 },
];
const T_LAND = 2.8; // the cup lands on the champion this long after the start

// The prize-giving at the start line of a track. order: car indices, champion first.
export class Ceremony {
  constructor({ track, s, order, colors, winner, env }) {
    this.group = new THREE.Group();
    this.group.name = 'Ceremony';

    // the podium: three rounded steps with a big number on the front, on a red carpet
    STEPS.forEach((st, k) => {
      const box = new THREE.Mesh(
        new RoundedBoxGeometry(3.0, st.h, 5.0, 3, 0.14),
        new THREE.MeshPhysicalMaterial({ color: st.color, roughness: 0.3, metalness: k === 0 ? 0.35 : 0.2, clearcoat: 1, clearcoatRoughness: 0.1 })
      );
      box.position.set(st.lat, st.h / 2, 0);
      box.castShadow = box.receiveShadow = true;
      this.group.add(box);
      const num = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 1.1), new THREE.MeshBasicMaterial({ map: numberTexture(k + 1, '#ffffff'), transparent: true }));
      num.position.set(st.lat, st.h / 2, 2.51);
      num.scale.setScalar(Math.min(1, st.h / 1.1));
      this.group.add(num);
    });
    const carpet = new THREE.Mesh(new THREE.PlaneGeometry(11, 14), new THREE.MeshStandardMaterial({ color: 0xc8102e, roughness: 0.9 }));
    carpet.rotation.x = -Math.PI / 2;
    carpet.position.set(0, 0.03, 4);
    carpet.receiveShadow = true;
    this.group.add(carpet);

    // the cup, hovering over the champion's roof
    this.cup = buildJohanCup({ winner, colors, env });
    this.cup.scale.setScalar(1.05);
    this.rest = new THREE.Vector3(0, STEPS[0].h + 2.3, 0.1);
    this.cup.position.copy(this.rest).y += 40;
    this.group.add(this.cup);
    const glow = glowTexture();
    this.halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: 0xffe7a0, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0 }));
    this.halo.scale.setScalar(4.5);
    this.group.add(this.halo);
    // the beam of light it rides down
    this.beam = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 1.7, 60, 40, 1, true), beamMaterial());
    this.beam.position.set(0, STEPS[0].h + 30, 0);
    this.group.add(this.beam);
    // Keep the scene's lights constant. A pool of light on the podium and
    // the gold itself pulse on impact without rebuilding every lit shader.
    this.pool = new THREE.Mesh(new THREE.PlaneGeometry(6, 6), new THREE.MeshBasicMaterial({
      map: glow, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0,
    }));
    this.pool.rotation.x = -Math.PI / 2;
    this.pool.position.y = STEPS[0].h + 0.01;
    this.group.add(this.pool);
    this.reset(track, s, order);
  }

  // The podium and trophy live as long as the cars. Reuse their GPU resources
  // even when a different racer wins the next cup on another circuit.
  // Pass { trophy: false } for a single-race podium (steps + carpet, no Johan Cup).
  reset(track, s, order, winner, colors, height = 0, { trophy = true } = {}) {
    this.trophy = trophy;
    this.rest.y = STEPS[0].h + Math.max(2.3, height + 0.22);
    colors?.forEach((color, i) => {
      const gem = this.cup.userData.gems[i];
      gem.color.set(color);
      gem.emissive.set(color);
    });
    this.s = s;
    this.order = order;
    this.t = 0;
    this.landed = !trophy;
    this.frame = track.sample(s, Track.frame());
    const f = this.frame;
    this.group.position.copy(f.pos);
    this.group.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(f.side, f.up, f.tan));
    this.cup.rotation.y = this.beam.rotation.y = 0;
    this.cup.visible = trophy;
    this.halo.visible = trophy;
    this.pool.visible = trophy;
    this.beam.visible = false;
    if (winner && trophy) plaqueTexture('JOHAN CUP', winner.name, winner.color, this.cup.userData.plaque);
    this.update(0, 0);
  }

  // Where each car stands: { s, lat, y }. Top three on the steps, the rest
  // beside the podium in pairs, a car length between rows.
  spot(i) {
    const k = this.order.indexOf(i);
    if (k < 3) return { s: this.s, lat: STEPS[k].lat, y: STEPS[k].h };
    const side = k % 2 ? -1 : 1; // 4th next to 3rd, 5th next to 2nd...
    return { s: this.s - Math.floor((k - 3) / 2) * 5.5, lat: side * 6.3, y: 0 };
  }

  // The world position of the cup (for sparkles and the camera).
  cupCentre(out) {
    return this.cup.localToWorld(out.set(0, 1.6, 0));
  }

  // After the cars move, carry the cup up with the champion's hop.
  liftCup(lift) {
    if (!this.trophy || !this.landed) return;
    this.cup.position.y += lift;
    this.halo.position.y += lift;
  }

  // Returns true on the frame the cup lands on the champion.
  update(dt, time) {
    this.t += dt;
    if (!this.trophy) return false;
    const t = this.t;
    let landedNow = false;
    if (t < T_LAND) {
      // down from the sky, slowing as it comes, spinning fast then slower
      const k = smoothstep(0, 1, t / T_LAND);
      const fall = Math.pow(1 - k, 2.2);
      this.cup.position.copy(this.rest).y += fall * 40;
      this.cup.rotation.y += dt * lerp(0.9, 9, fall);
    } else {
      if (!this.landed) { this.landed = true; landedNow = true; }
      // a little settle bounce, then a gentle bob and turn
      const a = t - T_LAND;
      const settle = Math.exp(-a * 5) * Math.sin(a * 16) * 0.25;
      this.cup.position.copy(this.rest).y += settle + Math.sin(time * 1.6) * 0.06;
      this.cup.rotation.y += dt * 0.75;
    }
    const beamOn = clamp(t / 0.6, 0, 1) * (1 - smoothstep(T_LAND + 0.2, T_LAND + 1.4, t));
    this.beam.material.uniforms.opacity.value = beamOn * 0.46;
    this.beam.visible = beamOn > 0.001;
    this.beam.rotation.y += dt * 0.4;
    const glow = smoothstep(T_LAND - 0.8, T_LAND + 0.2, t);
    this.halo.position.copy(this.cup.position).y += 1.6;
    const flash = this.landed ? Math.exp(-(t - T_LAND) * 3.5) : 0;
    this.halo.material.opacity = (0.23 + 0.05 * Math.sin(time * 3)) * glow + 0.65 * flash;
    this.halo.scale.setScalar(5 + 2 * flash);
    this.pool.material.opacity = 0.18 * glow + 0.72 * flash;
    for (const metal of this.cup.userData.gold) metal.emissiveIntensity = 0.2 + 14 * glow + 36 * flash;
    return landedNow;
  }
}
Ceremony.T_LAND = T_LAND;
