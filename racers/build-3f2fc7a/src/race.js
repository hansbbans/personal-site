// Pure race rules: no rendering, so it can be tested from Node.
import { clamp, lerp, smoothstep, mulberry32, shuffle, TAU } from './util.js';
import {
  LANE_COUNT, contactDistance, laneOffset, rampHeight, inMud, inBranch,
  LAT_MAX, PAD_LEN, PAD_HALF_W, BRANCH_TRIGGER, BRANCH_FALL_TIME, BRANCH_RESET_BEHIND, CAR_L, CAR_W,
} from './course.js';
import { PitLane } from './pitlane.js';

export const PLAYER_VMAX = 62; // m/s
export const LAUNCH_ACCEL = 16; // m/s^2 from a standstill; everyone gets the same
// The pick-up eases off as a car nears its top speed, but never below this
// share of LAUNCH_ACCEL, so holding fast really gets there (~8 s, not ~20 s).
export const TOP_PULL = 0.35;
export const START_S = -4.3; // car centres sit just behind the start line (s = 0)
export const COAST_V = 20; // speed the car settles at with no pedal held
export const COAST_DECEL = 2.5; // gentle: letting go for a moment costs little

export const BOOST_V = 76; // m/s while a boost pad is pushing you
export const BOOST_TIME = 1.7; // seconds
export const BRANCH_SLOW = 0.8; // speed-bump slowdown when driving over a fallen branch
export const MUD_SLIP_TIME = 1.6; // seconds of slip/fishtail after entering mud
export const MUD_SLOW_SHARE = 0.35; // active speed loss while inMud or slipT > MUD_SLIP_TIME * MUD_SLOW_SHARE
export const MUD_DECEL = 16; // m/s^2 player mud drag
export const MUD_RIVAL_SCALE = 0.5; // rivals slow at half the player's drag
export const MUD_MIN_V = 15; // m/s floor so coasting/stopped cars never stall in mud
export const MUD_SLIP_PULL = 0.35; // reduced traction multiplier while regaining grip
export const MUD_SLIP_YAW = 0.38; // rad (~21.8 deg) peak fishtail nose swing
export const MUD_SLIP_AMP = 0.30; // m peak lateral slip displacement (returns to 0; fits inside lane gap)
const BOOST_ACCEL = 38;
const OVERSPEED_DECEL = 7; // how quickly the extra speed from a boost wears off
export const STEER_SPEED = 7; // m/s sideways at full lock
const STEER_RESPONSE = 9;
export const MAX_YAW = 0.2; // rad (~11 degrees): the nose never swings round further
export const GRAVITY = 24; // a little heavier than real, so jumps feel snappy
export { CAR_L, CAR_W }; // nose-to-tail and side-to-side spacing when two cars touch (course.js)
const CAR_MID = 0.7; // height of the middle of a car above its wheels
const DODGE_LOOK = 20; // a rival this close behind a slower player moves over...
const DODGE_LEAD = 1.6; // ...plus this many seconds of closing speed
const DODGE_SPEED = 4.5; // m/s sideways for a dodging rival

// Rival top speeds. The best are just above the player's, so holding "fast"
// with no boosts finishes about 3rd, one boost about 2nd, two boosts wins.
const RIVAL_SPEEDS = [55.5, 57, 58, 59, 60.5, 62, 63];

export const DEFAULT_TUNING = {
  rivalSpeeds: RIVAL_SPEEDS,
  aheadSlow: 0.35, // how much a rival far ahead eases off
  aheadNear: 40,
  aheadFar: 130,
  behindBoost: 0.05, // how much a rival far behind pushes
  behindNear: 30,
  behindFar: 150,
};

// How hard a car picks up speed on the way to its top speed: strong off the
// line, easing as it climbs, then a steady last push right up to the top.
export function pickup(v, vTop) {
  return v < vTop ? LAUNCH_ACCEL * Math.max(1 - v / vTop, TOP_PULL) : 0;
}

// Clamped lap status for the HUD: always 1..total, never 0 or total + 1.
export function lapStatus(currentLap, totalLaps) {
  const total = Math.max(1, Math.floor(Number(totalLaps) || 1));
  const raw = Number.isFinite(currentLap) ? Math.floor(currentLap) : 1;
  const current = clamp(raw, 1, total);
  return { current, total, text: `LAP ${current}/${total}`, isFinal: current === total };
}

export class Race {
  // course: { pads: [{s, lat}], ramp: {s, len, h} | null, walls: [{s}],
  // mud: [{s, len, lat, halfW}], branches: [{s, side, lat, halfW}],
  // pit: {s} | null, latMax }. Defaults to a bare road so the core race rules
  // can be tested on their own.
  // pitLap: the lap on which every car stops in the pits (0 = no stops).
  constructor({ trackLength, laps = 2, pitLap = 0, playerIndex = 2, count = LANE_COUNT, lengths = [], seed = 1, tuning = {}, course = {} }) {
    this.tune = { ...DEFAULT_TUNING, ...tuning };
    this.course = { pads: [], ramp: null, ring: null, walls: [], mud: [], branches: [], pit: null, latMax: LAT_MAX, ...course };
    // { type: 'boost' | 'jump' | 'land' | 'bump' | 'wall' | 'mud' | 'pit' | 'pitStop' | 'pitGo' | 'ring' |
    //   'branchFall' | 'branchLand' | 'branchBump', car, ... }
    this.events = [];
    this.branches = this.course.branches.map((b, index) => ({ ...b, index, state: 'tree', fallT: 0, lap: 0, targetS: 0 }));
    this.pitLap = this.course.pit && pitLap >= 1 && pitLap <= laps ? pitLap : 0;
    this.slowHeld = false; // is SLOW down? (a stopped car is not "braking", but the key is still held)
    this.L = trackLength;
    this.laps = laps;
    this.total = laps * trackLength;
    this.time = 0;
    this.started = false;
    this.finishedCount = 0;
    this.rivalsDoneAt = -1;
    const rnd = mulberry32(seed);
    const speeds = shuffle(this.tune.rivalSpeeds.slice(), rnd);
    this.cars = [];
    let k = 0;
    for (let i = 0; i < count; i++) {
      const isPlayer = i === playerIndex;
      this.cars.push({
        index: i,
        length: lengths[i] ?? CAR_L,
        isPlayer,
        s: START_S,
        v: 0,
        a: 0,
        vTop: isPlayer ? PLAYER_VMAX : speeds[k++ % speeds.length],
        delay: isPlayer ? 0 : rnd() * 0.12, // tiny stagger off the line, not a head start
        phase: rnd() * TAU,
        throttle: 0,
        braking: false,
        home: laneOffset(i), // the lane this car starts in
        lat: laneOffset(i), // metres left of the centre line
        latV: 0,
        yaw: 0, // nose angle relative to the road, from steering
        y: 0, // height above the road (ramp and jump)
        ground: 0, // height of the surface under the car (ramp)
        vy: 0,
        air: false,
        pitch: 0,
        boostT: 0,
        banked: 0, // boosts saved up from the golden ring (player only)
        inMud: false,
        slipT: 0,
        slipDir: 1,
        slipYaw: 0,
        slipOff: 0,
        mudPit: null,
        finished: false,
        finishTime: 0,
        place: 0,
        pit: null, // its pit stop (pitlane.js), once it has been called in
        lost: 0, // metres lost to its pit stop, so the rubber band can leave them out
      });
    }
    this.player = this.cars[playerIndex];
    this.lane = this.pitLap
      ? new PitLane({ pitS: this.course.pit.s, L: trackLength, pitLap: this.pitLap, n: count, pickup })
      : null;
  }

  // Is car c in the pit lane (called in and not yet back on the road)?
  inLane(c) {
    return !!c.pit && !c.pit.done;
  }

  // The player's pit stop while it is on (from the call until it is back on
  // the road; the keys do nothing meanwhile), else null.
  get pitRun() {
    return this.inLane(this.player) ? this.player.pit : null;
  }

  // Is the player stopping (called in and not yet away from its box)?
  get pitting() {
    const st = this.pitRun;
    return !!st && st.phase !== 'out';
  }

  start() {
    this.started = true;
  }

  update(dt, input) {
    if (!this.started || dt <= 0) return;
    this.time += dt;
    const p = this.player;
    const home = []; // cars that take the flag in this step
    // the pit lane drives every car in it, all at once
    if (this.lane) this.lane.step(dt, this.time, this.events);
    const pIn = this.inLane(p);
    const pOff = pIn && p.lat < -this.course.latMax - 0.5;
    for (const c of this.cars) {
      if (this.inLane(c)) continue;
      const prevV = c.v;
      const slipping = c.slipT > 0;
      const mudDrag = c.inMud || c.slipT > MUD_SLIP_TIME * MUD_SLOW_SHARE;
      if (c.isPlayer && !c.finished) {
        this.slowHeld = !!input.down;
        if (input.down) {
          c.v = Math.max(0, c.v - 34 * dt);
          c.throttle = 0;
          c.boostT = 0;
        } else if (c.boostT > 0) {
          c.boostT -= dt;
          c.v = Math.min(Math.max(c.v, BOOST_V), c.v + BOOST_ACCEL * dt);
          c.throttle = 1;
        } else if (mudDrag) {
          if (c.v > MUD_MIN_V) c.v = Math.max(MUD_MIN_V, c.v - MUD_DECEL * dt);
          else if (input.up) c.v = Math.min(MUD_MIN_V, c.v + pickup(c.v, PLAYER_VMAX) * MUD_SLIP_PULL * dt);
          else c.v = Math.min(MUD_MIN_V, c.v + 4 * MUD_SLIP_PULL * dt);
          c.throttle = input.up ? 1 : 0.2;
        } else if (c.v > PLAYER_VMAX) {
          c.v = Math.max(PLAYER_VMAX, c.v - OVERSPEED_DECEL * dt);
          c.throttle = input.up ? 1 : 0.2;
        } else if (input.up) {
          c.v = Math.min(PLAYER_VMAX, c.v + pickup(c.v, PLAYER_VMAX) * (slipping ? MUD_SLIP_PULL : 1) * dt);
          c.throttle = 1;
        } else if (c.v > COAST_V) {
          c.v = Math.max(COAST_V, c.v - COAST_DECEL * dt);
          c.throttle = 0.2;
        } else {
          c.v = Math.min(COAST_V, c.v + 4 * dt);
          c.throttle = 0.3;
        }
        c.braking = !!input.down && prevV > 0.5;
        this._steer(c, dt, input);
      } else {
        let target;
        if (c.finished) {
          target = c.isPlayer ? 24 : 30; // cool-down cruise after the flag
        } else if (this.time < c.delay) {
          target = 0;
        } else {
          let band = 1;
          if (!p.finished && this.time > 3) {
            // measured as if nobody had stopped in the pits
            const gap = c.s + c.lost - (p.s + p.lost);
            // Rivals far ahead ease off; rivals far behind push harder.
            const k = this.tune;
            if (gap > 0) band -= k.aheadSlow * smoothstep(k.aheadNear, k.aheadFar, gap);
            else band += k.behindBoost * smoothstep(k.behindNear, k.behindFar, -gap);
          }
          target = c.vTop * band * (1 + 0.015 * Math.sin(this.time * 0.7 + c.phase));
        }
        // Stuck behind a slower player with nowhere to go yet: ease off
        // instead of ramming, so nobody stops dead. That goes on after the
        // flag, when the camera is on the player's car and the rest come home.
        if (!c.isPlayer && this.time >= c.delay && !pOff) {
          const gap = this._roadGap(p.s - c.s);
          if (gap > 0 && Math.abs(p.lat - c.lat) < CAR_W + 0.1) {
            target = Math.min(target, p.v + Math.max(0, gap - contactDistance(c, p) - 1) * 1.5);
          }
        }
        // Rivals pick up speed on the player's curve, scaled to their own top
        // speed, so nobody gets a jump at the start.
        const pull = !c.finished && slipping ? lerp(1, MUD_SLIP_PULL, MUD_RIVAL_SCALE) : 1;
        let a = clamp((target - c.v) / 2.0, -14, pickup(c.v, c.vTop) * pull);
        // One combined deceleration limit so mud drag never stacks on AI braking.
        if (!c.finished && mudDrag) {
          a = c.v > MUD_MIN_V
            ? Math.max(-14, Math.min(a, -MUD_DECEL * MUD_RIVAL_SCALE))
            : Math.min(a, pickup(c.v, c.vTop) * pull);
        }
        c.v = a > 0 ? Math.min(c.v + a * dt, c.vTop) : Math.max(0, c.v + a * dt);
        c.throttle = clamp(0.45 + a / 14, 0, 1);
        c.braking = a < -5 && !mudDrag;
        if (c.isPlayer) this._steer(c, dt, {}); // after the flag: drift straight
        else this._dodge(c, dt);
      }
      c.a = (c.v - prevV) / dt;
      const prevS = c.s;
      c.s += c.v * dt;
      this._jump(c, dt);
      if (c.isPlayer && !c.finished) {
        this._pads(c, prevS);
        this._ring(c, prevS);
      }
      this._fun(c, prevS, dt);
      this._branches(c, prevS);
      if (!c.finished && c.s >= this.total) {
        this._finish(c);
        home.push({ c, at: (this.total - prevS) / (c.s - prevS) });
      }
      if (this.lane) this.lane.check(c, prevS);
    }
    if (this.lane) this.lane.call(this.time, this.events);
    // A photo finish: cars that crossed in the same step are placed in the
    // order they reached the line, not in the order they are numbered.
    if (home.length > 1) {
      const first = Math.min(...home.map((h) => h.c.place));
      home.sort((x, y) => x.at - y.at).forEach((h, k) => { h.c.place = first + k; });
    }
    this._updateBranches(dt);
    this._collide();
    // If every rival is home and the player is dawdling, don't make a small
    // child wait: call the race a few seconds later (once out of the pit lane).
    if (!p.finished && this.finishedCount >= this.cars.length - 1) {
      if (this.rivalsDoneAt < 0) this.rivalsDoneAt = this.time;
      if (this.time - this.rivalsDoneAt > 5 && !this.inLane(p)) this._finish(p);
    }
  }

  lapS(s) {
    return ((s % this.L) + this.L) % this.L;
  }

  // Whole laps between two cars d metres of race distance apart. A car that
  // has been lapped is a lap behind in the race, and right there on the road.
  _lapsApart(d) {
    return this.L * Math.round(d / this.L);
  }

  // How far apart two cars are on the road, whole laps taken out.
  _roadGap(d) {
    return d - this._lapsApart(d);
  }

  _slipWave(c) {
    if (c.slipT <= 0) return 0;
    const q = 1 - clamp(c.slipT / MUD_SLIP_TIME, 0, 1);
    return Math.sin(q * Math.PI * 3) * Math.sin(q * Math.PI);
  }

  // Left / right slide the player across the road. Sideways speed eases in and
  // out, fades as the car slows, and the road edge is a soft limit you can't pass.
  _steer(c, dt, input) {
    const steer = (input.left ? 1 : 0) - (input.right ? 1 : 0);
    const grip = clamp(c.v / 12, 0, 1);
    const u = c.slipT > 0 ? clamp(c.slipT / MUD_SLIP_TIME, 0, 1) : 0;
    const resp = lerp(STEER_RESPONSE, 2.5, u);
    const auth = lerp(1, 0.5, u);
    c.latV += (steer * STEER_SPEED * auth * grip - c.latV) * Math.min(1, resp * dt);
    this._moveLat(c, dt);
  }

  _moveLat(c, dt) {
    const max = this.course.latMax;
    const grip = clamp(c.v / 12, 0, 1);
    const u = c.slipT > 0 ? clamp(c.slipT / MUD_SLIP_TIME, 0, 1) : 0;
    // Recover base steering lane so the bounded slip wiggle returns to zero drift.
    let base = clamp(c.lat - c.slipOff, -max, max);
    // Ease into the edge instead of hitting a wall.
    const room = max - Math.abs(base);
    const outward = Math.sign(c.latV) === Math.sign(base);
    if (outward) {
      const allowed = STEER_SPEED * clamp(room / 0.9, 0, 1);
      c.latV = Math.sign(c.latV) * Math.min(Math.abs(c.latV), allowed);
    }
    base = clamp(base + c.latV * dt, -max, max);
    const wave = this._slipWave(c);
    const wantOff = u > 0 ? c.slipDir * wave * MUD_SLIP_AMP * grip : 0;
    c.lat = clamp(base + wantOff, -max, max);
    c.slipOff = c.lat - base;
    c.slipYaw = u > 0 ? c.slipDir * wave * MUD_SLIP_YAW * grip : 0;
    c.yaw = clamp(Math.atan2(c.latV, Math.max(c.v, 8)), -MAX_YAW, MAX_YAW) + c.slipYaw;
  }

  // Rivals keep their lane, but move over rather than ram a slower player
  // sitting in it, then drift home once the way is clear.
  _dodge(c, dt) {
    const p = this.player;
    const max = this.course.latMax;
    let target = c.home;
    const gap = this._roadGap(p.s - c.s);
    const blocking = (lat) => Math.abs(p.lat - lat) < CAR_W + 0.3;
    // another rival already in (or moving through) that bit of road
    const taken = (lat) => this.cars.some((o) => o !== c && o !== p && !this.inLane(o) &&
      Math.abs(this._roadGap(o.s - c.s)) < contactDistance(c, o) + 6 && Math.abs(o.lat - lat) < CAR_W + 0.05);
    const look = DODGE_LOOK + Math.max(0, c.v - p.v) * DODGE_LEAD;
    if (this.inLane(p) && p.lat < -max - 0.5) {
      // the player is off the road, in the pit lane: nothing to get round
    } else if (gap > -contactDistance(c, p) && gap < look && p.v < c.v + 2 && blocking(c.lat)) {
      // pass on the nearer free side; if both are taken, stay put and ease off
      const sides = [p.lat + CAR_W + 0.4, p.lat - CAR_W - 0.4]
        .filter((l) => Math.abs(l) <= max && !taken(l))
        .sort((x, y) => Math.abs(x - c.lat) - Math.abs(y - c.lat));
      if (sides.length) target = sides[0];
      else target = c.lat;
    } else if (Math.abs(gap) < contactDistance(c, p) + 3 && blocking(c.home) && !blocking(c.lat)) {
      target = c.lat; // alongside the player: wait before moving back
    }
    const step = DODGE_SPEED * dt;
    const prev = c.lat;
    c.lat += clamp(target - c.lat, -step, step);
    c.latV = (c.lat - prev) / dt;
    const u = c.slipT > 0 ? clamp(c.slipT / MUD_SLIP_TIME, 0, 1) : 0;
    const grip = clamp(c.v / 12, 0, 1);
    c.slipYaw = u > 0 ? c.slipDir * this._slipWave(c) * MUD_SLIP_YAW * grip : 0;
    c.yaw = clamp(Math.atan2(c.latV, Math.max(c.v, 8)), -MAX_YAW, MAX_YAW) * 0.6 + c.slipYaw;
  }

  // Up the ramp, off the lip, fly, land.
  _jump(c, dt) {
    const ramp = this.course.ramp;
    if (!ramp) return;
    const sl = this.lapS(c.s);
    const g = rampHeight(ramp, sl, c.lat);
    c.ground = g;
    const slope = ramp.h / ramp.len;
    const pastLip = sl >= ramp.s + ramp.len && sl < ramp.s + ramp.len + 30;
    if (c.air) {
      c.vy -= GRAVITY * dt;
      c.y += c.vy * dt;
      if (c.y <= g) {
        this.events.push({ type: 'land', car: c, impact: -c.vy });
        c.y = g;
        c.vy = 0;
        c.air = false;
      }
      c.pitch = clamp(Math.atan2(c.vy, Math.max(c.v, 6)) * 0.55, -0.22, 0.2);
    } else if (g > 0) {
      c.y = g;
      c.vy = c.v * slope;
      c.pitch = Math.atan(slope);
    } else if (c.y > 0.05 && pastLip) {
      c.air = true; // just went over the lip; vy carries over from the ramp
      this.events.push({ type: 'jump', car: c });
    } else if (c.y > 0.05 && sl > ramp.s) {
      c.air = true; // steered off the side of the ramp: drop down
      c.vy = Math.min(c.vy, 0);
    } else {
      // on flat road (or pushed back off the foot of the ramp)
      c.y = 0;
      c.pitch = 0;
      this._rampWall(c, sl);
    }
  }

  // Beside the ramp its sides are solid for the player: you can't drive into
  // the wedge sideways, only up its front. Rivals keep clear of it by their
  // lanes; one squeezing past a player parked beside the ramp is let through,
  // or it would sit there for good and the race would never be called.
  _rampWall(c, sl) {
    const ramp = this.course.ramp;
    if (!c.isPlayer || ramp.halfW === undefined || sl < ramp.s || sl > ramp.s + ramp.len) return;
    const rl = ramp.lat ?? 0;
    const wall = ramp.halfW + (ramp.edge ?? 0) + CAR_W / 2;
    const d = c.lat - rl;
    if (Math.abs(d) >= wall) return;
    const side = d >= 0 ? 1 : -1;
    c.lat = rl + side * wall;
    if (c.latV * side < 0) c.latV = 0;
    c.yaw = 0;
  }

  // Drive over a pad (pad centre crossed this step, wheels on it) to boost.
  _pads(c, prevS) {
    if (c.air) return;
    const a = this.lapS(prevS), b = this.lapS(c.s);
    for (const pad of this.course.pads) {
      const mid = pad.s + PAD_LEN / 2;
      const crossed = a <= b ? mid > a && mid <= b : mid > a || mid <= b;
      if (crossed && Math.abs(c.lat - pad.lat) < PAD_HALF_W + 0.7) {
        c.boostT = Math.max(c.boostT, BOOST_TIME); // never cuts a double boost short
        if (!c.inMud) {
          c.slipT = 0;
          c.slipYaw = 0;
          c.slipOff = 0;
        }
        this.events.push({ type: 'boost', car: c });
        return; // side-by-side pads count once
      }
    }
  }

  // Go through the golden ring (its centre crossed this step, the car's
  // middle inside the hoop) to save a boost for later.
  _ring(c, prevS) {
    const ring = this.course.ring;
    // on its wheels counts too: a slow car lands before the ring and rolls
    // through the hoop (at road height the hoop is only 1.2 m wide either side
    // of its middle, the lane behind the ramp)
    if (!ring) return;
    const a = this.lapS(prevS), b = this.lapS(c.s);
    const crossed = a <= b ? ring.s > a && ring.s <= b : ring.s > a || ring.s <= b;
    if (crossed && Math.hypot(c.lat - ring.lat, c.y + CAR_MID - ring.y) < ring.r) {
      c.banked++;
      this.events.push({ type: 'ring', car: c });
    }
  }

  // Spend a saved boost (space bar). Only while racing, and not while SLOW is
  // held (that would cancel it straight away). Pressed during a boost, it adds
  // on, so a quick double tap never throws one away.
  useBoost() {
    const p = this.player;
    if (!this.started || this.inLane(p) || p.finished || this.slowHeld || p.inMud || p.banked <= 0) return false;
    p.banked--;
    p.boostT = Math.max(0, p.boostT) + BOOST_TIME;
    p.slipT = 0;
    p.slipYaw = 0;
    p.slipOff = 0;
    this.events.push({ type: 'boost', car: p, banked: true });
    return true;
  }

  // The foam wall is just for fun; mud pits make cars slip and lose speed.
  _fun(c, prevS, dt) {
    if (c.slipT > 0) c.slipT = Math.max(0, c.slipT - dt);
    else c.slipYaw = 0;
    const a = this.lapS(prevS), b = this.lapS(c.s);
    for (const w of this.course.walls) {
      // the bricks burst as the nose gets there, not once the car is half way through them
      const at = this.lapS(w.s - c.length / 2);
      const crossed = a <= b ? at > a && at <= b : at > a || at <= b;
      if (crossed && c.s > 0) this.events.push({ type: 'wall', car: c, lat: c.lat, v: c.v });
    }
    const pit = !c.air ? this.course.mud.find((m) => inMud(m, b, c.lat)) : null;
    c.inMud = !!pit;
    if (c.mudPit && (c.air || b < c.mudPit.s || b > c.mudPit.s + c.mudPit.len)) c.mudPit = null;
    if (pit && c.mudPit !== pit) {
      c.mudPit = pit;
      c.slipT = MUD_SLIP_TIME;
      c.slipDir = Math.abs(c.latV) > 0.5 ? Math.sign(c.latV) : ((c.index + Math.round(pit.s)) % 2 ? 1 : -1);
      c.boostT = 0;
      this.events.push({ type: 'mud', car: c });
    } else if (c.inMud) {
      c.boostT = 0;
    }
  }

  // Falling branches on the snow track: each snaps off its roadside pine as the
  // player nears it, lands across half the road, and resets once far behind.
  _updateBranches(dt) {
    if (!this.branches.length) return;
    const p = this.player;
    for (const b of this.branches) {
      if (b.state === 'tree') {
        if (p.finished) continue;
        for (let lap = Math.max(1, b.lap + 1); lap <= this.laps; lap++) {
          const targetS = (lap - 1) * this.L + b.s;
          const ahead = targetS - p.s;
          if (ahead > 0 && ahead <= BRANCH_TRIGGER) {
            b.state = 'falling';
            b.fallT = 0;
            b.lap = lap;
            b.targetS = targetS;
            this.events.push({ type: 'branchFall', branch: b, car: p });
            break;
          }
        }
      } else if (b.state === 'falling') {
        b.fallT += dt;
        if (b.fallT >= BRANCH_FALL_TIME) {
          b.fallT = BRANCH_FALL_TIME;
          b.state = 'down';
          this.events.push({ type: 'branchLand', branch: b, car: p });
        }
      } else if (b.state === 'down' && !p.finished && p.s > b.targetS + BRANCH_RESET_BEHIND) {
        b.state = 'tree';
        b.fallT = 0;
      }
    }
  }

  // Driving over a fallen branch acts like a speed bump: slows the car a little.
  _branches(c, prevS) {
    if (!this.branches.length || c.air || c.s <= 0) return;
    const a = this.lapS(prevS), bPos = this.lapS(c.s);
    for (const br of this.branches) {
      if (br.state !== 'down') continue;
      const crossed = a <= bPos ? br.s > a && br.s <= bPos : br.s > a || br.s <= bPos;
      if (crossed && inBranch(br, c.lat)) {
        c.v = c.v > COAST_V ? Math.max(COAST_V, c.v * BRANCH_SLOW) : c.v * 0.88;
        if (c.boostT > 0) c.boostT = Math.max(0, c.boostT - 0.5);
        this.events.push({ type: 'branchBump', car: c, branch: br, lat: c.lat, v: c.v });
      }
    }
  }

  // The player can't drive through rivals: rear-end one and you're stuck
  // behind it until you steer round; touch one side-on and you slide off.
  _collide() {
    const p = this.player;
    if (p.finished || this.inLane(p)) return;
    for (const r of this.cars) {
      if (r === p || r.finished || this.inLane(r)) continue;
      const laps = this._lapsApart(r.s - p.s); // 0 unless one has lapped the other
      const dS = r.s - p.s - laps, dL = r.lat - p.lat;
      const spacing = contactDistance(p, r);
      if (Math.abs(dS) >= spacing || Math.abs(dL) >= CAR_W) continue;
      if (Math.abs(r.y - p.y) > 1.1) continue; // one of them is flying over
      const penS = spacing - Math.abs(dS), penL = CAR_W - Math.abs(dL);
      if (penL < penS) {
        const lat = r.lat - (dL > 0 ? 1 : -1) * CAR_W;
        if (Math.abs(lat) <= this.course.latMax) {
          p.lat = lat;
          p.latV = 0;
          continue;
        }
      }
      if (dS > 0) {
        p.s = r.s - laps - spacing;
        if (p.v > r.v) {
          if (p.v - r.v > 3) this.events.push({ type: 'bump', car: p, rival: r });
          p.v = r.v * 0.92;
          p.boostT = 0;
        }
      } else {
        r.s = p.s + laps - spacing;
        r.v = Math.min(r.v, p.v);
      }
    }
  }

  _finish(c) {
    c.finished = true;
    c.finishTime = this.time;
    c.place = ++this.finishedCount;
  }

  placeOf(car) {
    if (car.finished) return car.place;
    let n = this.finishedCount + 1;
    for (const o of this.cars) {
      if (o !== car && !o.finished && o.s > car.s) n++;
    }
    return n;
  }

  lapOf(car) {
    return clamp(Math.floor(Math.max(0, car.s) / this.L) + 1, 1, this.laps);
  }

  lapStatusOf(car) {
    return lapStatus(this.lapOf(car), this.laps);
  }
}
