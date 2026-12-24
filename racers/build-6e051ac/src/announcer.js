// The announcer's voice. Every line in commentary.js is recorded ahead of
// time (tools/announcer/render.py, an excited American sports announcer) and
// listed in audio/announcer/manifest.json; those clips play through Web Audio.
// Anything without a recording, or a page whose clips won't load, falls back
// to the browser's own speech in an American man's voice where there is one.

// Where the clips live. The site build points this at its shared clip folder.
const CLIPS = new URL('../../announcer-90e49837b7/', import.meta.url);
const KEEP_DECODED = 40; // decoded clips kept in memory for replays
const STALE_MS = 1500; // a clip that takes longer than this to load is old news: skip it

// Best first. Matched against the start of a voice's name.
const PREFERRED = [
  'Evan (Premium)', 'Evan (Enhanced)', 'Nathan (Premium)', 'Nathan (Enhanced)', 'Tom (Premium)', 'Tom (Enhanced)',
  'Aaron', 'Alex', 'Evan', 'Nathan', 'Tom', 'Microsoft Guy', 'Microsoft Andrew', 'Microsoft Christopher', 'Microsoft Eric',
  'Reed (English (US))', 'Rocko (English (US))', 'Eddy (English (US))',
];
const FEMALE = /female|serena|kate|martha|stephanie|fiona|moira|tessa|karen|samantha|flo|sandy|shelley|grandma|libby|sonia|hazel|susan|mia|maisie|kathy|zoe|ava|allison|nicky|aria|jenny|michelle/i;
// macOS joke voices: never the announcer
const NOVELTY = /^(albert|bad news|bahh|bells|boing|bubbles|cellos|fred|good news|jester|junior|organ|ralph|superstar|trinoids|whisper|wobble|zarvox)\b/i;

// Only spoken text changes. The original spelling identifies the recording.
export function speakable(text) {
  return text.replace(/Zig-Zag/g, 'Zig Zag').replace(/\bJohan\b/g, 'Yo-hann');
}

export function pickVoice(voices) {
  for (const name of PREFERRED) {
    const v = voices.find((x) => x.name.startsWith(name) && /^en/i.test(x.lang));
    if (v) return v;
  }
  const us = voices.filter((v) => /^en[-_]US/i.test(v.lang) && !NOVELTY.test(v.name));
  return us.find((v) => !FEMALE.test(v.name)) || us[0] || voices.find((v) => /^en/i.test(v.lang) && !NOVELTY.test(v.name)) || null;
}

export class Announcer {
  // audio: the game's AudioSys (its context plays the clips)
  constructor(audio) {
    this.audio = audio;
    this.synth = typeof speechSynthesis !== 'undefined' ? speechSynthesis : null;
    this.voice = null;
    this.muted = false;
    this.talking = false;
    this.until = 0; // fallback end time, in case nobody says it finished
    this.seq = 0; // bumps on every new line, so a late clip never plays over a newer one
    this.source = null;
    this.gain = null;
    this.clips = null; // line text -> clip file name
    this.files = new Map(); // file -> Promise<ArrayBuffer>
    this.decoded = new Map(); // file -> AudioBuffer (most recent last)
    this.log = []; // recent lines, for testing from the console
    this.count = { clip: 0, speech: 0 }; // how lines were voiced
    this.ready = fetch(new URL('manifest.json', CLIPS))
      .then((r) => (r.ok ? r.json() : null))
      .then((m) => { this.clips = m; })
      .catch(() => {});
    if (!this.synth) return;
    const load = () => { this.voice = pickVoice(this.synth.getVoices()); };
    load();
    if (this.synth.addEventListener) this.synth.addEventListener('voiceschanged', load);
  }

  hasClip(text) {
    return !!(this.clips && this.clips[text]);
  }

  // Fetch (not decode) the clips a race may need, a few at a time, so the
  // first boost doesn't wait on the network.
  prefetch(texts) {
    this.ready.then(() => {
      const files = texts.map((t) => this.clips && this.clips[t]).filter((f) => f && !this.files.has(f));
      let i = 0;
      const next = () => {
        if (i >= files.length) return;
        this._file(files[i++]).catch(() => {}).then(next);
      };
      for (let k = 0; k < 6; k++) next();
    });
  }

  _file(f) {
    let p = this.files.get(f);
    if (!p) {
      p = fetch(new URL(f, CLIPS)).then((r) => {
        if (!r.ok) throw new Error(`${f}: ${r.status}`);
        return r.arrayBuffer();
      });
      p.catch(() => this.files.delete(f)); // try again next time
      this.files.set(f, p);
    }
    return p;
  }

  async _buffer(f) {
    const hit = this.decoded.get(f);
    if (hit) {
      this.decoded.delete(f);
      this.decoded.set(f, hit);
      return hit;
    }
    const bytes = await this._file(f);
    // decodeAudioData takes the bytes over, so hand it a copy
    const buf = await this.audio.ctx.decodeAudioData(bytes.slice(0));
    this.decoded.set(f, buf);
    if (this.decoded.size > KEEP_DECODED) this.decoded.delete(this.decoded.keys().next().value);
    return buf;
  }

  // iPads only let a page talk after a tap: speak a silent word from one.
  // A finger landing on a pedal doesn't count as a tap yet, so wait for one
  // that does (the browser says so through userActivation where it can).
  unlock() {
    if (!this.synth || this.unlocked) return;
    const ua = typeof navigator !== 'undefined' ? navigator.userActivation : null;
    if (ua && !ua.isActive) return;
    this.unlocked = true;
    const u = new SpeechSynthesisUtterance(' ');
    u.volume = 0;
    this.synth.speak(u);
  }

  get speaking() {
    if (!this.talking) return false;
    if (performance.now() > this.until) this.talking = false;
    return this.talking;
  }

  say(text) {
    this.log.push(text);
    if (this.log.length > 40) this.log.shift();
    this._hush();
    if (this.muted) return;
    const seq = ++this.seq;
    const file = this.clips && this.clips[text];
    const ctx = this.audio.ctx;
    // a suspended or interrupted context (iPad after a lock) would queue the
    // clip silently and play it late, so speak instead until it runs again
    if (file && ctx && ctx.state === 'running') {
      const at = performance.now();
      this.talking = true;
      this.until = at + STALE_MS; // until the clip is loaded and we know its length
      const fresh = () => seq === this.seq && performance.now() - at < STALE_MS;
      this._buffer(file).then((buf) => {
        if (fresh()) this._play(buf, seq);
        else if (seq === this.seq) this.talking = false; // too late to be worth saying
      }).catch(() => {
        if (fresh()) this._speak(text, seq);
        else if (seq === this.seq) this.talking = false;
      });
    } else this._speak(text, seq);
  }

  _play(buf, seq) {
    const ctx = this.audio.ctx;
    if (!this.gain) {
      // its own path to the speakers, so the engines' ducking doesn't touch it
      this.gain = ctx.createGain();
      this.gain.gain.value = 1;
      this.gain.connect(ctx.destination);
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(this.gain);
    src.onended = () => { if (seq === this.seq) this.talking = false; };
    src.start();
    this.count.clip++;
    this.source = src;
    this.talking = true;
    this.until = performance.now() + buf.duration * 1000 + 500;
  }

  _speak(text, seq) {
    if (!this.synth) { this.talking = false; return; }
    const u = new SpeechSynthesisUtterance(speakable(text));
    if (this.voice) u.voice = this.voice;
    u.lang = this.voice ? this.voice.lang : 'en-US';
    // quick and a touch high: an excited commentator, not a news reader
    u.rate = 1.15;
    u.pitch = 1.12;
    u.volume = 1;
    const done = () => { if (seq === this.seq) this.talking = false; };
    u.onend = done;
    u.onerror = done;
    this.talking = true;
    this.until = performance.now() + 1500 + text.split(/\s+/).length * 400;
    this.synth.speak(u);
    this.count.speech++;
  }

  // Cut off whatever is playing now.
  _hush() {
    if (this.source) {
      try { this.source.stop(); } catch {}
      this.source = null;
    }
    if (this.synth && (this.synth.speaking || this.synth.pending)) this.synth.cancel();
    this.talking = false;
  }

  stop() {
    this.seq++;
    this._hush();
  }

  setMuted(m) {
    this.muted = m;
    if (m) this.stop();
  }
}
