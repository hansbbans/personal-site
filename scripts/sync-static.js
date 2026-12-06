#!/usr/bin/env node

// Some of what the page scripts draw from data is also written into the pages
// themselves, so it is there on the first paint and nothing moves when the
// scripts redraw it:
//
//   food.html    the city buttons, and how many places the home city has
//   index.html   one square per city, and the total
//   photos.html  the year buttons, and each photo's srcset
//
// And every page names its stylesheets and scripts by an address that ends in
// a stamp made from the file's contents (css/style.css?v=1a2b3c4d5e). The
// host keeps a stylesheet or script for four hours under one address, so
// without the stamp a changed file goes on being served as it was, beside
// pages that already expect the new one.
//
// Run this after changing data/food-data.json, the photos in photos.html, or
// any file in css/ or js/:
//
//   npm run sync
//
// A page left out of step with its data still corrects itself in the browser;
// it just flickers while it does. One left with an old stamp shows visitors
// the old stylesheet or script for up to four hours.
// tests/unit/sync-static.test.js fails until this is run, and
// `node scripts/sync-static.js --check` reports it without changing anything.
const crypto = require('crypto');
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

// What a file's address ends in: the start of a hash of its contents
const stampOf = (file) => crypto.createHash('sha1').update(fs.readFileSync(file)).digest('hex').slice(0, 10);

// Rewrites the address of every stylesheet and script of the site's own that
// a page asks for, so that it ends in that file's stamp. Addresses on other
// hosts, and files that are not there, are left alone.
function stampAssets(html, root) {
    return html.replace(/((?:href|src)=")(\/?)((?:css|js)\/[^"?#]+)(?:\?[^"#]*)?(")/g, (tag, open, slash, file, close) => {
        const target = path.join(root, file);
        return fs.existsSync(target) ? `${open}${slash}${file}?v=${stampOf(target)}${close}` : tag;
    });
}

// Each page with the function that brings it up to date
function pages(root) {
    const { cities } = JSON.parse(fs.readFileSync(path.join(root, 'data/food-data.json'), 'utf8'));
    const stamp = (html) => stampAssets(html, root);
    return [
        ['food.html', (html) => stamp(syncFood(html, cities))],
        ['index.html', (html) => stamp(syncHome(html, cities))],
        ['photos.html', (html) => stamp(syncPhotos(html))],
        ...['gear.html', 'books.html', 'now.html', 'about.html', '404.html'].map((file) => [file, stamp])
    ];
}

module.exports = { syncFood, syncHome, syncPhotos, stampAssets, stampOf, pages };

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
