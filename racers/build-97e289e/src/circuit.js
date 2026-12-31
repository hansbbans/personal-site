// The Johan Cup: race the picked tracks in a row, score points for each finish, and
// the car with the most points at the end takes home the cup. Pure rules (no
// rendering), so it can be tested from Node.

// Points by finishing place. Everybody scores something.
export const CUP_POINTS = [10, 8, 6, 5, 4, 3, 2, 1];
export const pointsFor = (place) => CUP_POINTS[place - 1] ?? 0;

// Every car's place at the moment the player crosses the line: cars already
// home keep their finishing place, the rest are ranked by how far they got.
// cars: [{ index, finished, place, s }]. Returns places by car index.
export function placesFrom(cars) {
  const order = cars.slice().sort((a, b) =>
    (a.finished ? a.place : Infinity) - (b.finished ? b.place : Infinity) || b.s - a.s || a.index - b.index);
  const places = new Array(cars.length);
  order.forEach((c, k) => { places[c.index] = k + 1; });
  return places;
}

// Full finishing standings, 1st to last: [{ index, place }].
export function standingsFrom(cars) {
  const places = placesFrom(cars);
  return places.map((place, index) => ({ index, place })).sort((a, b) => a.place - b.place);
}

// Which tracks are in the cup: the ones picked, in the usual track order.
// Anything odd (nothing saved, an old or unknown id, none at all) means every track.
export function cleanCupTracks(picked, allIds) {
  const set = new Set(Array.isArray(picked) ? picked : []);
  const out = allIds.filter((id) => set.has(id));
  return out.length ? out : allIds.slice();
}

// Tap a track to put it in the cup or take it out; the last one always stays.
export function toggleCupTrack(picked, id, allIds) {
  if (!allIds.includes(id)) return picked.slice();
  if (!picked.includes(id)) return allIds.filter((t) => t === id || picked.includes(t));
  return picked.length > 1 ? picked.filter((t) => t !== id) : picked.slice();
}

export class Circuit {
  // trackIds: the races in order. count: how many cars.
  constructor(trackIds, count) {
    this.tracks = trackIds.slice();
    this.count = count;
    this.results = []; // places by car index, one array a race
    this.points = new Array(count).fill(0);
  }

  get races() { return this.tracks.length; }
  get done() { return this.results.length >= this.tracks.length; }
  // the race being run now (1-based), and its track
  get raceNo() { return Math.min(this.results.length + 1, this.races); }
  get trackId() { return this.done ? null : this.tracks[this.results.length]; }
  get isLast() { return this.results.length === this.races - 1; }

  // A finished race: places[i] is car i's place. Returns the points each car gained.
  record(places) {
    if (this.done) throw new Error('the cup is over');
    const seen = new Set(places);
    if (places.length !== this.count || seen.size !== this.count || places.some((p) => !(p >= 1 && p <= this.count))) {
      throw new Error('a race result needs every car in its own place');
    }
    this.results.push(places.slice());
    const gained = places.map(pointsFor);
    gained.forEach((g, i) => { this.points[i] += g; });
    return gained;
  }

  // The standings after the first `upTo` races (all of them by default), best
  // first: [{ index, points, rank }]. Level on points? More wins goes ahead,
  // then more seconds and so on, then whoever did better in the latest race.
  table(upTo = this.results.length) {
    const res = this.results.slice(0, upTo);
    const rows = [];
    for (let i = 0; i < this.count; i++) {
      const tally = new Array(this.count + 1).fill(0);
      for (const r of res) tally[r[i]]++;
      rows.push({ index: i, points: res.reduce((sum, r) => sum + pointsFor(r[i]), 0), tally, last: res.length ? res[res.length - 1][i] : 0 });
    }
    rows.sort((a, b) => {
      if (b.points !== a.points) return b.points - a.points;
      for (let p = 1; p <= this.count; p++) if (b.tally[p] !== a.tally[p]) return b.tally[p] - a.tally[p];
      return a.last - b.last || a.index - b.index;
    });
    return rows.map((r, k) => ({ index: r.index, points: r.points, rank: k + 1 }));
  }

  // the car that wins the cup (so far)
  get champion() {
    return this.table()[0].index;
  }
}
