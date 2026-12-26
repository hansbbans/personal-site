// The race announcer's script: turns race events and positions into short,
// excitable lines. Pure logic (no speech, no DOM) so it can be tested in Node.
// It only reads the race; it never changes it.
//
// Most lines are about the player's car. Now and then, when nothing is
// happening to the player, it looks round the rest of the field.

import { FEATURED } from './field.js';
import { shuffle } from './util.js';

// How much a line matters. Higher ones can cut off a lower one mid-sentence.
export const PRI = { ELSEWHERE: 0, MINOR: 1, KEY: 2, BIG: 3 };

// How long a line may wait in the queue before it is stale (seconds).
const TTL = [3.5, 2.5, 3, 8];
// Lines that wait longer than that: the last lap is still the last lap a few
// seconds in, and a race with no "final lap!" is missing something.
const PATIENT = { finalLap: 9, lap: 6 };
// Quiet needed after a line before the next one, by priority (seconds).
const GAP = [3.2, 0.9, 0.3, 0];
// Same kind of line again no sooner than this (seconds).
const COOLDOWN = {
  boost: 3.5, superBoost: 1, ring: 4, jump: 5, mud: 14, wall: 8, bump: 5, branch: 6,
  gain: 2.5, lose: 4, lead: 6, lap: 0, start: 0, intro: 0, pit: 0,
  elseLead: 9, elsePass: 7, elseEvent: 9, status: 9, elseFinish: 0,
};
const FILLER_AFTER = 4.5; // seconds of silence before a look round the field
const SETTLE = 0.6; // a change of place must hold this long before it is called

const ORD = ['', 'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth'];

// {p} the player, {r} and {o} rivals, {n} a place, {track} the track. Every
// line here is recorded ahead of time (see tools/announcer/), once for each
// name, place and track it can hold.
const LINES = {
  welcome: [
    'Welcome to {track}! Eight cars on the grid!',
    'Welcome to {track}! Six cars on the grid!',
    'Good afternoon, and welcome to {track}!',
    'What a day for racing here at {track}!',
  ],
  intro: [
    'All eyes on {p} today!',
    '{p} is on the grid and raring to go!',
    'And there is {p}, ready to race!',
  ],
  go: [
    'Lights out, and away we go!',
    "And it's lights out, and away they go!",
    'Green light! Here we go!',
  ],
  boost: [
    'Boost! {p} is off like a rocket!',
    'Whoosh! Big boost for {p}!',
    '{p} hits the boost pad! Look at that speed!',
    'Boost! Zoom!',
    'Ooh, a lovely boost there!',
  ],
  superBoost: [
    'Super boost! {p} is absolutely flying!',
    'Super boost! Look at {p} go!',
    'Super boost! Hold on to your hats!',
    'Here comes the super boost! Unbelievable speed!',
  ],
  ring: [
    'Through the gold ring! {p} has a super boost in the bag!',
    'Straight through the golden ring! A super boost saved for later!',
    'Golden ring! Lovely! That is a super boost banked!',
  ],
  jump: [
    'Up the ramp, and {p} is airborne!',
    'Wheee! {p} takes to the sky!',
    'Off the jump! Look at the air on that!',
    'What a leap!',
  ],
  mud: [
    'Oh, a muddy one for {p}! Splat!',
    "Into the mud! {p} won't mind a bit!",
    'Splash! Right through the mud!',
  ],
  wall: [
    'Smash! {p} bursts through the wall!',
    'Crash! Straight through the foam wall! Bricks everywhere!',
    'Boom! Foam bricks flying all over the place!',
  ],
  bump: [
    'Bump! {p} needs to find a way past!',
    'Ooh, a little tap there! Steer round!',
  ],
  branch: [
    'Bump! Over the branch goes {p}!',
    'Whoa! A bumpy ride over that branch!',
  ],
  gainLead: [
    '{p} takes the lead! {p} is in first place!',
    "Into the lead! It's {p} out in front!",
    '{p} leads the race! Brilliant!',
  ],
  gain: [
    '{p} goes past {r}!',
    'Lovely move! {p} gets by {r}!',
    '{p} is up to {n}!',
    'Lovely move! What a pass!',
  ],
  lose: [
    '{r} sneaks past! Keep pushing!',
    "{r} slips by! It's not over yet!",
  ],
  lap: [
    'Lap two! Round they go again!',
    "That's lap two under way!",
  ],
  finalLap: [
    'Here we go, the final lap! Can {p} do it?',
    'Final lap! This is it! Everything to play for!',
    'Last lap! Hold on to your seats!',
  ],
  pitIn: [
    'Into the pits goes {p}! New wheels, quick as you like!',
    'Pit stop for {p}! The crew are ready and waiting!',
    'Into the pit lane! Tyre change time!',
  ],
  pitCrew: [
    'Off come the old wheels, on go the new ones! Brilliant work from the crew!',
    'Look at that crew go! What teamwork!',
    'Wheel off, wheel on! Lovely stuff!',
  ],
  pitOut: [
    'And {p} is back out! Go, go, go!',
    'Fresh wheels on, and {p} is off again!',
  ],
  win: [
    '{p} wins! {p} wins the race! What a drive!',
    "Chequered flag, and it's {p}! Winner! Simply sensational!",
    '{p} takes the win! Oh, what a champion!',
  ],
  podium: [
    '{n} place for {p}! On the podium! Fantastic!',
    'A trophy finish for {p}! Well driven!',
  ],
  finish: [
    "And it's {n} place for {p}! Great effort!",
    '{p} crosses the line! What a race! Well done!',
  ],
  // around the rest of the field
  elseLead: [
    'Up at the front, {r} is leading the way!',
    'Meanwhile, {r} has taken the lead!',
    'And there is a change at the front! {r} leads!',
  ],
  elsePass: [
    'Elsewhere, {r} gets by {o}! Lovely move!',
    'Side by side, and through! What a move!',
    "Further back, {r} makes a move! It's busy out there!",
  ],
  elseMud: [
    'Elsewhere, {r} goes splashing through the mud!',
    'And {r} is covered in mud! What a mess!',
  ],
  elseWall: [
    'Meanwhile, {r} bursts through the foam wall!',
    'Crash! That was {r} through the bricks!',
  ],
  elseJump: [
    'And {r} is flying off the jump!',
    'Look at {r} in the air!',
  ],
  elseFinish: [
    '{r} takes the chequered flag!',
    'And {r} crosses the line first!',
  ],
  statusLead: [
    '{p} is out in front! Can anybody catch {p}?',
    '{p} still leading, and looking very quick indeed!',
  ],
  statusChase: [
    '{p} is hunting down {r}!',
    'Come on {p}! Keep it going!',
    'Closing in! Can they find a way past?',
  ],
  // the Johan Cup: the picked tracks in a row, points for each finish.
  // {races}: how many, "One race" to "Five races"
  cupWelcome: [
    'Welcome to the Johan Cup! {races}, and the champion takes home the trophy!',
  ],
  cupLast: [
    'The last race of the Johan Cup! Who will win the trophy?',
  ],
  // {w} the cup winner, which can be any car
  cupWin: [
    'And the winner of the Johan Cup is... {w}!',
    '{w} wins the Johan Cup! What a champion!',
  ],
};

// {races} in the cup welcome, by the number of races (1 to 5).
export const RACE_COUNTS = ['One race', 'Two races', 'Three races', 'Four races', 'Five races'];

// The places {n} can be in each set that uses it.
const PLACES = { gain: [2, 3, 4, 5, 6, 7], podium: [2, 3], finish: [4, 5, 6, 7, 8] };

// Keep the original two-name recordings. Use the shorter calls for featured
// racers so the announcer can finish before the next move on the track.
function recorded(tpl, vars) {
  if (!tpl.includes('{r}') || !(tpl.includes('{p}') || tpl.includes('{o}'))) return true;
  const other = tpl.includes('{o}') ? vars.o : vars.p;
  return !FEATURED.has(vars.r) && !FEATURED.has(other);
}

// Every line the announcer can say, with what fills it in. names: the car
// names; tracks: the track names. { set, text, vars: { p, r, o, n, track } }
export function allLines(names, tracks) {
  const out = [];
  for (const [set, templates] of Object.entries(LINES)) {
    for (const tpl of templates) {
      const uses = (k) => tpl.includes(`{${k}}`);
      let combos = [{}];
      const expand = (k, values) => {
        combos = combos.flatMap((c) => values(c).map((v) => ({ ...c, [k]: v })));
      };
      if (uses('track')) expand('track', () => tracks);
      if (uses('p')) expand('p', () => names);
      if (uses('r')) expand('r', (c) => names.filter((x) => x !== c.p));
      if (uses('o')) expand('o', (c) => names.filter((x) => x !== c.p && x !== c.r));
      if (uses('n')) expand('n', () => PLACES[set].map((k) => ORD[k]));
      if (uses('w')) expand('w', () => names);
      if (uses('races')) expand('races', () => RACE_COUNTS);
      for (const vars of combos) if (recorded(tpl, vars)) out.push({ set, text: fillIn(tpl, vars), vars });
    }
  }
  return out;
}

// The lines from allLines() that one race can use: with this racer as the
// player, on this track. Only the starters can be rivals or win the cup.
export function linesFor(all, player, track, starters) {
  const inRace = name => !name || !starters || starters.includes(name);
  return all.filter(({ vars: v }) => (!v.p || v.p === player) && v.r !== player && v.o !== player &&
    inRace(v.r) && inRace(v.o) && inRace(v.w) && (!v.track || v.track === track));
}

// The lines that crown this car the Johan Cup winner.
export function cupWinLines(all, winner) {
  return all.filter((l) => l.set === 'cupWin' && l.vars.w === winner);
}

// Keep old recordings in the manifest, but never deal these lines.
const UNSAID = new Set([
  'Welcome to {track}! Six cars on the grid!',
  "Into the mud! {p} won't mind a bit!",
]);
// Not true of a race that was called before the player's car got to the line
// (every rival home and a small child dawdling): left out of that result.
const NEEDS_THE_LINE = new Set(['{p} crosses the line! What a race! Well done!']);

function fillIn(text, vars) {
  // Introduce the driver on the grid. Keep the car's short name for live calls.
  if (vars.p === 'Cruiser' && LINES.intro.includes(text)) vars = { ...vars, p: 'Dog Man in Cruiser' };
  const t = text.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? '');
  return t.charAt(0).toUpperCase() + t.slice(1); // "second place for..." starts a sentence
}

export class Commentator {
  // names: car names by index. rnd: random 0..1 (seeded in tests).
  // cup: { race, races } when this race is part of the Johan Cup.
  constructor({ names, playerIndex, laps, trackName = 'Vroom Valley', rnd = Math.random, cup = null }) {
    this.names = names;
    this.pi = playerIndex;
    this.laps = laps;
    this.trackName = trackName;
    this.rnd = rnd;
    this.queue = [];
    this.time = 0;
    this.quiet = 99; // seconds since the announcer last stopped talking
    this.lastKey = {};
    this.piles = {};
    this.place = 0; // last place called out for the player
    this.placeCand = 0;
    this.placeFor = 0;
    this.order = null; // rival order, last time we looked
    this.leader = -1;
    this.lapCalled = 1;
    this.pitting = false;
    this.started = false;
    this.done = false;
    this.speakingPri = -1;
    this.winnerCalled = false;
    this.lastSaid = null; // the line spoken last
    const opener = cup && cup.race === 1 ? 'cupWelcome' : cup && cup.race === cup.races ? 'cupLast' : 'welcome';
    this.say(opener, PRI.BIG, 'start', opener === 'cupWelcome' ? { races: RACE_COUNTS[cup.races - 1] } : {});
    this.say('intro', PRI.BIG, 'intro');
  }

  // Race events, before the game clears them.
  event(e, race) {
    if (this.done) return;
    const isP = e.car && e.car.isPlayer;
    if (isP) {
      if (e.type === 'boost' && e.banked) this.say('superBoost', PRI.BIG, 'superBoost');
      else if (e.type === 'boost') this.say('boost', PRI.KEY, 'boost');
      else if (e.type === 'ring') this.say('ring', PRI.KEY, 'ring');
      else if (e.type === 'jump') this.say('jump', PRI.KEY, 'jump');
      else if (e.type === 'mud') this.say('mud', PRI.MINOR, 'mud');
      else if (e.type === 'wall') this.say('wall', PRI.MINOR, 'wall');
      else if (e.type === 'bump') this.say('bump', PRI.MINOR, 'bump');
      else if (e.type === 'branchBump') this.say('branch', PRI.MINOR, 'branch');
      // called in, then on the marks (pitOut comes as it launches: see tick);
      // neither is worth saying once the car has gone
      else if (e.type === 'pit') this.say('pitIn', PRI.BIG, 'pit', {}, 0, () => race.pitting);
      else if (e.type === 'pitStop') this.say('pitCrew', PRI.BIG, 'pit', {}, 0.5, () => race.pitting);
    } else if (e.car && !e.car.finished && race.time > 4) {
      const r = { r: this.names[e.car.index] };
      if (e.type === 'mud') this.say('elseMud', PRI.ELSEWHERE, 'elseEvent', r);
      else if (e.type === 'wall') this.say('elseWall', PRI.ELSEWHERE, 'elseEvent', r);
      else if (e.type === 'jump' && this.rnd() < 0.3) this.say('elseJump', PRI.ELSEWHERE, 'elseEvent', r);
    }
  }

  // Once a frame, in every game state. speaking: is the voice talking now?
  tick(dt, race, speaking) {
    this.time += dt;
    this.quiet = speaking ? 0 : this.quiet + dt;
    if (!speaking) this.speakingPri = -1;
    if (this.done || !race) return;
    const p = race.player;
    if (race.started && !this.started) {
      this.started = true;
      this.say('go', PRI.BIG, 'start');
    }
    if (!race.started) return;
    if (race.pitting !== this.pitting) {
      this.pitting = race.pitting;
      if (!race.pitting) this.say('pitOut', PRI.BIG, 'pit');
    }
    if (race.pitting) {
      // keep lap calls working if a custom course ever pits near the start line
      this._laps(race);
      return;
    }
    if (p.finished) {
      this.done = true;
      this._keep((l) => false); // the result is the last word: nothing left over plays after it
      const n = p.place;
      this.say(n === 1 ? 'win' : n <= 3 ? 'podium' : 'finish', PRI.BIG, 'end', { n: ORD[n], short: p.s < race.total || undefined });
      return;
    }
    this._laps(race);
    this._place(dt, race);
    this._field(race);
    this._filler(race);
  }

  _laps(race) {
    const lap = race.lapOf(race.player);
    if (lap > this.lapCalled) {
      this.lapCalled = lap;
      if (lap === this.laps) this.say('finalLap', PRI.KEY, 'lap');
      else this.say('lap', PRI.KEY, 'lap');
    }
  }

  // Overtakes by and on the player, called once the new place has held.
  _place(dt, race) {
    const p = race.player;
    const now = race.placeOf(p);
    if (race.time < 2.5) { this.place = this.placeCand = now; return; }
    if (now !== this.placeCand) { this.placeCand = now; this.placeFor = 0; return; }
    this.placeFor += dt;
    if (this.placeFor < SETTLE || now === this.place) return;
    const before = this.place;
    this.place = now;
    // a place call can wait a few seconds for the voice: by then it must still be true
    const still = () => race.placeOf(p) === now;
    if (now < before) {
      const r = this._nearest(race, (c) => c.s < p.s);
      if (now === 1) this.say('gainLead', PRI.KEY, 'lead', {}, 0, still);
      else this.say('gain', PRI.KEY, 'gain', { r, n: ORD[now] }, 0, still);
    } else {
      const r = this._nearest(race, (c) => c.s > p.s);
      if (r) this.say('lose', PRI.MINOR, 'lose', { r }, 0, still);
    }
  }

  // The nearest rival to the player matching a test (by distance on the road).
  _nearest(race, test) {
    const p = race.player;
    let best = null, d = Infinity;
    for (const c of race.cars) {
      if (c === p || c.finished || !test(c)) continue;
      const dd = Math.abs(c.s - p.s);
      if (dd < d) { d = dd; best = c; }
    }
    return best ? this.names[best.index] : null;
  }

  // Lead changes and passes between rivals, for the odd look round the field.
  _field(race) {
    // cars that have taken the flag roll on at cool-down speed: one of them drifting past another is not a pass
    const rivals = race.cars.filter((c) => !c.isPlayer && !c.finished);
    const order = rivals.slice().sort((a, b) => b.s - a.s).map((c) => c.index);
    const leaderCar = race.cars.reduce((a, b) => (b.s > a.s ? b : a));
    const leader = leaderCar.index;
    // a rival taking the lead from the player is the player's news (_place calls it), not elsewhere
    if (race.time > 4 && leader !== this.leader && leader !== this.pi && this.leader !== -1 && this.leader !== this.pi) {
      if (!leaderCar.finished) this.say('elseLead', PRI.ELSEWHERE, 'elseLead', { r: this.names[leader] });
    }
    this.leader = leader;
    if (!this.winnerCalled && race.finishedCount > 0) {
      this.winnerCalled = true;
      const first = race.cars.find((c) => c.place === 1);
      if (first) this.say('elseFinish', PRI.MINOR, 'elseFinish', { r: this.names[first.index] });
    }
    if (this.order && race.time > 4) {
      for (let k = 1; k < order.length; k++) {
        const a = order[k - 1], b = order[k];
        const was = this.order.indexOf(a), wasB = this.order.indexOf(b);
        if (was > wasB) {
          // a has just passed b, both rivals
          this.say('elsePass', PRI.ELSEWHERE, 'elsePass', { r: this.names[a], o: this.names[b] });
          break;
        }
      }
    }
    this.order = order;
  }

  // A long quiet spell: say how the player is doing, or look round the field.
  _filler(race) {
    if (this.quiet < FILLER_AFTER || this.queue.length || race.time < 6) return;
    const p = race.player;
    const n = race.placeOf(p);
    if (n === 1) {
      this.say('statusLead', PRI.ELSEWHERE, 'status');
    } else {
      const r = this._nearest(race, (c) => c.s > p.s);
      this.say('statusChase', PRI.ELSEWHERE, 'status', { r });
    }
  }

  // Queue a line. key groups lines for the cooldown. after: seconds to wait.
  // still: is the line still true? Asked every frame while it waits; once it
  // is not, the line is dropped unsaid.
  say(set, pri, key, vars = {}, after = 0, still = null) {
    if (this.done && key !== 'end') return;
    const cd = COOLDOWN[key] ?? 4;
    const last = this.lastKey[key];
    if (cd && last !== undefined && this.time - last < cd) return;
    const tpl = this._pick(set, vars);
    if (!tpl) return;
    const text = this._fill(tpl, vars);
    if (text === this.lastSaid) return; // never the same line twice running
    this.lastKey[key] = this.time;
    // prev: the cooldown to go back to if this line is dropped unsaid
    this.queue.push({ text, pri, key, at: this.time + after, born: this.time + after, queued: this.time, prev: last, still, ttl: PATIENT[set] ?? TTL[pri] });
    // a key moment for the player pushes waiting chatter aside
    if (pri >= PRI.KEY) this._keep((l) => l.pri > PRI.ELSEWHERE);
  }

  // Keep the queued lines that pass; a line dropped unsaid hands back its
  // cooldown, so the next real event of its kind is still called.
  _keep(pass) {
    this.queue = this.queue.filter((l) => {
      if (pass(l)) return true;
      if (this.lastKey[l.key] === l.queued) {
        if (l.prev === undefined) delete this.lastKey[l.key];
        else this.lastKey[l.key] = l.prev;
      }
      return false;
    });
  }

  // Deal lines from a shuffled pile, so every one gets used before repeats.
  // Only lines whose blanks can all be filled in are dealt.
  _pick(set, vars) {
    const have = { p: this.names[this.pi], track: this.trackName, ...vars };
    const fits = (t) => recorded(t, have) && !(vars.short && NEEDS_THE_LINE.has(t)) && [...t.matchAll(/\{(\w+)\}/g)].every((m) => have[m[1]] !== undefined && have[m[1]] !== null);
    const key = set + ':' + LINES[set].map((t) => (fits(t) ? 1 : 0)).join('');
    let pile = this.piles[key];
    if (!pile || !pile.length) {
      const last = pile && pile.last;
      // dropped after the shuffle, so every other line is dealt in the order it always was
      pile = this.piles[key] = shuffle(LINES[set].filter(fits), this.rnd).filter((t) => !UNSAID.has(t));
      if (pile.length > 1 && pile[pile.length - 1] === last) pile.unshift(pile.pop());
    }
    const text = pile.pop();
    pile.last = text;
    return text;
  }

  _fill(text, vars) {
    return fillIn(text, { p: this.names[this.pi], track: this.trackName, ...vars });
  }

  // The line to speak now, or null. speaking: the voice is mid-line, in which
  // case only a more important line comes back (to cut in).
  next(speaking) {
    this._keep((l) => this.time - l.born < l.ttl && (!l.still || l.still()));
    const ready = this.queue.filter((l) => l.at <= this.time);
    if (!ready.length) return null;
    // most important first, then the freshest news
    ready.sort((a, b) => b.pri - a.pri || b.born - a.born);
    const line = ready[0];
    if (speaking) {
      if (!(line.pri >= PRI.KEY && line.pri > this.speakingPri)) return null;
    } else if (this.quiet < GAP[line.pri]) return null;
    this.queue.splice(this.queue.indexOf(line), 1);
    this.speakingPri = line.pri;
    this.quiet = 0;
    this.lastSaid = line.text;
    return line;
  }
}
