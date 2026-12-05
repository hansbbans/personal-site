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
// flickers while it does. tests/unit/sync-static.test.js fails until it is run.
const fs = require('fs');
const path = require('path');
const { photoSrcset, PHOTO_GRID_SIZES } = require('../js/photo-loader.js');

const HOME_CITY = 'NYC';
const escapeHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const count = (city) => city.restaurants?.length || 0;

// Same order as js/food.js and js/home.js: home first, then by how much is there
function sortCities(cities) {
    return [...cities].sort((a, b) => {
        if (a.name === HOME_CITY) return -1;
        if (b.name === HOME_CITY) return 1;
        return count(b) - count(a);
    });
}

// Swap what sits between an opening tag and its closing tag, keeping both
function fill(html, opening, closing, lines, indent) {
    const escaped = closing.replace(/[/]/g, '\\/');
    const pattern = new RegExp(`(${opening})[\\s\\S]*?(\\n[ ]*${escaped})`);
    if (!pattern.test(html)) throw new Error(`Could not find ${opening}`);
    return html.replace(pattern, (match, open, close) => `${open}\n${lines.map((line) => indent + line).join('\n')}${close}`);
}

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

function syncPhotos(html) {
    // The gallery, without the commented-out example block
    const years = [...html.replace(/<!--[\s\S]*?-->/g, '').matchAll(/<span class="photo-year">(\d{4})<\/span>/g)].map((m) => m[1]);
    const pill = (value, label, number, active) =>
        `<button type="button" class="category-pill${active ? ' active' : ''}" data-year="${value}" aria-pressed="${active}">${label} <span class="count">${number}</span></button>`;
    const pills = [
        pill('all', 'All', years.length, true),
        ...[...new Set(years)].sort((a, b) => b - a).map((year) => pill(year, year, years.filter((y) => y === year).length, false))
    ];

    const withSrcset = html.replace(/<img src="images\/([^"/]+)"[^>]*>/g, (tag, filename) => {
        const plain = tag.replace(/ (srcset|sizes)="[^"]*"/g, '');
        if (/[\s,]/.test(filename)) return plain;
        const size = (name) => Number(plain.match(new RegExp(` ${name}="(\\d+)"`))?.[1]);
        return `${plain.slice(0, -1)} srcset="${photoSrcset(filename, size('width'), size('height'))}" sizes="${PHOTO_GRID_SIZES}">`;
    });
    return fill(withSrcset, '<div class="[^"]*" id="photoYears"[^>]*>', '</div>', pills, ' '.repeat(16));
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
    for (const [file, sync] of pages(root)) {
        const before = fs.readFileSync(path.join(root, file), 'utf8');
        const after = sync(before);
        if (after !== before) fs.writeFileSync(path.join(root, file), after);
        console.log(`${after === before ? 'in step ' : 'updated '} ${file}`);
    }
}
