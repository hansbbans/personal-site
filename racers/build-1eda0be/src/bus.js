// The bus stays one lane wide. Its extra length goes into the passenger
// compartment and the two axles sit further apart than a racer's.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { makeCanvas, TAU } from './util.js';

export const busBody = {
  body: [
    { z: -2.88, w: 0.84, y0: 0.41, y1: 1.21, n: 8 },
    { z: -2.76, w: 0.935, y0: 0.36, y1: 1.24, n: 9 },
    { z: -2.06, w: 0.935, y0: 0.36, y1: 1.24, n: 9 },
    { z: -0.2, w: 0.935, y0: 0.36, y1: 1.24, n: 9 },
    { z: 1.18, w: 0.935, y0: 0.36, y1: 1.24, n: 9 },
    { z: 1.44, w: 0.914, y0: 0.36, y1: 1.21, n: 8 },
    { z: 1.69, w: 0.74, y0: 0.36, y1: 1.18, n: 5 },
    { z: 2.54, w: 0.74, y0: 0.36, y1: 1.16, n: 5 },
    { z: 2.84, w: 0.68, y0: 0.43, y1: 1.05, n: 4 },
  ],
  res: { body: [44, 32] },
  doors: { z: [-1.43, 0.58], phi: [-0.31, 0.31], np: 4 },
  tails: { at: [0.63, 0.913, -2.88], dir: [0, 0, -1], r: 0.114, shape: [1, 1, 0.5] },
  exhausts: [[-0.64, 0.34, -2.84]],
  wheels: { k: 1.13, x: 0.87, zF: 1.99, zR: -1.88, spokes: 6 },
  arches: { kind: 'round', x: 0.92 },
  spoilers: {},
  eye: { y: 1.77, z: 1.1 },
  extras: cabin,
};

function texture(draw) {
  const canvas = makeCanvas(512, 160);
  draw(canvas.getContext('2d'));
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  return map;
}

// A horseshoe magnet, stars and a light bulb along both sides.
export function scienceDecals() {
  return texture(g => {
    g.translate(0, 16);
    g.scale(1, 0.8);
    g.strokeStyle = '#19182b';
    g.lineWidth = 5;
    for (const [x, y, color] of [[50, 100, '#268aff'], [445, 60, '#56c534'], [292, 45, '#268aff']]) {
      g.beginPath();
      for (let k = 0; k < 10; k++) {
        const a = k * TAU / 10 - 1.4, r = k % 2 ? 20 : 41;
        g.lineTo(x + r * Math.cos(a), y + r * Math.sin(a));
      }
      g.closePath();
      g.fillStyle = color;
      g.fill(); g.stroke();
    }
    g.save(); g.translate(167, 76); g.rotate(0.58);
    for (const [w, color] of [[42, '#19182b'], [32, '#fa241d']]) {
      g.lineWidth = w; g.strokeStyle = color;
      g.beginPath(); g.moveTo(-45, -48); g.lineTo(-45, 0);
      g.arc(0, 0, 45, Math.PI, 0, true); g.lineTo(45, -48); g.stroke();
    }
    for (const x of [-45, 45]) {
      g.fillStyle = '#fff'; g.fillRect(x - 17, -48, 34, 20);
      g.strokeStyle = '#19182b'; g.lineWidth = 5; g.strokeRect(x - 17, -48, 34, 20);
    }
    g.restore();
    g.save(); g.translate(355, 82); g.rotate(-0.47);
    g.fillStyle = '#ffb856'; g.beginPath(); g.arc(0, -18, 39, 0, TAU); g.fill(); g.stroke();
    g.fillStyle = '#ecfaff'; g.fillRect(-17, 15, 34, 34); g.strokeRect(-17, 15, 34, 34);
    for (const y of [23, 33, 43]) g.fillRect(-20, y, 40, 4);
    g.beginPath(); g.moveTo(0, 15); g.lineTo(-12, -8); g.lineTo(11, -8); g.closePath(); g.stroke();
    g.restore();
  });
}

function cabin(car, { add, S, roundel: art }) {
  const paint = (color, glow = 0.1) => new THREE.MeshStandardMaterial({
    color, emissive: color, emissiveIntensity: glow, roughness: 0.48,
  });
  const yellow = car.plainMat, ink = paint(0x1c1830, 0), white = paint(0xfffdf0);
  const orange = paint(0xff870c), red = paint(0xf52d22), blue = paint(0x197ae9);
  const lime = paint(0x86db34), green = paint(0x399742), purple = paint(0x7234ad);
  let upper = false;
  const part = (geo, mat, x, y, z, shadow = false) => {
    const mesh = add(geo, mat, car.shell, shadow);
    mesh.position.set(x, y, z);
    if (upper) car.cabinParts.push(mesh);
    return mesh;
  };
  const box = (mat, x, y, z, w, h, d, r = 0, shadow = false) => part(
    r ? new RoundedBoxGeometry(w, h, d, 1, r) : new THREE.BoxGeometry(w, h, d),
    mat, x, y, z, shadow);
  const oval = (mat, x, y, z, w, h, d, n = 10) =>
    part(new THREE.SphereGeometry(1, n, 8).scale(w, h, d), mat, x, y, z);
  const decal = (map, x, y, z, w, h, ry = 0) => {
    const mat = new THREE.MeshStandardMaterial({ map, transparent: true, roughness: 0.55, depthWrite: false });
    const m = part(new THREE.PlaneGeometry(w, h), mat, x, y, z);
    m.rotation.y = ry;
    return m;
  };

  // Chrome grin, grille, fenders and swivelling-style round mirrors.
  box(ink, 0, 0.84, 2.825, 0.812, 0.72, 0.148, 0.07);
  for (let i = 0; i < 5; i++) box(white, 0, 0.594 + i * 0.12, 2.902, 0.717, 0.087, 0.04, 0.019);
  box(S.chromeMat, 0, 0.84, 2.931, 0.064, 0.71, 0.044, 0.018);
  box(white, 0, 0.421, 2.869, 1.58, 0.131, 0.188, 0.062, true);
  box(white, 0, 0.43, -2.886, 1.88, 0.14, 0.19, 0.06, true);
  for (const side of [-1, 1]) {
    const x = side * 0.658;
    box(yellow, x, 0.766, 2.55, 0.55, 0.73, 0.61, 0.172, true);
    oval(S.chromeMat, x, 0.875, 2.841, 0.203, 0.196, 0.04, 18);
    oval(white, x, 0.875, 2.86, 0.17, 0.159, 0.045, 18);
    box(orange, x, 0.58, 2.866, 0.22, 0.084, 0.04, 0.03);
    box(white, side * 0.81, 0.463, 2.858, 0.29, 0.13, 0.18, 0.05).rotation.z = side * 0.35;
  }
  decal(art, 0, 1.216, 2.079, 1.23, 0.55).rotation.x = -Math.PI / 2;
  decal(art, 0, 0.791, -2.905, 0.936, 0.396, Math.PI);
  upper = true;
  box(ink, 0, 1.238, -0.721, 1.838, 0.05, 4.168);
  box(yellow, 0, 2.26, -0.743, 1.904, 0.479, 4.296, 0.211, true);
  box(yellow, 0, 2.107, -0.743, 1.9, 0.18, 4.278, 0.07);
  box(yellow, 0, 1.654, 1.348, 0.061, 0.87, 0.094);
  box(yellow, 0, 1.654, -2.835, 0.066, 0.87, 0.069);
  const glass = texture(g => {
    const gradient = g.createLinearGradient(0, 0, 0, 160);
    gradient.addColorStop(0, 'rgba(0,143,219,0.44)');
    gradient.addColorStop(1, 'rgba(77,210,250,0.1)');
    g.fillStyle = gradient; g.fillRect(0, 0, 512, 160);
    g.fillStyle = 'rgba(255,255,255,0.17)';
    for (const x of [64, 97]) {
      g.beginPath(); g.moveTo(x, 0); g.lineTo(x + 14, 0);
      g.lineTo(x - 27, 160); g.lineTo(x - 41, 160); g.fill();
    }
  });
  decal(glass, 0, 1.643, 1.349, 1.76, 0.81);
  decal(glass, 0, 1.643, -2.842, 1.76, 0.81, Math.PI);
  const sign = texture(g => {
    g.fillStyle = '#abe8ff'; g.fillRect(0, 0, 512, 160);
    g.fillStyle = '#171932'; g.textAlign = 'center'; g.font = '900 108px Georgia, serif';
    g.fillText('WAHOO!', 256, 120, 470);
  });
  for (const side of [-1, 1]) {
    const z = side === 1 ? 1.401 : -2.89;
    box(ink, 0, 2.243, z, 1.07, 0.314, 0.071, 0.035);
    decal(sign, 0, 2.243, z + 0.04 * side, 1.002, 0.257, side === 1 ? 0 : Math.PI);
    for (const x of [-0.738, 0.738]) oval(red, x, 2.237, z, 0.089, 0.091, 0.061);
    const x = side * 0.893;
    decal(glass, x, 1.644, -0.738, 4.188, 0.803, side * Math.PI / 2);
    for (const z of [-2.81, -1.806, -0.885, 0.046, 0.613, 1.32]) {
      box(yellow, x, 1.646, z, 0.099, 0.884, 0.104, 0.036, true);
    }
    box(yellow, side * 0.961, 1.515, 1.465, 0.048, 0.386, 0.05).rotation.x = 0.8;
    oval(yellow, side * 1.023, 1.648, 1.614, 0.112, 0.125, 0.064);
    box(ink, side * 0.94, 0.978, 0.856, 0.025, 0.382, 0.435);
    box(blue, side * 0.96, 0.978, 0.856, 0.022, 0.326, 0.373);
    for (const z of [0.64, 0.858, 1.079]) box(yellow, side * 0.956, 1.323, z, 0.04, 1.433, 0.035);
    box(S.darkMat, side * 0.941, 0.499, 0.763, 0.114, 0.071, 0.798);
  }
  // A science pattern across the long roof is visible from the chase camera.
  decal(art, 0, 2.502, -0.7, 3.4, 1.18).rotation.set(-Math.PI / 2, 0, Math.PI / 2);
  const skin = paint(0xffbc87), curls = paint(0xf66514), brown = paint(0x552416);
  // Seat-local faces can look through either side window or straight ahead.
  function rider(x, z, side, hair, face, shirt, curly) {
    const at = (mat, dx, y, dz, w, h, d) => side
      ? oval(mat, x + side * dz, y, z + dx, d, h, w)
      : oval(mat, x + dx, y, z + dz, w, h, d);
    at(ink, 0, 1.469, -0.184, 0.239, 0.262, 0.088);
    at(shirt, 0, 1.361, 0, 0.198, 0.218, 0.168);
    at(hair, 0, 1.716, -0.042, 0.212, 0.239, 0.177);
    at(face, 0, 1.675, 0.048, 0.173, 0.204, 0.154);
    for (const s of [-1, 1]) {
      at(face, s * 0.166, 1.652, 0.054, 0.036, 0.061, 0.034);
      at(ink, s * 0.068, 1.699, 0.189, 0.018, 0.033, 0.018);
      if (!side) at(yellow, s * 0.173, 1.586, 0.072, 0.025, 0.044, 0.023);
    }
    at(ink, 0, 1.586, 0.188, 0.075, 0.04, 0.017);
    at(white, 0, 1.6, 0.201, 0.059, 0.016, 0.009);
    for (let i = -3; i <= 3; i++) {
      const a = i * 0.448;
      at(hair, 0.18 * Math.sin(a), 1.705 + 0.185 * Math.cos(a), 0.069, 0.064, curly ? 0.081 : 0.06, 0.073);
    }
    if (curly) at(hair, 0.09, 1.945, -0.045, 0.127, 0.093, 0.123);
  }
  rider(0.403, 0.835, 0, curls, skin, purple, true);
  const wheel = part(new THREE.TorusGeometry(0.178, 0.023, 6, 18), ink, 0.403, 1.296, 1.142);
  wheel.rotation.x = 0.31;
  for (const s of [-1, 1]) {
    oval(skin, 0.403 + s * 0.149, 1.398, 1.173, 0.069, 0.061, 0.061);
    oval(purple, 0.403 + s * 0.159, 1.364, 1.014, 0.067, 0.072, 0.151);
  }
  // Liz peers over the dashboard from the other pane.
  oval(green, -0.405, 1.393, 0.954, 0.147, 0.182, 0.142);
  oval(lime, -0.414, 1.594, 0.992, 0.158, 0.136, 0.137);
  oval(lime, -0.383, 1.55, 1.117, 0.149, 0.068, 0.126);
  for (const x of [-0.498, -0.328]) {
    oval(white, x, 1.658, 1.084, 0.061, 0.079, 0.061);
    oval(ink, x + 0.015, 1.659, 1.139, 0.025, 0.039, 0.02);
  }
  for (const side of [-1, 1]) {
    rider(0.566 * side, -0.424, side, orange, skin, white, false);
    rider(0.566 * side, -1.36, side, brown, paint(0xa85c38), red, true);
    rider(0.566 * side, -2.279, side, ink, skin, blue, false);
  }
}
