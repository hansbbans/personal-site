// Keeps the game smooth on a slower machine by trading sharpness (the pixel
// ratio the picture is drawn at) for speed, a step at a time. Pure: no page,
// no three.js. main.js feeds it each frame's time and resizes when it answers.
import { lerp } from './util.js';

export class Governor {
  // top: the pixel ratio to start from, and never to go above
  constructor(top, { floor = 1, step = 0.25, slow = 45, patience = 2.5 } = {}) {
    this.top = top;
    this.dpr = top;
    this.floor = Math.min(floor, top);
    this.stepBy = step;
    this.slow = slow; // under this many frames a second is too slow
    this.patience = patience; // for this many seconds, before anything is done about it
    this.fps = 60; // running average
    this.slowFor = 0;
    this.before = 0; // frames a second when the first step down was taken
    this.judged = false; // the one look at whether stepping down helped has been had
  }

  // dt: seconds since the last frame. Returns the new pixel ratio when it
  // changes, otherwise 0.
  step(dt) {
    this.fps = lerp(this.fps, 1 / Math.max(dt, 1e-3), 0.05);
    this.slowFor = this.fps < this.slow ? this.slowFor + dt : 0;
    if (this.slowFor <= this.patience) return 0;
    this.slowFor = 0;
    if (this.dpr > this.floor) {
      if (this.dpr === this.top && !this.judged) this.before = this.fps;
      this.dpr = Math.max(this.floor, this.dpr - this.stepBy);
      return this.dpr;
    }
    // As low as it goes and still slow. If all that sharpness bought next to
    // nothing, it is not the drawing that is slow: the screen is handing out
    // fewer frames (an iPad in Low Power Mode gives 30 a second however quick
    // the game is). Give the sharpness back, once, and from then on call only
    // a rate well under this one slow.
    if (!this.judged && this.dpr < this.top) {
      this.judged = true;
      if (this.fps < this.before * 1.15) {
        this.slow = this.fps * 0.75;
        this.dpr = this.top;
        return this.dpr;
      }
    }
    return 0;
  }
}
