// The pit lane, for every car: in the 3-lap race each car is called in on
// lap 2, brakes for the lane, drives down it in single file at the speed
// limit, swings into its box, is serviced, launches and merges back onto the
// road. Pure rules (no rendering), so it can be tested from Node. Race
// (race.js) hands a car to the lane at the turn-in and takes it back once it
// is on the road again.
//
// Across the road (lat, metres left of the centre line; the lane is on the
// right, so negative): the road, then the fast lane (FAST_LAT), then the
// boxes (BOX_LAT), then the garages. Along it: eight boxes BOX_GAP apart,
// centred on the course's pit spot.
//
// Boxes are given out as the cars come in, the farthest one first. So a car
// never has to get past one stopping in front of it, and it never pulls out
// across one coming down the lane: everybody who came in earlier is further
// along. The lane keeps that order (two that come in side by side sort
// themselves out: the one called second drops back), and cars leave in it.
// Everyone brakes, waits and launches the same way, so every stop costs about
// the same time.
import { clamp, smoothstep, lerp } from './util.js';
import { ROAD_HALF, contactDistance, CAR_W } from './course.js';

export const V_PIT = 25; // m/s (56 MPH): the speed limit in the lane
export const SERVICE = 4.4; // seconds on the marks
export const GO_LEAD = 0.32; // the lollipop turns to GO this long before the car moves
export const BOX_GAP = 12; // metres between two boxes
export const FAST_LAT = -(ROAD_HALF + 2.1); // the middle of the fast lane
export const BOX_LAT = -(ROAD_HALF + 7.0); // where a car stops in its box
export const LANE_FROM = 100; // the paved lane starts this far before the pit spot...
export const LANE_TO = 80; // ...and ends this far after it
export const TURN_IN = 160; // a car is called in this far before the pit spot
export const LANE_IN = 73; // and is in the fast lane, at the limit, by this far before it
const CROSS = TURN_IN - LANE_IN; // across from its road lane to the fast lane, from the call on
const LAT_RATE = 14; // m/s: the quickest a car moves sideways in the lane
export const SWING = 18; // metres to swing into the box from the fast lane, and back out
const MERGE_FROM = 48; // back onto the road from this far past the pit spot (or the end of the swing out)...
const MERGE = 26; // ...over this far
const DEC_IN = 20; // m/s^2, braking for the lane
const DEC_BOX = 10; // braking onto the marks
const DEC_MAX = 40; // the hardest any car brakes in the lane (only ever to keep its distance)
const EXIT_ACCEL = 12; // pulling away from the box, up to the limit
export const GAP = 8; // metres, middle to middle, kept to the car in front in the lane
const CLOSE = 1.5; // how keenly a car closes up to (or drops back to) GAP
const DEC_FOLLOW = 18; // braking a car allows for behind the one in front (less than DEC_MAX)
const RELEASE_GAP = 0.15; // seconds between two cars leaving (the one behind is a box further back)
const AFTER = 6; // seconds after the lane while a car's lost ground still counts (it is picking up speed)
const MAX_YAW = 0.45;

export class PitStop {
  constructor(car, { slot, at, k, time, prev }) {
    this.car = car;
    this.slot = slot; // which box, 0 = the first one along the lane
    this.at = at; // the box, as race distance
    this.k = k; // 0 for the first car to come in
    this.t0 = time; // race time it was called in
    this.prev = prev; // the stop of the car that came in just before, or null
    this.lat0 = car.lat;
    this.vRef = Math.min(car.v, car.vTop); // the speed it would have kept up
    this.phase = 'in'; // 'in' | 'service' | 'out'
    this.tStop = null; // race time it stopped on its marks
    this.tGo = null; // race time it leaves (known GO_LEAD ahead)
    this.done = false;
    this.tDone = 0;
    this.t = 0; // seconds since it was called in (stops when the stop is over)
    this.eta = 0; // seconds until it stops, as things stand
    this.want = 0;
  }

  // The clock the crew and the camera are cued from (seconds since the call):
  // when the car stops, and when it leaves. Both are guesses until they happen.
  get tIn() {
    return this.tStop !== null ? this.tStop - this.t0 : this.t + this.eta;
  }
  get tLaunch() {
    return this.tGo !== null ? this.tGo - this.t0 : Math.max(this.tIn + SERVICE, this.t + GO_LEAD);
  }
}

export class PitLane {
  // pitS: the middle of the boxes, along the lap. L: lap length. pitLap: the
  // lap the stops are on. n: how many cars. pickup(v, vTop): how hard a car
  // picks up speed on the road (race.js), for the run back up to racing speed.
  constructor({ pitS, L, pitLap, n, pickup }) {
    this.pitS = pitS;
    this.L = L;
    this.n = n;
    this.pickup = pickup;
    this.P = (pitLap - 1) * L + pitS; // the pit spot, as race distance
    this.turnIn = this.P - TURN_IN;
    this.laneIn = this.P - LANE_IN;
    this.order = []; // every stop, in the order the cars came in
    this.crossed = []; // cars that reached the turn-in this step, not yet called in
  }

  // Box `slot` along the lap (0 = the first one down the lane).
  static boxOffset(slot, n) {
    return (slot - (n - 1) / 2) * BOX_GAP;
  }
  boxAt(slot) {
    return this.P + PitLane.boxOffset(slot, this.n);
  }
  mergeFrom(st) {
    return Math.max(this.P + MERGE_FROM, st.at + SWING);
  }

  // Did car c reach the turn-in this step (it was at prevS)? Then it is to be
  // called in, once every car has moved (call()).
  check(c, prevS) {
    if (c.pit || c.finished || prevS >= this.turnIn || c.s < this.turnIn) return;
    // how far through the step it got there (0: at the start, 1: at the end)
    this.crossed.push({ c, at: (this.turnIn - prevS) / (c.s - prevS) });
  }

  // Call in the cars that reached the turn-in this step, each to the farthest
  // box still free. Two that got there in the same step go in the order they
  // really got there, not the order they were moved in: else a car a length
  // behind could be sent past the other to the far box (and hold everyone up
  // as it is released first), at one frame rate and not at another.
  call(time, events) {
    if (!this.crossed.length) return;
    this.crossed.sort((a, b) => a.at - b.at || a.c.index - b.c.index);
    for (const { c } of this.crossed) {
      const k = this.order.length;
      const slot = Math.max(0, this.n - 1 - k); // the farthest free box
      const st = new PitStop(c, { slot, at: this.boxAt(slot), k, time, prev: this.order[k - 1] || null });
      st.eta = this._eta(st);
      this.order.push(st);
      c.pit = st;
      c.boostT = 0; // a boost does not carry into the pit lane
      c.slipT = 0; c.slipYaw = 0; c.slipOff = 0; c.mudPit = null;
      events.push({ type: 'pit', car: c, slot });
    }
    this.crossed.length = 0;
  }

  // Is the stop's car one the cars behind it in the lane have to keep behind?
  // Not while it is in its box, nor while it swings in or out of it.
  _inLine(st) {
    const s = st.car.s;
    if (st.done || st.phase === 'service') return false;
    if (st.phase === 'in') return s < st.at - SWING / 2;
    return s > st.at + SWING / 2;
  }

  // Move every car in the lane on by dt. Speeds are worked out from where
  // everybody is before anyone moves, so the order the cars are in makes no
  // difference.
  step(dt, time, events) {
    const live = this.order.filter((st) => !st.done);
    for (const st of live) st.want = this._want(st, live, time);
    for (const st of live) this._move(st, dt, time, events, live);
    for (const st of this.order) {
      const c = st.car;
      // ground lost to the stop: in the lane, and while picking up speed after it
      if (!st.done || (time - st.tDone < AFTER && c.v < st.vRef - 0.5)) c.lost += Math.max(0, st.vRef - c.v) * dt;
    }
  }

  _want(st, live, time) {
    const c = st.car, s = c.s;
    if (st.phase === 'service') return 0;
    let v;
    if (st.phase === 'in') {
      const lane = s < this.laneIn ? Math.sqrt(V_PIT * V_PIT + 2 * DEC_IN * (this.laneIn - s)) : V_PIT;
      const marks = Math.sqrt(2 * DEC_BOX * Math.max(0, st.at - s));
      v = Math.min(lane, marks, Math.max(c.v, V_PIT));
    } else v = s < this.mergeFrom(st) ? V_PIT : c.vTop;
    // Single file, in the order they were called in (the order of the boxes):
    // GAP behind the car called in before, and if that one is level or behind
    // (the two got to the turn-in side by side), drop back behind it.
    let lead = null;
    for (const o of live) if (o.k < st.k && this._inLine(o) && (!lead || o.k > lead.k)) lead = o;
    if (lead) {
      // no faster than it can stop from by GAP behind it, and closing up gently
      const room = lead.car.s - s - GAP;
      const safe = room > 0 ? Math.sqrt(lead.car.v ** 2 + 2 * DEC_FOLLOW * room) : Infinity;
      v = Math.min(v, safe, Math.max(0, lead.car.v + room * CLOSE));
    }
    return v;
  }

  _move(st, dt, time, events, live) {
    const c = st.car, prevV = c.v, prevLat = c.lat;
    st.t = time - st.t0;
    if (st.phase === 'service') {
      c.v = 0;
      // GO once the work is done and the car that came in before has gone
      if (st.tGo === null && time >= st.tStop + SERVICE - GO_LEAD) {
        const p = st.prev && !st.prev.done ? st.prev : null;
        if (!p || p.tGo !== null) st.tGo = Math.max(time + GO_LEAD, p ? p.tGo + RELEASE_GAP : 0);
      }
      if (st.tGo !== null && time >= st.tGo) {
        st.phase = 'out';
        events.push({ type: 'pitGo', car: c, slot: st.slot });
      }
    } else {
      const merging = st.phase === 'out' && c.s >= this.mergeFrom(st);
      const up = st.phase === 'out' && merging ? Math.max(this.pickup(c.v, c.vTop), EXIT_ACCEL * 0.5) : EXIT_ACCEL;
      c.v = st.want > c.v ? Math.min(st.want, c.v + up * dt) : Math.max(st.want, c.v - DEC_MAX * dt);
      c.s += c.v * dt;
      if (st.phase === 'in' && c.s >= st.at - 0.03) {
        c.s = st.at;
        c.v = 0;
        st.phase = 'service';
        st.tStop = time;
        events.push({ type: 'pitStop', car: c, slot: st.slot });
      }
    }
    // across the lane: a line on the ground, the same whatever the speed
    const s = c.s;
    if (st.phase === 'in') {
      const u = smoothstep(this.laneIn - CROSS, this.laneIn, s), w = smoothstep(st.at - SWING, st.at, s);
      const line = lerp(lerp(st.lat0, FAST_LAT, u), BOX_LAT, w);
      let lat = c.lat + clamp(line - c.lat, -LAT_RATE * dt, LAT_RATE * dt);
      // Never across into a car beside it, nor into one it is out of order with
      // (the one ahead was called in after the other, and is dropping back
      // through): wait for the two to sort themselves out first.
      for (const o of live) {
        const oc = o.car, ds = oc.s - s;
        if (o === st || o.phase !== 'in') continue;
        const beside = Math.abs(ds) < contactDistance(c, oc) + 0.3, crossed = ds > 0 ? o.k > st.k : o.k < st.k;
        if ((beside || crossed) && Math.abs(lat - oc.lat) < CAR_W + 0.2) lat = oc.lat + (Math.sign(c.lat - oc.lat) || 1) * (CAR_W + 0.2);
      }
      c.lat = lat;
    } else if (st.phase === 'service') c.lat = BOX_LAT;
    else {
      const mf = this.mergeFrom(st);
      const w = smoothstep(st.at, st.at + SWING, s), m = smoothstep(mf, mf + MERGE, s);
      c.lat = lerp(lerp(BOX_LAT, FAST_LAT, w), c.home, m);
      if (s >= mf + MERGE) {
        st.done = true;
        st.tDone = time;
        c.lat = c.home;
      }
    }
    c.a = (c.v - prevV) / dt;
    c.latV = (c.lat - prevLat) / dt;
    const yaw = clamp(Math.atan2(c.latV, Math.max(c.v, 5)), -MAX_YAW, MAX_YAW);
    c.yaw += (yaw - c.yaw) * Math.min(1, 14 * dt);
    if (st.done) c.yaw = clamp(c.yaw, -0.2, 0.2);
    c.throttle = c.a > 0.5 ? 1 : st.phase === 'service' ? 0.25 : 0.3;
    c.braking = c.a < -4;
    c.y = 0; c.vy = 0; c.ground = 0; c.pitch = 0; c.air = false; c.inMud = false; c.boostT = 0;
    c.slipT = 0; c.slipYaw = 0; c.slipOff = 0; c.mudPit = null;
    if (!st.done) st.eta = this._eta(st);
  }

  // Seconds until the car stops on its marks, if nothing holds it up.
  _eta(st) {
    if (st.phase !== 'in') return 0;
    const c = st.car, s = c.s, dB = (V_PIT * V_PIT) / (2 * DEC_BOX);
    let t = 0, from = s;
    if (s < this.laneIn) {
      t += (this.laneIn - s) / Math.max((c.v + V_PIT) / 2, 1);
      from = this.laneIn;
    }
    const d = st.at - from;
    if (d > dB) t += (d - dB) / V_PIT + V_PIT / DEC_BOX;
    else t += Math.sqrt((2 * Math.max(0, d)) / DEC_BOX);
    return t;
  }
}
