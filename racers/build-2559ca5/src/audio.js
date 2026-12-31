// Sound effects are synthesised with Web Audio; the one audio file is the
// race soundtrack.
import { clamp } from './util.js';

// Resolved from this module, so it works both locally and inside a deploy's build folder.
export const MUSIC_URL = new URL('../assets/runthatrace.mp3', import.meta.url);
// The track is mastered quietly (about -27 dB mean): this lifts it to roughly
// half the loudness of the engines, measured with an analyser in a race.
const MUSIC_VOL = 4;

// How loud the soundtrack plays in each game state, 0..1. It plays on the pick
// screen, fades for the countdown (that belongs to the engines), and starts
// again from the top on GO.
export function musicLevel(state) {
  return { select: 0.6, race: 1, pit: 0.6, finish: 0.5, cup: 0.6 }[state] ?? 0;
}

// Where the sound in a decoded file really ends, in seconds. The soundtrack's
// last note has died away about six seconds before the end of the file.
function soundEnd(buf) {
  let last = 0;
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c);
    let i = d.length - 1;
    while (i > last && Math.abs(d[i]) < 0.001) i--;
    last = Math.max(last, i);
  }
  return Math.min(buf.duration, (last + 1) / buf.sampleRate + 0.25);
}

function distortionCurve(amount) {
  const n = 1024, curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    curve[i] = Math.tanh(x * amount) / Math.tanh(amount);
  }
  return curve;
}

class Engine {
  constructor(sys, character = 1) {
    const ctx = (this.ctx = sys.ctx);
    this.character = character;
    const osc = (type) => { const o = ctx.createOscillator(); o.type = type; return o; };
    const gain = (v) => { const g = ctx.createGain(); g.gain.value = v; return g; };
    this.o1 = osc('sawtooth');
    this.o2 = osc('square');
    this.o3 = osc('sawtooth');
    const shaper = ctx.createWaveShaper();
    shaper.curve = distortionCurve(3.5);
    this.lp = ctx.createBiquadFilter();
    this.lp.type = 'lowpass';
    this.lp.Q.value = 1.4;
    // burble: the amplitude wobbles at a fraction of the firing rate
    this.am = gain(0.78);
    this.lfo = osc('sine');
    const lfoDepth = gain(0.22);
    this.lfo.connect(lfoDepth).connect(this.am.gain);
    this.out = gain(0);
    this.o1.connect(gain(0.5)).connect(shaper);
    this.o2.connect(gain(0.3)).connect(shaper);
    this.o3.connect(gain(0.22)).connect(shaper);
    shaper.connect(this.lp).connect(this.am).connect(this.out);
    // exhaust roar
    this.noise = sys.noiseSource();
    this.nbp = ctx.createBiquadFilter();
    this.nbp.type = 'bandpass';
    this.nbp.Q.value = 0.8;
    this.ng = gain(0);
    this.noise.connect(this.nbp).connect(this.ng).connect(this.out);
    if (ctx.createStereoPanner) {
      this.pan = ctx.createStereoPanner();
      this.out.connect(this.pan).connect(sys.master);
    } else this.out.connect(sys.master);
    for (const n of [this.o1, this.o2, this.o3, this.lfo, this.noise]) n.start();
  }
  // rpm 0..1, throttle 0..1, vol 0..1, pan -1..1
  set(rpm, throttle, vol, pan = 0, pitch = 1) {
    const t = this.ctx.currentTime;
    const f = (46 + rpm * 150) * pitch * this.character;
    this.o1.frequency.setTargetAtTime(f, t, 0.035);
    this.o2.frequency.setTargetAtTime(f * 0.5, t, 0.035);
    this.o3.frequency.setTargetAtTime(f * 1.503, t, 0.035);
    this.lfo.frequency.setTargetAtTime(Math.max(4, f * 0.25), t, 0.05);
    this.lp.frequency.setTargetAtTime(320 + rpm * 2400 * (0.45 + 0.55 * throttle), t, 0.05);
    this.nbp.frequency.setTargetAtTime(260 + rpm * 1100, t, 0.05);
    this.ng.gain.setTargetAtTime(0.04 + 0.3 * throttle * rpm, t, 0.05);
    this.out.gain.setTargetAtTime(vol, t, 0.06);
    if (this.pan) this.pan.pan.setTargetAtTime(clamp(pan, -1, 1), t, 0.08);
  }
}

export class AudioSys {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.ducked = false; // engines, crowd and music dip while the announcer talks
    this.engines = [];
    this.musicBuf = null;
    this.musicSrc = null; // { src, gain } of the copy playing now
    this.musicOn = false;
    this.hidden = false; // the page is in the background: everything stays silent
    // Fetch the file early (no gesture needed); it is decoded once there is a context.
    this.musicBytes = typeof fetch === 'function'
      ? fetch(MUSIC_URL).then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null)
      : Promise.resolve(null);
  }
  get ready() {
    return !!this.ctx;
  }
  // Can a one-off effect be heard right now? While the context is suspended or
  // interrupted (a call, an alarm, Siri) its clock stands still, so an effect
  // started then would sit waiting and go off, with all the others, the moment
  // the sound came back. A context that has never run is the one exception: on
  // an iPad it starts a moment after the first tap, whose own blip must sound.
  get live() {
    const c = this.ctx;
    return !!c && (c.state === 'running' || c.currentTime === 0);
  }
  // Safari can route Web Audio through the iPad's Silent Mode even with a
  // running context. Request media playback only while the game has sound on.
  _syncSession() {
    try {
      const session = globalThis.window?.navigator?.audioSession;
      const type = this.muted || this.hidden ? 'auto' : 'playback';
      if (session && session.type !== type) session.type = type;
    } catch { /* Session control is optional. Keep Web Audio working without it. */ }
  }
  // Must be called from a tap or key press: browsers block sound until then.
  ensure(engineCount = 6) {
    if (this.hidden) return;
    if (this.ctx) {
      if (this.ctx.state !== 'running' && this.ctx.state !== 'closed') {
        this._syncSession();
        this.ctx.resume()?.catch?.(() => {}); // a later tap can retry after an interruption
      }
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this._syncSession();
    const ctx = (this.ctx = new AC());
    this.master = ctx.createGain();
    this.master.gain.value = this._level();
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.ratio.value = 5;
    comp.attack.value = 0.005;
    comp.release.value = 0.2;
    this.master.connect(comp).connect(ctx.destination);
    const len = ctx.sampleRate * 2;
    this.noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    for (let i = 0; i < engineCount; i++) this.engines.push(new Engine(this, 0.86 + i * 0.065));
    // crowd bed: a murmur that swells near the grandstands
    const n = this.noiseSource();
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 950;
    bp.Q.value = 0.5;
    this.crowdGain = ctx.createGain();
    this.crowdGain.gain.value = 0;
    n.connect(bp).connect(this.crowdGain).connect(this.master);
    n.start();
    // soundtrack bus: its level follows the game state (setMusicLevel)
    this.musicBus = ctx.createGain();
    this.musicBus.gain.value = 0;
    this.musicBus.connect(this.master);
    this.musicBytes
      .then((bytes) => bytes && ctx.decodeAudioData(bytes))
      .then((buf) => {
        if (!buf) return;
        this.musicBuf = buf;
        this.musicEnd = soundEnd(buf); // loop back when the music ends, not after the silence behind it
        // GO came before the file was ready: join the song where it would be by now
        if (this.musicOn && !this.musicSrc) this.playMusicFrom((ctx.currentTime - this.musicT0) % this.musicEnd);
      })
      .catch(() => {});
    if (ctx.state !== 'running') ctx.resume()?.catch?.(() => {});
  }
  // Switching to another tab or app: browsers keep a Web Audio context playing in
  // the background (the soundtrack loops forever), so pause it and pick up on return.
  setHidden(hidden) {
    this.hidden = hidden;
    if (!this.ctx || this.ctx.state === 'closed') return;
    this._syncSession();
    (hidden ? this.ctx.suspend() : this.ctx.resume())?.catch?.(() => {});
  }
  noiseSource() {
    const s = this.ctx.createBufferSource();
    s.buffer = this.noiseBuf;
    s.loop = true;
    s.loopStart = Math.random();
    return s;
  }
  _level() {
    return this.muted ? 0 : this.ducked ? 0.5 : 0.85;
  }
  setMuted(m) {
    this.muted = m;
    if (!this.ctx) return;
    this._syncSession();
    this.master.gain.setTargetAtTime(this._level(), this.ctx.currentTime, 0.03);
  }
  setDucked(d) {
    if (d === this.ducked) return;
    this.ducked = d;
    // muted: the level is 0 either way, and a slow move here would undo mute's quick one
    if (this.ctx && !this.muted) this.master.gain.setTargetAtTime(this._level(), this.ctx.currentTime, d ? 0.08 : 0.4);
  }
  // Play the soundtrack from the top (looping); call on GO.
  startMusic() {
    if (!this.ctx) return;
    this.stopMusic(0.05);
    this.musicOn = true;
    this.musicT0 = this.ctx.currentTime;
    if (this.musicBuf) this.playMusicFrom(0);
  }
  playMusicFrom(offset) {
    const ctx = this.ctx, t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.musicBuf;
    src.loop = true;
    src.loopEnd = this.musicEnd;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(MUSIC_VOL, t + (offset > 0 ? 0.8 : 0.05));
    src.connect(gain).connect(this.musicBus);
    src.start(t, offset);
    this.musicSrc = { src, gain };
  }
  // Fade the soundtrack out; call when a new race lines up or the pick screen shows.
  stopMusic(fade = 0.8) {
    this.musicOn = false;
    if (!this.musicSrc) return;
    const { src, gain } = this.musicSrc;
    this.musicSrc = null;
    const t = this.ctx.currentTime;
    gain.gain.cancelScheduledValues(t);
    gain.gain.setValueAtTime(gain.gain.value, t);
    gain.gain.linearRampToValueAtTime(0, t + fade);
    src.stop(t + fade + 0.05);
  }
  setMusicLevel(level) {
    if (this.ctx) this.musicBus.gain.setTargetAtTime(level, this.ctx.currentTime, 0.4);
  }
  setCrowd(level) {
    if (this.ctx) this.crowdGain.gain.setTargetAtTime(level, this.ctx.currentTime, 0.25);
  }
  tone(freq, dur = 0.25, vol = 0.4, type = 'square', when = 0) {
    if (!this.live) return;
    const ctx = this.ctx, t = ctx.currentTime + when;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.012);
    g.gain.setValueAtTime(vol, t + dur * 0.7);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + dur + 0.05);
  }
  noiseBurst({ dur = 0.5, vol = 0.3, f0 = 500, f1 = 2500, f2 = 600, q = 1.2, attack = 0.08 }) {
    if (!this.live) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const s = this.noiseSource();
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = q;
    bp.frequency.setValueAtTime(f0, t);
    bp.frequency.exponentialRampToValueAtTime(f1, t + dur * 0.45);
    bp.frequency.exponentialRampToValueAtTime(f2, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + attack);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    s.connect(bp).connect(g).connect(this.master);
    s.start(t);
    s.stop(t + dur + 0.1);
  }
  whoosh() {
    this.noiseBurst({ dur: 0.55, vol: 0.32, f0: 350, f1: 2600, f2: 500, q: 1.6 });
  }
  cheer(dur = 3, vol = 0.4) {
    this.noiseBurst({ dur, vol, f0: 700, f1: 1500, f2: 900, q: 0.45, attack: 0.35 });
    this.noiseBurst({ dur: dur * 0.8, vol: vol * 0.6, f0: 1800, f1: 2800, f2: 2000, q: 0.8, attack: 0.5 });
  }
  countBeep(go) {
    if (go) {
      this.tone(880, 0.7, 0.4, 'square');
      this.tone(1320, 0.7, 0.2, 'triangle');
    } else this.tone(440, 0.28, 0.38, 'square');
  }
  fanfare() {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((f, i) => {
      this.tone(f, 0.22, 0.3, 'square', i * 0.14);
      this.tone(f * 2, 0.22, 0.12, 'triangle', i * 0.14);
    });
    for (const f of [523.25, 659.25, 783.99, 1046.5]) this.tone(f, 1.1, 0.16, 'triangle', 0.62);
    this.tone(1046.5, 1.1, 0.2, 'square', 0.62);
  }
  blip() {
    this.tone(660, 0.09, 0.22, 'triangle');
    this.tone(990, 0.12, 0.18, 'triangle', 0.07);
  }
  // bursting through the foam wall: a soft crunch and a bonk
  crash() {
    this.noiseBurst({ dur: 0.45, vol: 0.4, f0: 300, f1: 900, f2: 140, q: 0.7, attack: 0.004 });
    this.tone(130, 0.25, 0.3, 'triangle');
    this.tone(98, 0.3, 0.22, 'triangle', 0.08);
  }
  // into the mud: a low squelch and a wet tyre-skid swoosh
  splat() {
    this.noiseBurst({ dur: 0.4, vol: 0.38, f0: 140, f1: 420, f2: 90, q: 1.4, attack: 0.01 });
    this.noiseBurst({ dur: 0.7, vol: 0.22, f0: 650, f1: 1150, f2: 420, q: 2.2, attack: 0.04 });
    this.tone(70, 0.2, 0.2, 'sine');
  }
  // the wheel gun: brrrt-brrrt, then a ding when the wheel is on
  // k: how loud, for a crew further off
  wrench(when = 0, k = 1) {
    for (let i = 0; i < 2; i++) this.tone(38 + i * 6, 0.16, 0.22 * k, 'sawtooth', when + i * 0.2);
  }
  ding(when = 0, k = 1) {
    this.tone(1568, 0.25, 0.16 * k, 'sine', when);
    this.tone(2093, 0.3, 0.1 * k, 'sine', when + 0.05);
  }
  // tree branch snapping off in the snow: crisp woody crack
  branchSnap() {
    this.noiseBurst({ dur: 0.22, vol: 0.3, f0: 900, f1: 2400, f2: 420, q: 1.8, attack: 0.003 });
    this.tone(210, 0.11, 0.2, 'sawtooth');
  }
  // snow-covered branch hitting the asphalt: soft heavy thud
  branchThud() {
    this.noiseBurst({ dur: 0.36, vol: 0.32, f0: 160, f1: 420, f2: 80, q: 0.8, attack: 0.005 });
    this.tone(86, 0.22, 0.28, 'triangle');
  }
  // rolling over the fallen branch: double ba-bump like a speed bump
  speedBump() {
    this.noiseBurst({ dur: 0.26, vol: 0.28, f0: 260, f1: 720, f2: 140, q: 0.9, attack: 0.004 });
    this.tone(125, 0.13, 0.28, 'triangle', 0);
    this.tone(102, 0.15, 0.24, 'triangle', 0.095);
  }
}
