// scripts/sync-static.js writes data into the pages so they are right on the
// first paint. These fail when a page has fallen out of step with its data.
const fs = require('fs');
const path = require('path');
const { syncFood, syncHome, syncPhotos, pages } = require('../../scripts/sync-static');

const root = path.join(__dirname, '../..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

test.each(pages(root))('%s is in step with its data (if not, run: npm run sync)', (file, sync) => {
  const html = read(file);
  expect(sync(html) === html).toBe(true);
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
