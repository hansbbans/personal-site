import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { makeCanvas } from './util.js';

// Dog Man sits on the left, facing +Z. Build in seat coordinates so his
// hands, cap and face stay together when the body leans over a kerb.
function patrolDriver(part, seatX) {
  const paint = (color, glow = 0.16) => new THREE.MeshStandardMaterial({
    color, emissive: color, emissiveIntensity: glow, roughness: 0.62,
  });
  const fur = paint(0xca7939), muzzle = paint(0xe5a35c), ear = paint(0x854326);
  const ink = paint(0x221925, 0), blue = paint(0x1669df), gold = paint(0xffca1c, 0.42);
  const spot = (geo, mat, x, y, z) => part(geo, mat, seatX + x, y, z - 0.15);
  const oval = (mat, x, y, z, w, h, d, n = 12) =>
    spot(new THREE.SphereGeometry(1, n, Math.ceil(n * 0.66)).scale(w, h, d), mat, x, y, z);
  const line = (mat, a, b, r) => {
    const from = new THREE.Vector3(...a), to = new THREE.Vector3(...b);
    const mid = from.clone().lerp(to, 0.5);
    const rod = spot(new THREE.CylinderGeometry(r, r, from.distanceTo(to), 8), mat, ...mid.toArray());
    rod.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), to.sub(from).normalize());
  };

  oval(blue, 0, 1.255, -0.04, 0.265, 0.215, 0.2);
  oval(gold, -0.113, 1.335, 0.132, 0.05, 0.055, 0.018, 8);
  for (const side of [-1, 1]) {
    const x = side * 0.155;
    line(blue, [side * 0.22, 1.29, 0], [x, 1.32, 0.29], 0.079);
    oval(blue, side * 0.217, 1.29, 0, 0.09, 0.085, 0.094);
    oval(fur, x, 1.335, 0.33, 0.075, 0.06, 0.068);
    for (const finger of [-1, 0, 1]) oval(muzzle, x + finger * 0.035, 1.326, 0.375, 0.021, 0.041, 0.032, 8);
  }

  oval(fur, 0, 1.572, 0, 0.222, 0.229, 0.204, 20);
  for (const side of [-1, 1]) {
    oval(ear, side * 0.235, 1.532, -0.055, 0.083, 0.154, 0.074).rotation.z = side * 0.41;
    oval(ink, side * 0.082, 1.608, 0.186, 0.017, 0.036, 0.017);
    line(ink, [side * 0.025, 1.635, 0.204], [side * 0.145, 1.667, 0.148], 0.011);
  }
  oval(muzzle, 0, 1.486, 0.168, 0.211, 0.112, 0.15, 18);
  oval(ink, 0, 1.561, 0.302, 0.049, 0.037, 0.037);
  for (const side of [-1, 1]) {
    for (const [x, y, z] of [[0.071, 1.51, 0.308], [0.116, 1.502, 0.292], [0.093, 1.479, 0.302]]) {
      oval(ear, side * x, y, z, 0.009, 0.01, 0.009, 6);
    }
  }
  line(ink, [-0.072, 1.439, 0.298], [0, 1.448, 0.314], 0.008);
  line(ink, [0, 1.448, 0.314], [0.072, 1.439, 0.298], 0.008);

  // Blue peaked cap with the little gold crown above the black brim.
  const cap = new THREE.CylinderGeometry(0.17, 0.135, 0.129, 18).scale(1, 1, 0.84);
  spot(cap, blue, -0.025, 1.805, -0.015).rotation.z = 0.11;
  oval(ink, -0.018, 1.75, 0.116, 0.168, 0.022, 0.113, 18).rotation.z = 0.11;
  const crown = new THREE.Shape();
  crown.moveTo(-0.04, 0);
  crown.lineTo(-0.058, 0.075); crown.lineTo(-0.018, 0.043);
  crown.lineTo(0, 0.093); crown.lineTo(0.021, 0.043);
  crown.lineTo(0.057, 0.075); crown.lineTo(0.04, 0);
  crown.closePath();
  spot(new THREE.ExtrudeGeometry(crown, { depth: 0.014, bevelEnabled: false }), gold, -0.027, 1.767, 0.115).rotation.z = 0.11;
}

// The cruiser has a real interior. Its glass joins the transparent decals,
// so the seats and steering wheel are drawn before the reflections.
export function patrolCabin(car, { add, S, PI }) {
  const paint = color => new THREE.MeshStandardMaterial({ color, roughness: 0.32 });
  const white = paint(car.spec.accent), seat = paint(0x334965);
  const part = (geo, mat, x, y, z, shadow = false) => {
    const mesh = add(geo, mat, car.shell, shadow);
    mesh.position.set(x, y, z);
    car.cabinParts.push(mesh);
    return mesh;
  };
  const box = (size, mat, ...at) => part(new RoundedBoxGeometry(...size, 1, 0.05), mat, ...at);
  const glass = makeCanvas(256, 128), g = glass.getContext('2d');
  const tint = g.createLinearGradient(0, 0, 0, 128);
  tint.addColorStop(0, 'rgba(75,155,226,0.28)');
  tint.addColorStop(1, 'rgba(115,198,255,0.09)');
  g.fillStyle = tint;
  g.fillRect(0, 0, 256, 128);
  g.fillStyle = 'rgba(255,255,255,0.21)';
  for (const x of [48, 74]) {
    g.beginPath();
    g.moveTo(x, 0); g.lineTo(x + (x === 48 ? 18 : 6), 0);
    g.lineTo(x - 34, 128); g.lineTo(x - 40, 128);
    g.fill();
  }
  const map = new THREE.CanvasTexture(glass);
  map.colorSpace = THREE.SRGBColorSpace;
  const pane = new THREE.MeshStandardMaterial({ map, transparent: true, depthWrite: false, roughness: 0.24 });
  box([1.77, 0.13, 1.74], white, 0, 1.97, -0.22, true);
  box([1.68, 0.1, 1.92], S.darkMat, 0, 1.09, -0.22);
  box([1.6, 0.17, 0.31], S.darkMat, 0, 1.18, 0.52);
  for (const side of [-1, 1]) {
    // Front and rear screens lean towards the roof between the pillars.
    const z = -0.22 + side * 0.89;
    const screen = part(new THREE.PlaneGeometry(1.6, 0.875), pane, 0, 1.50, z);
    screen.rotation.set(side * -0.22, side < 0 ? PI : 0, 0);
    for (const x of [-0.81, 0.81]) {
      box([0.105, 0.955, 0.125], white, x, 1.50, z, true).rotation.x = -side * 0.22;
    }
    const wiper = box([0.64, 0.022, 0.028], S.darkMat, side * 0.39, 1.146, 0.769);
    wiper.rotation.z = -0.04;
    const window = part(new THREE.PlaneGeometry(1.84, 0.84), pane, side * 0.81, 1.5, -0.22);
    window.rotation.y = side * PI / 2;
    box([0.055, 0.85, 0.06], white, side * 0.82, 1.5, -0.46);
    box([0.085, 0.075, 1.93], white, side * 0.83, 1.11, -0.22);
    box([0.65, 0.45, 0.18], seat, side * 0.38, 1.31, -0.48).rotation.x = -0.12;
    box([0.37, 0.2, 0.15], seat, side * 0.38, 1.61, -0.52);
  }
  const seatX = 0.31;
  patrolDriver(part, seatX);
  const wheel = part(new THREE.TorusGeometry(0.18, 0.024, 6, 24), S.darkMat, seatX, 1.22, 0.19);
  wheel.rotation.x = 0.27;
  box([0.37, 0.044, 0.05], S.darkMat, seatX, 1.22, 0.19);
  box([0.12, 0.1, 0.23], S.darkMat, seatX, 1.21, 0.29);
  box([1.38, 0.09, 0.34], S.darkMat, 0, 2.055, -0.21, true);
  box([0.32, 0.18, 0.3], S.chromeMat, 0, 2.165, -0.21, true);
  for (const side of [-1, 1]) {
    const color = side < 0 ? 0x006aff : 0xff1526;
    const light = new THREE.MeshStandardMaterial({ color, emissive: color, roughness: 0.14 });
    light.userData.beacon = side;
    box([0.52, 0.22, 0.31], light, side * 0.41, 2.19, -0.21, true);
  }
}
