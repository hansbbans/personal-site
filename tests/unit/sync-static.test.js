// scripts/sync-static.js writes data into the pages so they are right on the
// first paint, and ends the address of each stylesheet and script with a
// stamp of its contents. These fail when a page has fallen out of step with
// its data, or still carries the stamp of a file that has since changed.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const os = require('os');
const { syncFood, syncHome, syncPhotos, stampAssets, stampOf, pages } = require('../../scripts/sync-static');
const { sortCities } = require('../../js/cities.js');

const root = path.join(__dirname, '../..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

test.each(pages(root))('%s is in step with its data, stylesheets and scripts (if not, run: npm run sync)', (file, sync) => {
  const html = read(file);
  expect(sync(html) === html).toBe(true);
});

test('the command-line check agrees, and changes nothing', () => {
  const before = pages(root).map(([file]) => read(file));
  const said = execFileSync('node', [path.join(root, 'scripts/sync-static.js'), '--check'], { encoding: 'utf8' });
  expect(said).not.toContain('out of step');
  expect(pages(root).map(([file]) => read(file))).toEqual(before);
});

describe('the stamp on a stylesheet or script address', () => {
  const site = fs.mkdtempSync(path.join(os.tmpdir(), 'stamps-'));
  fs.mkdirSync(path.join(site, 'css'));
  fs.mkdirSync(path.join(site, 'js'));
  const write = (file, text) => fs.writeFileSync(path.join(site, file), text);
  afterAll(() => fs.rmSync(site, { recursive: true, force: true }));

  test('changes when the file does, and only then', () => {
    write('css/a.css', 'p { color: red; }');
    const page = '<link rel="stylesheet" href="css/a.css?v=20261205">';
    const first = stampAssets(page, site);
    expect(first).toBe(`<link rel="stylesheet" href="css/a.css?v=${stampOf(path.join(site, 'css/a.css'))}">`);
    expect(stampAssets(first, site)).toBe(first);
    write('css/a.css', 'p { color: blue; }');
    expect(stampAssets(first, site)).not.toBe(first);
  });

  test('is added where there was none, and survives a leading slash', () => {
    write('js/b.js', 'let b;');
    const stamp = stampOf(path.join(site, 'js/b.js'));
    expect(stampAssets('<script src="js/b.js"></script><script src="/js/b.js?v=old"></script>', site))
      .toBe(`<script src="js/b.js?v=${stamp}"></script><script src="/js/b.js?v=${stamp}"></script>`);
  });

  test('leaves other hosts and missing files alone', () => {
    const page = '<script src="https://maps.googleapis.com/maps/api/js?key=k&callback=initMap"></script><script src="js/gone.js?v=1"></script><a href="food.html?city=Tokyo">Tokyo</a>';
    expect(stampAssets(page, site)).toBe(page);
  });

  test('every page of the site asks for every stylesheet and script by its stamp', () => {
    for (const [file] of pages(root)) {
      const asked = [...read(file).matchAll(/(?:href|src)="\/?((?:css|js)\/[^"?]+)(?:\?v=([^"]*))?"/g)];
      expect(asked.length).toBeGreaterThan(0);
      for (const [, asset, stamp] of asked) {
        expect(`${file} ${asset} ${stamp}`).toBe(`${file} ${asset} ${stampOf(path.join(root, asset))}`);
      }
    }
  });
});

describe('the order of the cities', () => {
  const cities = [
    { name: 'Lima', restaurants: [{}, {}] },
    { name: 'Oslo', restaurants: [{}, {}] },
    { name: 'NYC', restaurants: [{}] },
    { name: 'Rome', restaurants: [{}, {}, {}] },
    { name: 'Nowhere' }
  ];

  test('home first, then the most places; ties keep the order they came in', () => {
    expect(sortCities(cities).map((city) => city.name)).toEqual(['NYC', 'Rome', 'Lima', 'Oslo', 'Nowhere']);
  });

  test('the list handed in is left as it was', () => {
    sortCities(cities);
    expect(cities[0].name).toBe('Lima');
  });

  test.each(['food.html', 'index.html'])('%s loads the shared order before the script that uses it', (file) => {
    const scripts = [...read(file).matchAll(/<script src="js\/([^"?]+)/g)].map((m) => m[1]);
    expect(scripts).toContain('cities.js');
    expect(scripts.indexOf('cities.js')).toBeLessThan(scripts.indexOf(file === 'food.html' ? 'food.js' : 'home.js'));
  });
});

describe('what gets written', () => {
  const cities = [
    { name: 'Lima', restaurants: [{}, {}, {}] },
    { name: 'NYC', restaurants: [{}] },
    { name: 'São Paulo & Rio', restaurants: [{}, {}] }
  ];

  test('food.html gets a button per city, home first, then by size', () => {
    const html = syncFood(read('food.html'), cities);
    const tabs = [...html.matchAll(/<button class="city-tab[^>]*>([^<]*)<span class="city-count">(\d+)</g)].map((m) => [m[1].trim(), m[2]]);
    expect(tabs).toEqual([['NYC', '1'], ['Lima', '3'], ['São Paulo &amp; Rio', '2']]);
    expect(html).toContain('<span id="cityCount">1</span>');
    expect(html.match(/class="city-tab active/g)).toHaveLength(1);
  });

  test('index.html gets a linked square per city and the total', () => {
    const html = syncHome(read('index.html'), cities);
    expect(html.match(/class="city-multiple"/g)).toHaveLength(3);
    expect(html).toContain('href="food.html?city=S%C3%A3o%20Paulo%20%26%20Rio"');
    expect(html).toContain('<span id="foodCount">6 places in 3 cities</span>');
  });

  test('photos.html gets a button per year, newest first, and a srcset per photo', () => {
    const photo = (file, year) => `
            <div class="photo-item">
                <img src="images/${file}" alt="A" width="800" height="1200" loading="lazy">
                <div class="photo-overlay"><span class="photo-year">${year}</span></div>
            </div>`;
    const html = syncPhotos(`<div class="category-filters" id="photoYears" role="group">
            </div>
            <div class="photos-grid">${photo('a.jpg', 2019)}${photo('b.jpg', 2024)}${photo('c.jpg', 2019)}
            </div>`);
    const pills = [...html.matchAll(/data-year="([^"]+)"[^>]*>[^<]*<span class="count">(\d+)</g)].map((m) => [m[1], m[2]]);
    expect(pills).toEqual([['all', '3'], ['2024', '1'], ['2019', '2']]);
    expect(html).toContain('srcset="images/optimized/small/a.jpg 267w, images/optimized/medium/a.jpg 533w, images/optimized/large/a.jpg 800w"');
    expect(syncPhotos(html)).toBe(html);
  });
});
