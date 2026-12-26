// The little track map in the corner: the circuit, the start line, the ramp,
// the wall, the mud, and a coloured dot for every racer. The player's dot is
// bigger, ringed in white and drawn on top.
import { Track } from './track.js';
import { RAINBOW } from './car.js';
import { LANE_FROM, LANE_TO } from './pitlane.js';
import { smoothstep } from './util.js';

export class Minimap {
  constructor(canvas, track, course, specs) {
    this.canvas = canvas;
    this.specs = specs;
    this.f = Track.frame();
    this.size = 0;
    this.base = document.createElement('canvas');
    this.setTrack(track, course);
    // Measure only when the box changes size (or appears), never per frame.
    this.cssW = this.cssH = 0;
    const measure = () => {
      this.cssW = canvas.clientWidth;
      this.cssH = canvas.clientHeight;
    };
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(measure).observe(canvas);
    else window.addEventListener('resize', measure);
    measure();
  }

  setTrack(track, course) {
    this.track = track;
    this.course = course;
    // Map the world onto the canvas. Screen-up is +z, and +x (the left of a
    // car heading up the screen) is screen-left, so the map turns the same
    // way the road does.
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const p of track.pts) {
      x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x);
      z0 = Math.min(z0, p.z); z1 = Math.max(z1, p.z);
    }
    this.box = { x0, x1, z0, z1 };
    this.gap = track.closestApproach(); // a hairpin's legs: draw the road thin enough to keep them apart
    this.W = this.H = 0; // lay out again on the next draw
  }

  // world (x, z) -> canvas pixels
  _xy(x, z) {
    return [this.ox - (x - this.cx) * this.k, this.oy - (z - this.cz) * this.k];
  }

  _layout() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = Math.round(Math.max(this.cssW, 1) * dpr), H = Math.round(Math.max(this.cssH, 1) * dpr);
    if (W === this.W && H === this.H) return;
    this.W = W;
    this.H = H;
    this.size = W; // line widths scale with the width
    this.canvas.width = this.base.width = W;
    this.canvas.height = this.base.height = H;
    const { x0, x1, z0, z1 } = this.box;
    const pad = W * 0.16;
    this.k = Math.min((W - pad * 2) / (x1 - x0), (H - pad * 2) / (z1 - z0));
    this.cx = (x0 + x1) / 2;
    this.cz = (z0 + z1) / 2;
    this.ox = W / 2;
    this.oy = H / 2;
    this._drawBase();
  }

  _drawBase() {
    const g = this.base.getContext('2d');
    const u = this.size / 110; // u: one "pixel" at the 110px design width
    const t = this.track;
    const r = Math.min(1, (this.gap * this.k * 0.72) / (9 * u)); // road outline at most 72% of the gap
    g.clearRect(0, 0, this.W, this.H);
    g.beginPath();
    for (let i = 0; i <= t.n; i += 4) {
      const p = t.pts[i % t.n];
      const [x, y] = this._xy(p.x, p.z);
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.closePath();
    g.lineJoin = g.lineCap = 'round';
    g.strokeStyle = '#1a1220';
    g.lineWidth = 9 * u * r;
    g.stroke();
    g.strokeStyle = '#5b5763';
    g.lineWidth = 5.5 * u * r;
    g.stroke();
    g.strokeStyle = 'rgba(255,255,255,0.35)';
    g.lineWidth = 0.9 * u * r;
    g.setLineDash([3 * u, 3 * u]);
    g.stroke();
    g.setLineDash([]);

    // start / finish: a short chequered bar across the road
    const f = this.f;
    const across = (s0, half, width, color) => {
      t.sample(s0, f);
      const [ax, ay] = this._xy(f.pos.x + f.side.x * half, f.pos.z + f.side.z * half);
      const [bx, by] = this._xy(f.pos.x - f.side.x * half, f.pos.z - f.side.z * half);
      g.beginPath();
      g.moveTo(ax, ay);
      g.lineTo(bx, by);
      g.strokeStyle = color;
      g.lineWidth = width;
      g.stroke();
    };
    across(0, 90, 3.2 * u, '#1a1220');
    across(0, 78, 1.8 * u, '#ffffff');

    // pit lane: a neat bypass on the right side of the road with a bright pit-box strip
    const pit = this.course.pit;
    if (pit) {
      const s0 = pit.s - LANE_FROM, s1 = pit.s + LANE_TO;
      const off = (6.2 * u * r) / this.k;
      const trace = (a, b, full = false) => {
        const steps = Math.max(8, Math.ceil((b - a) / 8));
        g.beginPath();
        for (let i = 0; i <= steps; i++) {
          const s = a + ((b - a) * i) / steps;
          const blend = full ? 1 : smoothstep(0, 34, s - s0) * smoothstep(0, 34, s1 - s);
          t.sample(s, f);
          const [x, y] = this._xy(f.pos.x - f.side.x * off * blend, f.pos.z - f.side.z * off * blend);
          if (i === 0) g.moveTo(x, y);
          else g.lineTo(x, y);
        }
        g.stroke();
      };
      g.lineCap = 'round';
      g.strokeStyle = '#1a1220';
      g.lineWidth = 4.2 * u * r;
      trace(s0, s1);
      g.strokeStyle = '#d7d1c6';
      g.lineWidth = 2.2 * u * r;
      trace(s0, s1);
      g.strokeStyle = '#ffd21f';
      g.lineWidth = 2.4 * u * r;
      trace(pit.s - 36, pit.s + 36, true);
    }

    // mud: brown blobs; the wall: a short brick-red bar across the road
    for (const m of this.course.mud || []) {
      t.sample(m.s + m.len / 2, f);
      const [x, y] = this._xy(f.pos.x + f.side.x * m.lat, f.pos.z + f.side.z * m.lat);
      g.beginPath();
      g.arc(x, y, 3.2 * u, 0, Math.PI * 2);
      g.fillStyle = '#7a4a22';
      g.fill();
      g.lineWidth = 1 * u;
      g.strokeStyle = '#1a1220';
      g.stroke();
    }
    for (const w of this.course.walls || []) {
      across(w.s, 72, 4.2 * u, '#1a1220');
      across(w.s, 60, 2.6 * u, '#ff5a4f');
    }
    for (const br of this.course.branches || []) {
      t.sample(br.s, f);
      const [ax, ay] = this._xy(f.pos.x + f.side.x * br.side * 66, f.pos.z + f.side.z * br.side * 66);
      const [bx, by] = this._xy(f.pos.x, f.pos.z);
      g.beginPath();
      g.moveTo(ax, ay);
      g.lineTo(bx, by);
      g.strokeStyle = '#1a1220';
      g.lineWidth = 4.2 * u;
      g.stroke();
      g.strokeStyle = '#2d804f';
      g.lineWidth = 2.4 * u;
      g.stroke();
    }

    // the ramp: an orange dot where it sits (it's only two lanes wide)
    const ramp = this.course.ramp;
    if (ramp) {
      t.sample(ramp.s + ramp.len / 2, f);
      const lat = ramp.lat ?? 0;
      const [x, y] = this._xy(f.pos.x + f.side.x * lat, f.pos.z + f.side.z * lat);
      g.beginPath();
      g.arc(x, y, 3.4 * u, 0, Math.PI * 2);
      g.fillStyle = '#ff8a1f';
      g.fill();
      g.lineWidth = 1.2 * u;
      g.strokeStyle = '#1a1220';
      g.stroke();
    }
  }

  // at: optional list of where along the race to draw each car (else its own s)
  draw(race, playerIndex, at = null) {
    this._layout();
    const g = this.canvas.getContext('2d');
    const u = this.size / 110;
    g.clearRect(0, 0, this.W, this.H);
    g.drawImage(this.base, 0, 0);
    if (!race) return;
    const f = this.f;
    const dot = (c, r, ring) => {
      this.track.sample(at ? at[c.index] : c.s, f);
      const [x, y] = this._xy(f.pos.x, f.pos.z);
      g.beginPath();
      g.arc(x, y, r, 0, Math.PI * 2);
      const spec = this.specs[c.index];
      g.fillStyle = spec.color;
      if (spec.livery === 'rainbow' && g.createConicGradient) {
        const rb = g.createConicGradient(0, x, y);
        RAINBOW.forEach((col, i) => rb.addColorStop(i / RAINBOW.length, col));
        rb.addColorStop(1, RAINBOW[0]);
        g.fillStyle = rb;
      }
      g.fill();
      g.lineWidth = ring;
      g.strokeStyle = c.index === playerIndex ? '#ffffff' : '#1a1220';
      g.stroke();
    };
    for (const c of race.cars) if (c.index !== playerIndex) dot(c, 3.8 * u, 1.4 * u);
    const p = race.cars[playerIndex];
    // a soft halo so your own car is easy to find
    this.track.sample(at ? at[playerIndex] : p.s, f);
    const [px, py] = this._xy(f.pos.x, f.pos.z);
    g.beginPath();
    g.arc(px, py, 8.5 * u, 0, Math.PI * 2);
    g.fillStyle = 'rgba(255,255,255,0.28)';
    g.fill();
    dot(p, 5.4 * u, 2 * u);
  }
}
