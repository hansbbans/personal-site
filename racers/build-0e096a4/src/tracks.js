// The five circuits: the shape of the road (control points), the scenery
// theme, and what's laid on it. Pure data, so the race rules and tests can use it.
//
// Points are x, height, z in metres. The first point is the start/finish line,
// in the middle of a straight that runs at least 120 m either way (grid,
// grandstands and gantry sit on it). Each track puts its pit lane on a straight
// or gentle stretch around the midpoint of the lap. The road is a smooth closed
// curve through the points.
import { COURSE, makeCourse, padsFrom, rampAt, mudAt, branchAt } from './course.js';

const arc = (cx, cz, r, a0, a1, steps, y = () => 0) => {
  const out = [];
  for (let k = 1; k < steps; k++) {
    const a = a0 + ((a1 - a0) * k) / steps;
    out.push([cx + r * Math.cos(a), y(k / steps), cz + r * Math.sin(a)]);
  }
  return out;
};

// Half a heart, from the bottom of the right-hand side round to the dip at the top.
const HS = 1.35;
const HEART = [[95, -235], [300, 50], [335, 160], [300, 260], [215, 315], [115, 305], [70, 280]].map(([x, z]) => [x * HS, z * HS]);
function heartPoints() {
  const [ax, az] = HEART[0], [bx, bz] = HEART[1];
  const st = [ax + (bx - ax) * 0.36, az + (bz - az) * 0.36]; // start line a third of the way up
  const right = HEART.slice(1).map(([x, z], i) => [x, [1, 5, 9, 11, 8, 5][i], z]);
  const left = HEART.slice(1).reverse().map(([x, z], i) => [-x, [5, 8, 11, 9, 5, 1][i], z]);
  const pts = [
    [st[0], 0, st[1]], ...right, [0, 3, 240 * HS], ...left,
    [-ax, 0, az], [-50 * HS, 0, -297 * HS], [0, 0, -326 * HS], [50 * HS, 0, -297 * HS], [ax, 0, az],
  ];
  return pts.map(([x, y, z]) => [x - st[0], y, z - st[1]]);
}

// Up the mountain and back: the road climbs to a hairpin, zags down to a
// second hairpin the other way, then runs up and round the top and home.
// Each hairpin turns 165 degrees round a 28 m circle, so the two legs open
// out into a V (they never run side by side).
function zigzagPoints() {
  const R = 28, TURN = (165 * Math.PI) / 180, TOP = 363;
  // hairpin 1: up the start straight, round to the right on screen
  const a1 = Math.PI - TURN;
  const out1 = [R + R * Math.cos(a1), TOP + R * Math.sin(a1)];
  const dir = [Math.sin(a1), -Math.cos(a1)]; // down the zag
  const leg = (k) => [out1[0] + dir[0] * k, out1[1] + dir[1] * k];
  // hairpin 2: at the bottom of the zag, round the other way
  const in2 = leg(378);
  const c2 = [in2[0] - dir[1] * R, in2[1] + dir[0] * R];
  const a2 = Math.atan2(in2[1] - c2[1], in2[0] - c2[0]);
  const x = c2[0] + R * Math.cos(a2 + TURN); // the road heads straight up from here
  const z2 = c2[1] + R * Math.sin(a2 + TURN);
  const at = ([px, pz], y) => [px, y, pz];
  const BR = 114;
  return [
    [0, 0, 0], [0, 0, 120], [0, 1, 240], [0, 4, TOP - 40], [0, 5, TOP - 22], [0, 5.5, TOP],
    ...arc(R, TOP, R, Math.PI, a1, 7, () => 6),
    at(out1, 5.5), at(leg(22), 5), at(leg(120), 4), at(leg(240), 3), at(leg(356), 2.5), at(in2, 2),
    ...arc(c2[0], c2[1], R, a2, a2 + TURN, 7, () => 2),
    [x, 2, z2], [x, 2.5, z2 + 22], [x, 5, 130], [x, 8, 250], [x, 10, TOP],
    ...arc(x + BR, TOP, BR, Math.PI, 0, 8, (k) => 10 + 2 * Math.sin(k * Math.PI)),
    [x + BR * 2, 10, TOP], [x + BR * 2, 8, 240], [x + BR * 2, 6, 100], [x + BR * 2, 4, -50], [x + BR * 2, 1.5, -180],
    ...arc(x + BR, -180, BR, 0, -Math.PI / 2, 5, () => 1),
    [x + BR, 0.5, -180 - BR], [(x + BR * 2) / 2, 0, -180 - BR], [BR, 0, -180 - BR],
    ...arc(BR, -180, BR, -Math.PI / 2, -Math.PI, 5),
    [0, 0, -180], [0, 0, -90],
  ];
}

// Scenery looks: ground colours, the big rocks (mesas or mountains), plants.
export const THEMES = {
  desert: {
    ground: ['#e3b077', '#c98a52', '#b56a3c'],
    shoulder: 0xe2b27a,
    mesa: ['#c9673b', '#dc8c50', '#b8552f', '#e3a465', '#cf7443'],
    plant: 'cactus', plantColors: ['#3f9a55', '#4aa862', '#358a4a', '#5ab06a'],
    rocks: ['#b8683f', '#c57a4c', '#a55a36', '#d08a58'],
    bushes: ['#9aa24a', '#b7a94e', '#7f9443', '#c2b25e'],
    fog: 0xf0c8a0, hemiGround: 0xc28a5c,
  },
  meadow: {
    ground: ['#8fc45a', '#6fae48', '#4f8f3c'],
    shoulder: 0xd8c08a,
    mesa: ['#5f9a46', '#78ad52', '#4f8a3e', '#8fbf62', '#6a9f4a'],
    plant: 'tree', plantColors: ['#3f9a45', '#56b04e', '#ff8fbf', '#2f8a3f', '#ffb3d1'],
    rocks: ['#9a9a92', '#a8a49a', '#8a8a84', '#b8b2a6'],
    bushes: ['#ff6fa8', '#ffd23c', '#ffffff', '#c86bff'],
    fog: 0xd9e6e6, hemiGround: 0x6f9a4a,
  },
  // a snowy mountain pass, with pine trees and falling snow
  snow: {
    ground: ['#f4f7fb', '#dfe7f1', '#c9d5e4'],
    shoulder: 0xeef2f7,
    mesa: ['#f2f5fa', '#c8d3e2', '#e4eaf3', '#aebbd0', '#ffffff'],
    plant: 'pine', plantColors: ['#2f6b4a', '#3b7d55', '#285e40', '#477f5c'],
    rocks: ['#8e98a8', '#a3abb8', '#7c8696', '#b5bdc9'],
    bushes: ['#ffffff', '#e8eef6', '#cfe0d4'],
    fog: 0xe6ecf4, hemiGround: 0xb9c4d4,
    snow: true,
  },
  // a big race track: grass infield, grandstands all round (see speedway.js)
  speedway: {
    ground: ['#7cc456', '#62ad46', '#4f8f3c'],
    shoulder: 0xcfcac0,
    mesa: ['#5f9a46', '#78ad52', '#4f8a3e', '#8fbf62', '#6a9f4a'],
    plant: 'tree', plantColors: ['#3f9a45', '#56b04e', '#2f8a3f', '#6cbf55'],
    rocks: ['#9a9a92', '#a8a49a', '#8a8a84', '#b8b2a6'],
    bushes: ['#4f9a40', '#6fb04e', '#ffd23c', '#ffffff'],
    fog: 0xd6e4ee, hemiGround: 0x6f9a4a,
    speedway: true, hills: 0.25,
  },
};

THEMES.canyon = {
  ...THEMES.desert, night: true,
  ground: ['#62518b', '#986084', '#443765'], shoulder: 0x8778a4,
  mesa: ['#563967', '#9d5575', '#663861', '#bc6782', '#7a4c83'],
  fog: 0x5657a0, hemiGround: 0x775993,
};

export const TRACKS = [
  {
    id: 'valley',
    name: 'Vroom Valley',
    theme: 'desert',
    points: [
      [0, 0, 0], [0, 0, 165], [0, 0.5, 330], [75, 3, 495], [255, 7, 592.5], [435, 5, 517.5], [517.5, 1, 330],
      [435, -2, 150], [502.5, 0, -45], [465, 5, -255], [285, 9, -375], [105, 6, -322.5], [7.5, 2, -195], [0, 0.3, -90],
    ],
    course: COURSE,
  },
  {
    id: 'oval',
    name: 'Speedway Oval',
    theme: 'speedway',
    points: [
      [0, 0, 0], [0, 0, 115.5], [0, 0, 229.5], [0, 0, 345],
      ...arc(187.5, 345, 187.5, Math.PI, 0, 6, (k) => 2 * Math.sin(k * Math.PI)),
      [375, 1, 345], [375, 3, 237], [375, 6, 129], [375, 7, 22.5], [375, 6, -85.5], [375, 3, -193.5], [375, 1, -300],
      ...arc(187.5, -300, 187.5, 0, -Math.PI, 6, (k) => 2 * Math.sin(k * Math.PI)),
      [0, 0, -300], [0, 0, -199.5], [0, 0, -100.5],
    ],
    course: makeCourse({
      pads: padsFrom([
        [255, 1], [390, 5], [600, 0], [780, 6], [780, 7], [960, 2], [1325, 5],
        [1390, 2], [1390, 3], [1390, 4], [1575, 0], [1875, 6], [1875, 7], [2025, 1], [2345, 5],
      ]),
      ramp: rampAt(1430),
      walls: [{ s: 1640 }],
      mud: [mudAt(450, 'left'), mudAt(1725, 'middle'), mudAt(2185, 'right')],
      pit: { s: 1220 },
    }),
  },
  {
    id: 'heart',
    name: 'Sweetheart Meadow',
    theme: 'meadow',
    points: heartPoints(),
    course: makeCourse({
      pads: padsFrom([
        [255, 1], [450, 5], [630, 0], [840, 6], [840, 7], [1050, 2], [1230, 5],
        [1500, 0], [1650, 4], [2090, 2], [2090, 3], [2090, 4], [2340, 1], [2580, 5], [2580, 7],
      ]),
      ramp: rampAt(2130),
      walls: [{ s: 2245 }],
      mud: [mudAt(720, 'left'), mudAt(1350, 'middle'), mudAt(1560, 'right')],
      pit: { s: 1960 },
    }),
  },
  {
    id: 'snake',
    name: 'Wiggle Canyon',
    theme: 'canyon',
    points: [
      [0, 0, 0], [0, 0, 180], [0, 1, 345], [45, 3, 480], [165, 5, 547.5], [300, 6, 517.5],
      [367.5, 8, 405], [465, 4, 240], [375, 10, 45], [285, 4, -135], [375, 9, -315], [450, 3, -450],
      [345, 1, -570], [180, 0, -570], [60, 0, -465], [0, 0, -300], [0, 0, -150],
    ],
    course: makeCourse({
      pads: padsFrom([
        [255, 1], [390, 5], [600, 0], [780, 6], [780, 7], [1050, 5], [1190, 2], [1190, 3], [1190, 4],
        [1425, 0], [1800, 1], [2025, 5], [2400, 0], [2625, 6], [2625, 7],
      ]),
      ramp: rampAt(1230),
      walls: [{ s: 1880 }],
      mud: [mudAt(450, 'right'), mudAt(960, 'left'), mudAt(2250, 'middle')],
      pit: { s: 1680 },
    }),
  },
  {
    id: 'zigzag',
    name: 'Zig-Zag Mountain',
    theme: 'snow',
    points: zigzagPoints(),
    // hairpins at about 361-440 and 817-897; the pads after them boost you out
    course: makeCourse({
      pads: padsFrom([
        [255, 1], [460, 5], [600, 0], [920, 2], [1040, 5], [1170, 1],
        [1350, 0], [1500, 6], [1500, 7], [1930, 2], [1930, 3], [1930, 4], [2220, 5], [2640, 6], [2640, 7],
      ]),
      ramp: rampAt(1970),
      walls: [{ s: 2085 }],
      mud: [mudAt(675, 'left'), mudAt(1230, 'middle'), mudAt(2400, 'right')],
      branches: [branchAt(1110, -1), branchAt(2535, 1)],
      pit: { s: 1790 },
    }),
  },
];

export const trackById = (id) => TRACKS.find((t) => t.id === id) || TRACKS[0];
