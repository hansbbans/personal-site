// The five circuits: the shape of the road (control points), the scenery
// theme, and what's laid on it. Pure data, so the race rules and tests can use it.
//
// Points are x, height, z in metres. The first point is the start/finish line,
// in the middle of a straight that runs at least 120 m either way (grid,
// grandstands, gantry and the pit box all sit on it). The road is a smooth
// closed curve through the points.
import { COURSE, makeCourse, padsFrom, rampAt, mudAt, branchAt, PIT_S } from './course.js';

const arc = (cx, cz, r, a0, a1, steps, y = () => 0) => {
  const out = [];
  for (let k = 1; k < steps; k++) {
    const a = a0 + ((a1 - a0) * k) / steps;
    out.push([cx + r * Math.cos(a), y(k / steps), cz + r * Math.sin(a)]);
  }
  return out;
};

// Half a heart, from the bottom of the right-hand side round to the dip at the top.
const HS = 0.9;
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
  const R = 28, TURN = (165 * Math.PI) / 180, TOP = 230;
  // hairpin 1: up the start straight, round to the right on screen
  const a1 = Math.PI - TURN;
  const out1 = [R + R * Math.cos(a1), TOP + R * Math.sin(a1)];
  const dir = [Math.sin(a1), -Math.cos(a1)]; // down the zag
  const leg = (k) => [out1[0] + dir[0] * k, out1[1] + dir[1] * k];
  // hairpin 2: at the bottom of the zag, round the other way
  const in2 = leg(240);
  const c2 = [in2[0] - dir[1] * R, in2[1] + dir[0] * R];
  const a2 = Math.atan2(in2[1] - c2[1], in2[0] - c2[0]);
  const x = c2[0] + R * Math.cos(a2 + TURN); // the road heads straight up from here
  const z2 = c2[1] + R * Math.sin(a2 + TURN);
  const at = ([px, pz], y) => [px, y, pz];
  return [
    [0, 0, 0], [0, 0.5, 100], [0, 3, 175], [0, 5, TOP - 22], [0, 5.5, TOP],
    ...arc(R, TOP, R, Math.PI, a1, 7, () => 6),
    at(out1, 5.5), at(leg(22), 5), at(leg(80), 4), at(leg(160), 3), at(leg(218), 2.5), at(in2, 2),
    ...arc(c2[0], c2[1], R, a2, a2 + TURN, 7, () => 2),
    [x, 2, z2], [x, 2.5, z2 + 22], [x, 5, 110], [x, 9, 200], [x, 10, 230],
    ...arc(x + 70, 230, 70, Math.PI, 0, 6, (k) => 10 + 2 * Math.sin(k * Math.PI)),
    [x + 140, 10, 230], [x + 140, 8, 150], [x + 140, 5, 50], [x + 140, 3, -50], [x + 140, 1.5, -120],
    ...arc(x + 70, -120, 70, 0, -Math.PI / 2, 4, () => 1),
    [x + 70, 0.5, -190], [(x + 140) / 2, 0, -190], [70, 0, -190],
    ...arc(70, -120, 70, -Math.PI / 2, -Math.PI, 4),
    [0, 0, -120], [0, 0, -60],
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

export const TRACKS = [
  {
    id: 'valley',
    name: 'Vroom Valley',
    theme: 'desert',
    points: [
      [0, 0, 0], [0, 0, 110], [0, 0.5, 220], [50, 3, 330], [170, 7, 395], [290, 5, 345], [345, 1, 220],
      [290, -2, 100], [335, 0, -30], [310, 5, -170], [190, 9, -250], [70, 6, -215], [5, 2, -130], [0, 0.3, -60],
    ],
    course: COURSE,
  },
  {
    id: 'oval',
    name: 'Speedway Oval',
    theme: 'speedway',
    points: [
      [0, 0, 0], [0, 0, 77], [0, 0, 153], [0, 0, 230],
      ...arc(125, 230, 125, Math.PI, 0, 6, (k) => 2 * Math.sin(k * Math.PI)),
      [250, 1, 230], [250, 3, 158], [250, 6, 86], [250, 7, 15], [250, 6, -57], [250, 3, -129], [250, 1, -200],
      ...arc(125, -200, 125, 0, -Math.PI, 6, (k) => 2 * Math.sin(k * Math.PI)),
      [0, 0, -200], [0, 0, -133], [0, 0, -67],
    ],
    course: makeCourse({
      pads: padsFrom([
        [170, 1], [260, 5], [400, 0], [520, 6], [640, 2], [750, 2], [750, 3], [750, 4],
        [880, 5], [1050, 0], [1250, 6], [1350, 1], [1540, 5],
      ]),
      ramp: rampAt(790),
      walls: [{ s: 930 }],
      mud: [mudAt(300, 'left'), mudAt(1150, 'middle'), mudAt(1450, 'right')],
      pit: { s: PIT_S },
    }),
  },
  {
    id: 'heart',
    name: 'Sweetheart Meadow',
    theme: 'meadow',
    points: heartPoints(),
    course: makeCourse({
      pads: padsFrom([
        [170, 1], [300, 5], [420, 0], [560, 6], [700, 2], [820, 5],
        [1000, 0], [1100, 4], [1290, 2], [1290, 3], [1290, 4], [1560, 1], [1720, 5],
      ]),
      ramp: rampAt(1330),
      walls: [{ s: 1470 }],
      mud: [mudAt(480, 'left'), mudAt(900, 'middle'), mudAt(1150, 'right')],
      pit: { s: PIT_S },
    }),
  },
  {
    id: 'snake',
    name: 'Wiggle Canyon',
    theme: 'desert',
    points: [
      [0, 0, 0], [0, 0, 120], [0, 1, 230], [30, 3, 320], [110, 5, 365], [200, 6, 345],
      [245, 8, 270], [310, 4, 160], [250, 10, 30], [190, 4, -90], [250, 9, -210], [300, 3, -300],
      [230, 1, -380], [120, 0, -380], [40, 0, -310], [0, 0, -200], [0, 0, -100],
    ],
    course: makeCourse({
      pads: padsFrom([
        [170, 1], [260, 5], [400, 0], [520, 6], [700, 5], [780, 2], [780, 3], [780, 4],
        [950, 0], [1200, 1], [1350, 5], [1600, 0], [1750, 6],
      ]),
      ramp: rampAt(820),
      walls: [{ s: 1090 }],
      mud: [mudAt(300, 'right'), mudAt(640, 'left'), mudAt(1500, 'middle')],
      pit: { s: PIT_S },
    }),
  },
  {
    id: 'zigzag',
    name: 'Zig-Zag Mountain',
    theme: 'snow',
    points: zigzagPoints(),
    // hairpins at about 230-310 and 551-631; the pads after them boost you out
    course: makeCourse({
      pads: padsFrom([
        [170, 1], [320, 5], [400, 0], [645, 2], [700, 5], [780, 1],
        [900, 0], [1000, 6], [1110, 2], [1110, 3], [1110, 4], [1480, 5], [1760, 6],
      ]),
      ramp: rampAt(1150),
      walls: [{ s: 1340 }],
      mud: [mudAt(450, 'left'), mudAt(820, 'middle'), mudAt(1600, 'right')],
      branches: [branchAt(745, -1), branchAt(1690, 1)],
      pit: { s: PIT_S },
    }),
  },
];

export const trackById = (id) => TRACKS.find((t) => t.id === id) || TRACKS[0];
