// Dot maps are drawn from coordinates alone, so the projection has to hold up
// against odd data: one place, places stacked on each other, and a place
// filed under the wrong city.
const DotMap = require('../../js/dotmap');
const data = require('../../data/food-data.json');

const place = (name, lat, lng, extra = {}) => ({ name, lat, lng, ...extra });
const neworleans = [
  place('A', 29.958, -90.062), place('B', 29.945, -90.070), place('C', 29.921, -90.102),
  place('D', 29.968, -90.078), place('E', 29.922, -90.085)
];

describe('DotMap.sift', () => {
  test('keeps a whole city, however spread out', () => {
    // Flushing is 14 km from Midtown and still New York
    const nyc = [place('Midtown', 40.754, -73.984), place('Soho', 40.723, -74.0), place('LES', 40.72, -73.988), place('Flushing', 40.759, -73.83)];
    const { near, away } = DotMap.sift(nyc);
    expect(near).toHaveLength(4);
    expect(away).toEqual([]);
  });

  test('sets aside a place hundreds of km from the rest', () => {
    const houston = place('Houston place', 29.705, -95.57);
    const { near, away } = DotMap.sift([...neworleans, houston]);
    expect(near).toHaveLength(5);
    expect(away).toHaveLength(1);
    expect(away[0].place).toBe(houston);
    expect(away[0].km).toBeGreaterThan(400);
  });

  test('ignores places with no coordinates', () => {
    const { near, away } = DotMap.sift([...neworleans, { name: 'Nowhere' }]);
    expect(near).toHaveLength(5);
    expect(away).toEqual([]);
  });

  test('no city in the food guide loses more than one place to distance', () => {
    for (const city of data.cities) {
      expect([city.name, DotMap.sift(city.restaurants).away.length <= 1]).toEqual([city.name, true]);
    }
  });
});

describe('DotMap.project', () => {
  test('puts north at the top and east on the right, inside the padding', () => {
    const { points } = DotMap.project(neworleans, 400, 400, 30);
    const byName = Object.fromEntries(points.map((p) => [p.place.name, p]));
    expect(byName.D.y).toBeLessThan(byName.C.y);   // D is furthest north
    expect(byName.A.x).toBeGreaterThan(byName.C.x); // A is furthest east
    for (const p of points) {
      expect(p.x).toBeGreaterThanOrEqual(30 - 0.01);
      expect(p.x).toBeLessThanOrEqual(370 + 0.01);
      expect(p.y).toBeGreaterThanOrEqual(30 - 0.01);
      expect(p.y).toBeLessThanOrEqual(370 + 0.01);
    }
  });

  test('a single place lands in the middle', () => {
    const { points } = DotMap.project([place('Only', 35, 135)], 200, 200, 20);
    expect(points).toHaveLength(1);
    expect(points[0].x).toBeCloseTo(100);
    expect(points[0].y).toBeCloseTo(100);
  });
});

describe('DotMap.render', () => {
  test('draws one dot per place it can place, favorites on top, and reports the rest', () => {
    const container = document.createElement('div');
    const favorite = place('Favorite', 29.95, -90.08, { isHansFavorite: true });
    const houston = place('Houston place', 29.705, -95.57);
    const { dots, away, svg } = DotMap.render(container, [favorite, ...neworleans, houston], { label: 'Test map' });

    expect(container.querySelector('svg')).toBe(svg);
    expect(svg.getAttribute('aria-label')).toBe('Test map');
    expect(dots.size).toBe(6);
    expect(dots.has(houston)).toBe(false);
    expect(away.map((entry) => entry.place)).toEqual([houston]);

    const circles = [...svg.querySelectorAll('circle.dot')];
    expect(circles).toHaveLength(6);
    expect(circles[circles.length - 1]).toBe(dots.get(favorite));
    expect(dots.get(favorite).classList.contains('dot-favorite')).toBe(true);
  });

  test('an empty city draws an empty map without throwing', () => {
    const container = document.createElement('div');
    const { dots, away } = DotMap.render(container, []);
    expect(dots.size).toBe(0);
    expect(away).toEqual([]);
    expect(container.querySelectorAll('circle')).toHaveLength(0);
  });
});
