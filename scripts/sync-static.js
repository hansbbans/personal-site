#!/usr/bin/env node

// Some of what the page scripts draw from data is also written into the pages
// themselves, so it is there on the first paint and nothing moves when the
// scripts redraw it:
//
//   food.html    the city buttons, and how many places the home city has
//   index.html   one square per city, and the total
//   photos.html  the year buttons, and each photo's srcset
//
// Run this after changing data/food-data.json or the photos in photos.html:
//
//   npm run sync
//
// A page left out of step still corrects itself in the browser; it just
// flickers while it does. tests/unit/sync-static.test.js fails until it is run,
// and `node scripts/sync-static.js --check` reports it without changing anything.
const fs = require('fs');
const path = require('path');
const { HOME_CITY, sortCities } = require('../js/cities.js');
const { fill, syncPhotoPage: syncPhotos } = require('../js/photo-page.js');

const escapeHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const count = (city) => city.restaurants?.length || 0;

function syncFood(html, cities) {
    const sorted = sortCities(cities);
    const tabs = sorted.map((city, i) =>
        `<button class="city-tab${i === 0 ? ' active' : ''}${city.name === HOME_CITY ? ' home-base' : ''}" data-city="${i}" aria-pressed="${i === 0}">${escapeHtml(city.name)} <span class="city-count">${count(city)}</span></button>`);
    return fill(html, '<div class="city-tabs[^"]*">', '</div>', tabs, ' '.repeat(16))
        .replace(/(<span id="cityCount">)[^<]*(<\/span>)/, `$1${count(sorted[0])}$2`);
}

function syncHome(html, cities) {
    const sorted = sortCities(cities);
    const squares = sorted.map((city) =>
        `<li><a class="city-multiple" href="food.html?city=${encodeURIComponent(city.name)}"><div></div><b>${escapeHtml(city.name)}</b><span> ${count(city)}</span></a></li>`);
    const total = sorted.reduce((sum, city) => sum + count(city), 0);
    return fill(html, '<ul class="city-multiples[^"]*" id="cityMultiples">', '</ul>', squares, ' '.repeat(20))
        .replace(/(<span id="foodCount">)[^<]*(<\/span>)/, `$1${total} places in ${sorted.length} cities$2`);
}

// Each page with the function that brings it up to date
function pages(root) {
    const { cities } = JSON.parse(fs.readFileSync(path.join(root, 'data/food-data.json'), 'utf8'));
    return [
        ['food.html', (html) => syncFood(html, cities)],
        ['index.html', (html) => syncHome(html, cities)],
        ['photos.html', syncPhotos]
    ];
}

module.exports = { syncFood, syncHome, syncPhotos, pages };

if (require.main === module) {
    const root = path.join(__dirname, '..');
    const checkOnly = process.argv.includes('--check');
    let stale = 0;
    for (const [file, sync] of pages(root)) {
        const before = fs.readFileSync(path.join(root, file), 'utf8');
        const after = sync(before);
        if (after === before) {
            console.log(`in step      ${file}`);
        } else if (checkOnly) {
            stale += 1;
            console.log(`out of step  ${file}`);
        } else {
            fs.writeFileSync(path.join(root, file), after);
            console.log(`updated      ${file}`);
        }
    }
    if (stale) {
        console.log('Run `npm run sync` and commit the result.');
        process.exitCode = 1;
    }
}
