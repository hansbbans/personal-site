// Things laid on the circuit: boost pads, the jump ramp, the foam wall, mud
// pits and the pit box. Pure data and maths (no rendering), shared by the race
// rules and the scenery.

export const LANE_W = 2.3;
// a car's footprint where two cars touch: nose to tail, and side to side
export const CAR_L = 4.3;
export const contactDistance = (a, b) => ((a.length ?? CAR_L) + (b.length ?? CAR_L)) / 2;
export const CAR_W = 1.95;
export const LANE_COUNT = 8; // one lane per car
export const ROAD_HALF = (LANE_COUNT / 2) * LANE_W + 0.4;
// Lane 0 is the leftmost lane. Positive lateral offset = left of the centre line.
export const laneOffset = (i) => ((LANE_COUNT - 1) / 2 - i) * LANE_W;

// How far the player can steer from the centre line. Keeps all four wheels on
// the asphalt, inside the curbs.
export const LAT_MAX = ROAD_HALF - 1.25;

export const PAD_LEN = 6;
export const PAD_HALF_W = 1.05;

// Centre the jump on lane 3, under the three approach pads in lanes 2–4. Steer
// onto it to jump, or drive round it. The car takes off at s + len.
// edge: how far past halfW the wedge itself reaches. A car counts as on the
// ramp while its centre is within halfW + catch (its inner wheels are on it).
const RAMP_SHAPE = { len: 11, h: 1.5, lat: laneOffset(3), halfW: LANE_W * 1.5, edge: 0.15, catch: 0.65 };
export const rampAt = (s) => ({ s, ...RAMP_SHAPE });

// The golden ring hangs over the flight path, `ahead` metres past the ramp's
// lip. y is its centre above the road, r its inner radius: a car flying off
// the ramp at anything from 32 m/s to a full boost goes through it, and a car
// that drove round the ramp passes underneath.
const RING_SHAPE = { ahead: 15, y: 4.3, r: 3.8 };
export const ringFor = (ramp) => ({ s: ramp.s + ramp.len + RING_SHAPE.ahead, lat: ramp.lat ?? 0, y: RING_SHAPE.y, r: RING_SHAPE.r });

// Mud pits make cars slip for a little bit and lose speed.
// Each covers three lanes on one side, or the three jump lanes.
export const MUD_LEN = 24;
const MUD_SPAN = { left: [laneOffset(1), LANE_W * 1.5], middle: [laneOffset(3), LANE_W * 1.5], right: [laneOffset(LANE_COUNT - 2), LANE_W * 1.5] };
export const mudAt = (s, where) => ({ s, len: MUD_LEN, lat: MUD_SPAN[where][0], halfW: MUD_SPAN[where][1] });

// The foam-brick wall right across the road. Also just for fun: cars burst
// through it without slowing down.
export const WALL_T = 0.7; // thickness along the road

// The pit box sits beside a straight or gentle stretch around the midpoint of
// the track, on the right. In the 3-lap race every car stops there midway
// through lap 2 for new wheels.
export const PIT_S = 990;

// Falling tree branch on the snow track: drops from a roadside pine across one
// half of the road as the player approaches. Driving over it acts like a speed
// bump (little slowdown + hop); steering into the open half avoids it cleanly.
export const BRANCH_TRIGGER = 115; // metres ahead of the branch when it snaps
export const BRANCH_FALL_TIME = 0.6; // seconds to tumble onto the asphalt
export const BRANCH_RESET_BEHIND = 220; // metres past before it resets for next lap
const BRANCH_TIP = 1.2; // gap from the centre line: the centre and the opposite half stay open
export const branchAt = (s, side) => {
  const halfW = (ROAD_HALF - BRANCH_TIP) / 2;
  return { s, side, lat: side * (BRANCH_TIP + halfW), halfW };
};

// [distance along the lap in metres, lane] -> pad
export const padsFrom = (list) => list.map(([s, lane]) => ({ s, lat: laneOffset(lane) }));

export function makeCourse({ pads = [], ramp = null, walls = [], mud = [], pit = null, branches = [] } = {}) {
  return { pads, ramp, ring: ramp ? ringFor(ramp) : null, walls, mud, pit, branches, latMax: LAT_MAX };
}

// Vroom Valley, the original desert circuit. Lanes alternate sides so reaching
// the pads takes steering; the trio before the ramp makes a long jump longer.
export const RAMP = rampAt(1560);
export const BOOST_PADS = padsFrom([
  [225, 1], [450, 5], [585, 0], [790, 6], [790, 7], [1095, 2], [1260, 5],
  [1520, 2], [1520, 3], [1520, 4], [1770, 0], [1980, 6], [1980, 7], [2220, 1], [2415, 5],
]);
export const COURSE = makeCourse({
  pads: BOOST_PADS,
  ramp: RAMP,
  walls: [{ s: 1875 }],
  mud: [mudAt(555, 'right'), mudAt(1340, 'left'), mudAt(2095, 'middle')],
  pit: { s: PIT_S },
});

// Height of the ramp surface above the road at lap distance s and lateral
// offset lat (omit lat to ask about the middle of the ramp).
export function rampHeight(ramp, s, lat = ramp ? ramp.lat ?? 0 : 0) {
  if (!ramp || s < ramp.s || s > ramp.s + ramp.len) return 0;
  if (ramp.halfW !== undefined && Math.abs(lat - (ramp.lat ?? 0)) > ramp.halfW + (ramp.catch ?? 0)) return 0;
  return (ramp.h * (s - ramp.s)) / ramp.len;
}

// Is a car at lateral offset lat inside mud pit m (lap distance sl)?
export function inMud(m, sl, lat) {
  return sl >= m.s && sl <= m.s + m.len && Math.abs(lat - m.lat) < m.halfW - 0.2;
}

// Does a car at lateral offset lat hit fallen branch b?
export function inBranch(b, lat) {
  return Math.abs(lat - b.lat) < b.halfW + 0.45;
}
