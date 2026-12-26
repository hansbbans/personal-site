import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

// The two open karts have different profiles but share exposed wheels, a
// recessed seat and a square front panel for the expressions on the cover.
export function kartBody(viking) {
  const nose = viking ? 1.09 : 0.99;
  return {
    body: [
      { z: -1.88, w: 0.62, y0: 0.38, y1: 0.9, n: 9 },
      { z: -1.79, w: 0.71, y0: 0.33, y1: 0.95, n: 9 },
      { z: -1.22, w: 0.71, y0: 0.33, y1: 0.95, n: 10 },
      { z: -0.76, w: 0.78, y0: 0.33, y1: 0.9, n: 10 },
      { z: 0, w: 0.78, y0: 0.33, y1: 0.88, n: 10 },
      { z: 0.72, w: 0.72, y0: 0.33, y1: nose, n: 10 },
      { z: 1.72, w: 0.7, y0: 0.33, y1: nose, n: 10 },
      { z: 1.83, w: 0.68, y0: 0.35, y1: nose - 0.02, n: 10 },
    ],
    res: { body: [24, 32] },
    doors: { z: [-0.48, 0.48], phi: [-0.31, 0.31], np: 2 },
    tails: { at: [0.46, 0.695, -1.88], dir: [0, 0, -1], r: 0.104, shape: [1.45, 0.88, 0.35] },
    exhausts: [[-0.37, 0.425, -1.89], [0.37, 0.425, -1.89]],
    wheels: { k: 1, x: 0.89, zF: 1.29, zR: -1.28, spokes: viking ? 6 : 5 },
    spoilers: {},
    eye: { y: 1.46, z: 0.16 },
    extras: kart,
  };
}

function kart(car, { add, S }) {
  const king = car.spec.body === 'viking';
  const paint = (color, glow = 0.08) => new THREE.MeshStandardMaterial({
    color, emissive: color, emissiveIntensity: glow, roughness: 0.44,
  });
  const ink = paint(0x191224, 0), white = paint(0xfffcf0, 0.25), gold = paint(0xffb517);
  const peach = paint(0xffb49d), violet = paint(0x9c37a8), pink = paint(0xf048ac);
  const orange = paint(0xec580f), plum = paint(0x35213e);
  let above = false;
  function part(geo, mat, x, y, z, shadow = false) {
    const mesh = add(geo, mat, car.shell, shadow);
    mesh.position.set(x, y, z);
    if (above) car.cabinParts.push(mesh);
    return mesh;
  }
  const box = (mat, x, y, z, w, h, d, r = 0) =>
    part(r ? new RoundedBoxGeometry(w, h, d, 1, r) : new THREE.BoxGeometry(w, h, d),
      mat, x, y, z, !!r);
  const bar = (mat, a, b, w, depth = w) => {
    const start = new THREE.Vector3(...a), end = new THREE.Vector3(...b);
    const mid = start.clone().lerp(end, 0.5);
    const mesh = box(mat, mid.x, mid.y, mid.z, w, start.distanceTo(end) + 0.014, depth);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), end.sub(start).normalize());
    return mesh;
  };

  // Bumper, dark lower sill, and a pixel smile or a grille of clenched teeth.
  box(car.plainMat, 0, king ? 0.713 : 0.663, 1.8, 1.379, king ? 0.735 : 0.635, 0.072, 0.033);
  box(car.plainMat, 0, 0.646, -1.844, 1.255, 0.534, 0.08, 0.039);
  box(ink, 0, 0.345, 1.82, 1.54, 0.09, 0.18, 0.028);
  box(S.chromeMat, 0, 0.37, 1.915, 1.26, 0.03, 0.016);
  for (const s of [-1, 1]) {
    box(ink, s * 0.756, 0.38, 0, 0.075, 0.09, 1.61);
    box(king ? gold : white, s * 0.769, 0.835, 0, 0.043, 0.05, 1.41);
    box(ink, s * 0.345, king ? 0.85 : 0.77, 1.84, king ? 0.27 : 0.064, 0.135, 0.035);
    if (king) {
      box(white, s * 0.34, 0.856, 1.861, 0.211, 0.098, 0.023);
      box(ink, s * 0.284, 0.847, 1.88, 0.055, 0.098, 0.018);
      box(ink, s * 0.34, 0.948, 1.883, 0.43, 0.095, 0.036).rotation.z = s * 0.32;
    } else {
      box(ink, s * 0.172, 0.563, 1.847, 0.081, 0.052, 0.026);
      box(ink, s * 0.23, 0.615, 1.847, 0.05, 0.083, 0.026);
    }
  }
  if (king) {
    box(ink, 0, 0.594, 1.851, 1.12, 0.235, 0.04);
    for (let i = -3; i <= 3; i++) box(white, i * 0.15, 0.594, 1.882, 0.128, 0.171, 0.034);
  } else box(ink, 0, 0.527, 1.847, 0.273, 0.052, 0.026);

  // A compact engine grille under the driver's seat. The king's kart
  // carries the pair of bent metal pipes from the cover.
  for (const y of [0.61, 0.69, 0.77]) box(ink, 0, y, -1.891, 0.453, 0.039, 0.032);
  if (king) for (const s of [-1, 1]) {
    const bend = [s * 0.55, 1.135, -1.37];
    bar(S.chromeMat, [s * 0.55, 0.911, -1.31], bend, 0.142);
    bar(S.chromeMat, bend, [s * 0.55, 1.24, -1.64], 0.145);
    box(ink, s * 0.55, 1.245, -1.651, 0.1, 0.1, 0.021).rotation.x = 0.38;
  }
  above = true;
  box(ink, 0, 0.93, -0.16, 1.14, 0.127, 1.42, 0.06);
  box(plum, 0, 1.124, -0.73, 0.75, 0.473, 0.17, 0.076).rotation.x = -0.16;
  box(king ? ink : white, 0, 1.244, -0.23, 0.52, 0.55, 0.44, 0.055);
  const wheel = part(new THREE.TorusGeometry(0.254, 0.034, 6, 20), ink, 0, 1.14, 0.41);
  wheel.rotation.x = 0.32;
  box(ink, 0, 1.14, 0.41, 0.48, 0.056, 0.06);
  box(gold, 0, 1.14, 0.41, 0.1, 0.1, 0.112);
  for (const s of [-1, 1]) {
    const shoulder = [s * 0.24, 1.29, -0.23], elbow = [s * 0.47, king ? 1.44 : 1.124, 0.074];
    const wrist = [s * 0.21, 1.268, 0.445];
    for (const [a, b] of [[shoulder, elbow], [elbow, wrist]]) {
      bar(king ? gold : white, a, b, 0.115);
    }
    box(king ? ink : white, ...elbow, 0.142, 0.142, 0.142);
    box(king ? pink : white, ...wrist, 0.166, 0.15, 0.171, 0.024);
  }

  if (king) {
    // Square purple face, black beard, flame-orange helmet and upturned horns.
    box(violet, 0, 1.691, -0.22, 0.827, 0.563, 0.69, 0.04);
    box(ink, 0, 1.49, -0.117, 0.86, 0.227, 0.63, 0.027);
    box(ink, 0, 1.38, 0.153, 0.54, 0.12, 0.132);
    box(pink, 0, 1.588, 0.225, 0.24, 0.136, 0.107);
    box(ink, 0, 1.583, 0.283, 0.105, 0.049, 0.025);
    box(orange, 0, 2.021, -0.241, 0.869, 0.246, 0.769, 0.04);
    box(gold, 0, 2.133, -0.241, 0.643, 0.107, 0.661, 0.035);
    box(ink, 0, 1.903, -0.222, 1.022, 0.125, 0.804);
    box(gold, 0, 1.915, -0.222, 1.049, 0.065, 0.83);
    for (const s of [-1, 1]) {
      box(pink, s * 0.376, 1.663, 0.122, 0.17, 0.121, 0.11);
      box(white, s * 0.188, 1.736, 0.135, 0.19, 0.127, 0.033);
      box(ink, s * 0.151, 1.733, 0.16, 0.065, 0.113, 0.025);
      box(ink, s * 0.192, 1.81, 0.16, 0.316, 0.076, 0.052).rotation.z = s * 0.23;
      box(ink, s * 0.232, 1.611, 0.21, 0.259, 0.088, 0.071).rotation.z = -s * 0.24;
      for (const x of [0.13, 0.355]) box(gold, s * x, 2.027, 0.155, 0.059, 0.059, 0.039);
      box(ink, s * 0.49, 2.019, -0.207, 0.144, 0.208, 0.286);
      box(white, s * 0.636, 2.019, -0.207, 0.177, 0.149, 0.198);
      box(white, s * 0.732, 2.146, -0.207, 0.143, 0.277, 0.178, 0.022);
      box(white, s * 0.65, 2.31, -0.207, 0.184, 0.1, 0.147).rotation.z = -s * 0.63;
    }
  } else {
    // The book's long squared ears trail backwards over the rear axle.
    box(white, 0, 1.683, -0.195, 0.791, 0.632, 0.664, 0.048);
    box(white, 0, 1.952, -0.209, 0.622, 0.168, 0.561, 0.037);
    box(ink, 0, 1.562, 0.14, 0.35, 0.128, 0.029);
    for (const s of [-1, 1]) {
      box(ink, s * 0.201, 1.811, 0.144, 0.046, 0.125, 0.023);
      box(ink, s * 0.192, 1.606, 0.15, 0.062, 0.115, 0.027).rotation.z = -s * 0.47;
      for (const x of [0.041, 0.121]) box(white, s * x, 1.567, 0.162, 0.066, 0.079, 0.025);
      const base = [s * 0.17, 1.976, -0.33], bend = [s * 0.26, 2.243, -0.606];
      const tip = [s * 0.42, 2.355, -1.109];
      bar(white, base, bend, 0.172, 0.174);
      bar(white, bend, tip, 0.172, 0.144);
      bar(peach, [s * 0.2, 2.06, -0.294], [s * 0.27, 2.287, -0.529], 0.075, 0.03);
    }
    // The flag streams back from its pole. Share edges between neighbouring checks.
    bar(ink, [-0.607, 0.96, -0.789], [-0.793, 2.29, -0.921], 0.041);
    const corner = (i, j) => [
      -0.793 + 0.084 * i + j * 0.014,
      2.29 - 0.105 * j + 0.033 * Math.sin(i * 1.2),
      -0.921 - 0.084 * i + j * 0.01,
    ];
    for (let i = 0; i < 6; i++) {
      for (let j = 0; j < 4; j++) {
        const tile = new THREE.PlaneGeometry();
        const coords = [corner(i, j), corner(i + 1, j), corner(i, j + 1), corner(i + 1, j + 1)];
        tile.attributes.position.array.set(coords.flat());
        tile.computeVertexNormals();
        tile.setIndex([0, 2, 1, 2, 3, 1, 0, 1, 2, 2, 1, 3]);
        part(tile, (i + j) % 2 ? white : ink, 0, 0, 0);
      }
    }
  }
}
