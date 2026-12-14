// The pit stop as one continuous take: the car you see peels off into the pit
// lane, brakes to its marks, is serviced, launches and rejoins, while the
// rivals keep driving past. Looks only. The race rules (race.js) still freeze
// when the player crosses the pit box and resume from the very same state;
// this module only says where to *draw* everybody in between.
//
// Pure maths (no rendering), so it can be tested from Node.
import { clamp, smoothstep, damp } from './util.js';
import { rampHeight } from './course.js';

export const ENTRY = 110; // metres before the box where the car turns in
export const ENTRY_T_MIN = 2.6; // seconds from turn-in to standstill
export const ENTRY_T_MAX = 4.5;
export const SERVICE = 4.4; // seconds stopped on the marks
export const MERGE = 72; // metres past the box by which the car is back on the road
export const LANE_FROM = 92; // the paved pit lane starts this far before the box...
export const LANE_TO = MERGE + 8; // ...and ends this far after it
export const EXIT_T = 3.0; // seconds from launch to full racing speed (less for a slow car)
export const EXIT_ACCEL_MIN = 12; // m/s^2: a slow car still gets a proper launch
const LANE_BY = 0.86; // share of the way in by which the car is across in the pit lane
const POP = 0.25; // seconds a rival takes to shrink away / grow back round its hidden jump

// The keys the rules see during the run, instead of the player's own. On the
// way in the (unseen) rules car moves over to the right, so that it waits at
// the pit-lane side of the road and the way back out is a short merge.
export const AUTO_IN = Object.freeze({ up: true, down: false, left: false, right: true });
export const AUTO_OUT = Object.freeze({ up: true, down: false, left: false, right: false });

// Is it time to start the run? p: the player's race car, at: the box's distance
// along the whole race ((pitLap - 1) * L + pit.s).
export function entryDue(p, at) {
  const d = at - p.s;
  return d > 0 && d <= ENTRY && !p.air && !p.finished;
}

// Height of a car that is only being drawn (a rival racing on while the rules
// wait): up the ramp and a hop off the end of it. sl: distance round the lap.
export function drawnHeight(ramp, sl, lat, v) {
  if (!ramp) return 0;
  const g = rampHeight(ramp, sl, lat);
  if (g > 0) return g;
  const d = sl - (ramp.s + ramp.len);
  if (d <= 0 || d > 90 || !rampHeight(ramp, ramp.s + ramp.len, lat)) return 0;
  const t = d / Math.max(v, 12);
  return Math.max(0, ramp.h + (ramp.h / ramp.len) * Math.max(v, 12) * t - 13 * t * t);
}

// Height to draw a frozen rival at. rc: its rules car, stopped at lap distance
// sl0; sl: where it is drawn now. hold: 1 at the freeze and at the restart
// (see rivalHold), 0 in between. The drawn hop is only a likeness of the real
// jump, so what the two differ by on the frozen spot is eased in and out: the
// car is exactly at its real height when the rules stop and when they carry on.
export function rivalHeight(ramp, sl, sl0, rc, hold) {
  const g = drawnHeight(ramp, sl, rc.lat, rc.v);
  return Math.max(0, g + (rc.y - drawnHeight(ramp, sl0, rc.lat, rc.v)) * hold);
}

// Cubic that leaves p0 at slope m0 and arrives at p1 at slope m1, u in 0..1.
const hermite = (p0, m0, p1, m1, u) => {
  const u2 = u * u, u3 = u2 * u;
  return p0 * (2 * u3 - 3 * u2 + 1) + m0 * (u3 - 2 * u2 + u) + p1 * (-2 * u3 + 3 * u2) + m1 * (u3 - u2);
};
const hermiteD = (p0, m0, p1, m1, u) => {
  const u2 = u * u;
  return p0 * (6 * u2 - 6 * u) + m0 * (3 * u2 - 4 * u + 1) + p1 * (-6 * u2 + 6 * u) + m1 * (3 * u2 - 2 * u);
};

export class PitRun {
  // p: the player's race car as the run starts. at: the box's distance along
  // the whole race. boxLat: where the car stops, metres left of the centre
  // line. L: lap length. distance(s): how far the road at race distance s is
  // from the box as the crow flies (defaults to the distance along the lap).
  constructor({ s, lat, v }, { at, boxLat, L, distance = null }) {
    this.at = at;
    this.boxLat = boxLat;
    this.L = L;
    this.distance = distance || ((x) => Math.abs(((((x - at + L / 2) % L) + L) % L) - L / 2));
    // a run that starts late (it should not) still gets room to roll in
    this.s0 = Math.min(s, at - 30);
    this.lat0 = lat;
    const D = at - this.s0;
    // speed to roll in with: no more than a steady brake over D can shed
    this.v0 = Math.min(v, (3 * D) / ENTRY_T_MIN);
    // a steady brake from v to nothing over D takes 2D/v; a crawling car gets
    // a time limit instead (it picks up a little, then brakes)
    this.tIn = clamp((2 * D) / Math.max(this.v0, 1e-3), ENTRY_T_MIN, ENTRY_T_MAX);
    this.tLaunch = this.tIn + SERVICE;
    this.t = 0;
    this.frozen = null; // set when the rules freeze: { t, v, lat, span, rivals: [{ s, v, jump }] }
    this.tResume = Infinity; // when the rules carry on
    this.tEnd = Infinity; // when the seen car and the rules car are one again
    this.resumed = false;
    this.join = null; // the hand-over back to the rules car
    this.done = false;
  }

  // 'in' (driving to the box) | 'service' | 'out' (launch and rejoin) | 'done'
  get phase() {
    if (this.done) return 'done';
    if (this.t < this.tIn) return 'in';
    if (this.t < this.tLaunch || !this.frozen) return 'service';
    return 'out';
  }

  // The keys to feed the rules right now.
  get keys() {
    return this.resumed ? AUTO_OUT : AUTO_IN;
  }

  // The rules have just frozen (the 'pit' event). cars: race.cars, player: race.player.
  freeze(cars, player) {
    if (this.frozen) return;
    const vf = player.v;
    // launch hard enough to be at racing speed in EXIT_T; a slow car gets there sooner
    this.accel = Math.max(EXIT_ACCEL_MIN, vf / EXIT_T);
    this.tau = vf / this.accel; // launch to full speed
    this.tLaunch = Math.max(this.tLaunch, this.t + 0.5); // never launch before the rules have stopped
    this.tResume = this.tLaunch + this.tau / 2;
    this.tEnd = this.tLaunch + this.tau;
    this.d0 = (this.accel * (this.tau / 2) ** 2) / 2; // how far the seen car leads the rules car at the resume
    const span = this.tResume - this.t; // how long the rivals are on their own
    this.frozen = {
      t: this.t, v: vf, lat: player.lat, span,
      rivals: cars.map((c) => (c === player ? null : { s: c.s, v: c.v, jump: this._jumpTime(c.s, c.v, span) })),
    };
  }

  // A frozen rival drives away at its own speed, then (one jump, out of sight)
  // comes in from behind to be on its frozen spot at the resume. Pick the
  // moment for the jump that keeps both ends as far from the box as possible,
  // leaving room on each side of it to shrink away and to grow back.
  _jumpTime(s, v, span) {
    let best = 0, bestD = -1;
    const N = 60;
    const lo = Math.min(POP, span / 2), hi = span - lo;
    for (let k = 0; k <= N; k++) {
      const tau = lo + ((hi - lo) * k) / N;
      const d = Math.min(this.distance(s + v * tau), this.distance(s - v * (span - tau)));
      if (d > bestD + 1e-9) { bestD = d; best = tau; }
    }
    return best;
  }

  // Where to draw rival i while the rules are frozen (distance along the
  // race), or null when the rules car is the one to draw.
  rivalS(i) {
    const f = this.frozen, r = f && f.rivals[i];
    if (!r || this.resumed) return null;
    const tau = clamp(this.t - f.t, 0, f.span);
    return tau < r.jump ? r.s + r.v * tau : r.s - r.v * (f.span - tau);
  }

  // 0..1 size of rival i: it shrinks away just before its hidden jump and
  // grows back just after, so even a far-off car never blinks.
  rivalShow(i) {
    const f = this.frozen, r = f && f.rivals[i];
    if (!r || this.resumed) return 1;
    const tau = this.t - f.t;
    return clamp(Math.abs(tau - r.jump) / POP, 0, 1);
  }

  // 0..1: how much of rival i's frozen height / tilt to draw (a car frozen in
  // mid-air leaves that pose and comes back to it; in between it is on the road).
  rivalHold(i) {
    const f = this.frozen, r = f && f.rivals[i];
    if (!r || this.resumed) return 1;
    const tau = this.t - f.t;
    return Math.max(1 - tau / 0.35, 1 - (f.span - tau) / 0.35, 0);
  }

  // How far from the box (m) rival i's hidden jump happens, at its nearer end.
  jumpClearance(i) {
    const f = this.frozen, r = f.rivals[i];
    return Math.min(this.distance(r.s + r.v * r.jump), this.distance(r.s - r.v * (f.span - r.jump)));
  }

  // Move the clock on: once a frame, before the rules are stepped. Returns
  // 'resume' on the frame the rules should carry on (call race.endPit(), then
  // step them), 'done' on the frame the run is over, else null.
  advance(dt) {
    if (this.done) return null;
    this.t += dt;
    if (!this.resumed && this.frozen && this.t >= this.tResume) {
      this.resumed = true;
      return 'resume';
    }
    if (this.resumed && this.t >= this.tEnd) {
      this.done = true;
      return 'done';
    }
    return null;
  }

  // The car you see. player: the player's race car right now.
  // Fills out { s, lat, v, a, latV, stopped (0..1: how settled on its marks) }.
  pose(player, out = {}) {
    const t = this.t, at = this.at;
    if (t < this.tIn) {
      // --- drive in and brake to the marks
      const T = this.tIn, u = clamp(t / T, 0, 1), D = at - this.s0, m = this.v0 * T;
      out.s = hermite(this.s0, m, at, 0, u);
      out.v = Math.max(0, hermiteD(this.s0, m, at, 0, u) / T);
      out.a = (6 * D * (1 - 2 * u) + m * (6 * u - 4)) / (T * T);
      // across to the lane over the first part of the way (the same line on
      // the ground at any speed), then a straight run to the box
      const w = clamp((out.s - this.s0) / (D * LANE_BY), 0, 1);
      out.lat = this.lat0 + (this.boxLat - this.lat0) * smoothstep(0, 1, w);
      out.stopped = 0;
    } else if (this.phase === 'service') {
      // --- on the marks
      out.s = at; out.v = 0; out.a = 0; out.lat = this.boxLat;
      out.stopped = clamp((t - this.tIn) / 0.25, 0, 1);
    } else {
      const f = this.frozen, x = t - this.tLaunch;
      if (!this.resumed) {
        // --- launch: the rules are still frozen, so this is all our own
        out.s = at + (this.accel * x * x) / 2;
        out.v = this.accel * x;
      } else {
        // --- rejoin: ride the rules car, with a lead that eases to nothing.
        // Measured as the rules set off again, so the hand-over has no step.
        if (!this.join) {
          const T = Math.max(this.tEnd - t, 1e-3);
          this.join = { t, T, lead: at + (this.accel * x * x) / 2 - player.s, rate: (this.accel * x - player.v) * T };
        }
        const j = this.join, u = clamp((t - j.t) / j.T, 0, 1);
        out.s = player.s + hermite(j.lead, j.rate, 0, 0, u);
        out.v = Math.max(0, player.v + hermiteD(j.lead, j.rate, 0, 0, u) / j.T);
      }
      out.a = this.accel;
      // back across to where the rules car is: by MERGE metres past the box,
      // and in any case by the time the two cars are one
      const ahead = out.s - at;
      const byTime = this.join ? clamp((t - this.join.t) / this.join.T, 0, 1) : 0;
      const w = Math.max(clamp((ahead / MERGE - 0.1) / 0.9, 0, 1), byTime);
      const target = this.resumed ? player.lat : f.lat;
      out.lat = this.boxLat + (target - this.boxLat) * smoothstep(0, 1, w);
      out.stopped = 0;
    }
    // sideways speed, from how far it has really moved since the last look
    out.latV = this._pt !== undefined && t > this._pt ? (out.lat - this._pl) / (t - this._pt) : t > this._pt ? 0 : out.latV || 0;
    this._pt = t;
    this._pl = out.lat;
    return out;
  }
}

// Rivals give the car you see room on its way in to the pit lane and out of it.
// The rules only know about the car you do not see, so this is looks only: how
// far to draw each rival sideways (dodge) and along the road (lag) from where
// the rules have it.
const SIDE_BY_SIDE = 2.6; // metres between two cars' middles, side by side
const NOSE_TO_TAIL = 5.2; // and one behind the other
export class GiveWay {
  // n: how many cars. latMax: half the width of the road a car can use.
  constructor(n, latMax) {
    this.latMax = latMax;
    this.dodge = new Float32Array(n);
    this.lag = new Float32Array(n);
    this.side = new Int8Array(n); // 1: going round the left of the car you see, until it is past
    this.hold = new Int8Array(n); // -1: kept behind it, 1: kept ahead of it, until there is room beside it
    this.waited = new Float32Array(n); // last frame's wait (how far along the road it is being kept from its place)
  }
  reset() {
    this.dodge.fill(0);
    this.lag.fill(0);
    this.side.fill(0);
    this.hold.fill(0);
    this.waited.fill(0);
  }
  // One frame for rival i. s, lat: where it would be drawn left alone. seen:
  // the car you see ({ s, lat, latV }), or null when no pit stop is on (then
  // everything eases back to nothing).
  // car: the player's own car ({ s, lat }), for after the stop.
  step(i, s, lat, seen, dt, car = null) {
    let push = 0, wait = 0;
    if (!seen) {
      this.side[i] = 0;
      // The stop is over and everybody eases back. A rival drawn on the other
      // side of your car from where the rules have it must not come straight
      // back (it slid sideways through your car): it gets clear along the road
      // first (behind or ahead, whichever it is nearer), comes across there,
      // and then closes up.
      let round = false;
      if (car) {
        const rules = lat - car.lat, drawn = rules + this.dodge[i];
        round = Math.abs(this.dodge[i]) > 0.2 && Math.min(rules, drawn) < 1.6 && Math.max(rules, drawn) > -1.6;
      }
      if (!round) this.hold[i] = 0;
      else {
        const ds0 = s - car.s, first = !this.hold[i];
        if (first) this.hold[i] = ds0 + this.lag[i] < 0 ? -1 : 1;
        wait = this.hold[i] < 0 ? Math.min(0, -NOSE_TO_TAIL - ds0) : Math.max(0, NOSE_TO_TAIL - ds0);
        // A rival much quicker or slower than your car moves the mark it is
        // easing towards every frame. It goes with the mark and eases only the
        // rest; chasing it, it never got clear, was never let across, and was
        // dragged along a car's length from your tail.
        if (!first) this.lag[i] += wait - this.waited[i];
        if (Math.abs(ds0 + this.lag[i]) < NOSE_TO_TAIL - 0.4) push = this.dodge[i]; // not clear yet: stay out there
      }
    } else {
      // --- along the road. Your car sweeps across the lanes faster than a
      // rival can get out of its way, and a rival on its right has nowhere to
      // go (the pit lane is there): one with no room beside it is kept a car's
      // length behind (or ahead) until your car has cleared its lane.
      const ds0 = s - seen.s, beside = lat + this.dodge[i] - seen.lat;
      // a little early on the side your car is coming over to
      const band = 2.3 + Math.max(0, (seen.latV || 0) * Math.sign(beside)) * 0.3;
      const drawn = ds0 + this.lag[i];
      if (Math.abs(beside) < band && (this.hold[i] || Math.abs(drawn) < NOSE_TO_TAIL)) {
        if (!this.hold[i]) this.hold[i] = drawn < 0 ? -1 : 1;
        wait = this.hold[i] < 0 ? Math.min(0, -NOSE_TO_TAIL - ds0) : Math.max(0, NOSE_TO_TAIL - ds0);
      } else this.hold[i] = 0;
    }
    // quick to make room, gentle to close up again
    this.lag[i] = damp(this.lag[i], wait, Math.abs(wait) > Math.abs(this.lag[i]) ? 16 : 2.5, dt);
    if (seen) {
      // --- sideways. Always round the left of it: your car is heading right,
      // for the pit lane, or coming back from it. One coming up behind, or
      // already on its left, picks that side and keeps it until it is past
      // (choosing afresh each frame used to flip it through your car).
      const ds = s + this.lag[i] - seen.s, dl = lat - seen.lat;
      if (ds > 7 || ds < -19) this.side[i] = 0; // from well behind it (the camera is back there) to just ahead
      else {
        if (!this.side[i] && Math.abs(dl) <= SIDE_BY_SIDE && (ds < -6 || dl >= 0)) this.side[i] = 1;
        if (this.side[i] && dl < SIDE_BY_SIDE) {
          const near = ds > 0 ? 1 - smoothstep(4, 7, ds) : 1 - smoothstep(12, 19, -ds);
          push = clamp(lat + (SIDE_BY_SIDE - dl) * near, -this.latMax - 0.5, this.latMax + 0.5) - lat;
        }
      }
    }
    this.dodge[i] = damp(this.dodge[i], push, 9, dt);
    this.waited[i] = wait;
  }
}
