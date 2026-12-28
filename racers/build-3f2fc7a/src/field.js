import { LANE_COUNT } from './course.js';
import { shuffle } from './util.js';

export const FEATURED = new Set(['Cruiser', 'Super Rabbit Boy', 'King Viking', 'Magic School Bus']);

// Keep the chosen car in its lane. Draw the other starters without replacement,
// then shuffle every rival so the featured drivers don't always start together.
export function raceField(fleet, player, lane, random = Math.random) {
  const rivals = fleet.filter(car => car !== player);
  const required = rivals.filter(car => FEATURED.has(car.spec.name));
  const pool = shuffle(rivals.filter(car => !FEATURED.has(car.spec.name)), random);
  const field = shuffle([...required, ...pool.slice(0, LANE_COUNT - 1 - required.length)], random);
  field.splice(lane, 0, player);
  return field;
}
