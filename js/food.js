// Food guide: city picker, cuisine filters, the list, the dot map and the
// optional street map.
// FOOD_CATEGORIES and getCategoryInfo come from food-categories.js,
// HOME_CITY and sortCities from cities.js, DotMap from dotmap.js.

// State
let currentCity = 0;
let currentMainCategory = 'all';
let currentSubcategory = 'all';
let citiesData = [];
let map;
let markers = [];
let mapVisible = false;
let placeIndex = new Map(); // restaurant -> where it comes in its city's list
let cityDots = new Map(); // restaurant -> its dot on the dot map
let cityAway = new Set(); // restaurants too far from the city to be on its map
let raisedDot = null; // the dot lifted above its neighbours, and where it belongs
let pinnedPlace = null; // the place last picked on the map; it stays lit until another is pointed at
let commonFamily = null; // the family most of the list on screen belongs to, if there is one
let pickedAt = null; // where the pointer was when a dot was picked, until it moves from there
let wantedCity = null; // the name of a city picked before the list had arrived

// Map legacy category to new hierarchical system
function mapCategory(legacyCategory) {
    if (!legacyCategory) return { mainCategory: null, subcategory: null };
    return getCategoryInfo(legacyCategory);
}

// The most specific honest name for what a place serves: "Peruvian" rather
// than the "Other Asian" bucket it is filed under.
function cuisineLabel(r) {
    const legacy = (r.legacyCategory || r.category || '').trim();
    if (legacy && legacy !== r.mainCategory && !FOOD_CATEGORIES[legacy]) return legacy;
    if (r.subcategory && !r.subcategory.startsWith('Other ')) return r.subcategory;
    return r.mainCategory || legacy;
}

// "254 S 2nd St, Brooklyn" from a full postal address
function shortAddress(address) {
    return String(address || '').split(',').slice(0, 2).map((part) => part.trim()).join(', ');
}

function mapsLinkFor(r) {
    return r.address
        ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(r.name + ' ' + r.address)}`
        : null;
}

// Initialize
document.addEventListener('DOMContentLoaded', () => {
    loadRestaurantData();
    setupMapToggle();
    setupCityTabs();
    setupListHover();
    setupDotMapPointer();
});

// Street map toggle
function setupMapToggle() {
    const toggle = document.getElementById('mapToggle');
    const wrapper = document.getElementById('mapWrapper');

    if (!toggle || !wrapper) {
        console.error('Map toggle elements not found');
        return;
    }

    toggle.addEventListener('click', () => {
        mapVisible = !mapVisible;
        toggle.classList.toggle('active', mapVisible);
        wrapper.classList.toggle('visible', mapVisible);
        toggle.setAttribute('aria-expanded', mapVisible ? 'true' : 'false');
        toggle.textContent = mapVisible ? 'Back to the dot map' : 'Show street map';
        // The street map takes the dot map's place rather than stacking under it
        toggle.closest('.food-map')?.classList.toggle('showing-streets', mapVisible);

        if (!mapVisible) return;
        if (!map) {
            // Google's script is still on its way, or was blocked. initMap
            // draws the map over this line if the script does arrive.
            const box = document.getElementById('map');
            if (box && !box.hasChildNodes()) {
                box.innerHTML = '<p class="map-unavailable">The street map hasn&rsquo;t loaded. The dot map shows the same places.</p>';
            }
            return;
        }
        // Trigger map resize when shown
        setTimeout(() => {
            google.maps.event.trigger(map, 'resize');
            updateMap(getFilteredRestaurants());
        }, 100);
    });
}

// Load data from local JSON file
async function loadRestaurantData() {
    try {
        const response = await fetch('data/food-data.json');
        const data = await response.json();

        citiesData = sortCities(data.cities);

        renderCityTabs();
        const wanted = wantedCity === null ? -1 : citiesData.findIndex((city) => city.name === wantedCity);
        if (wanted !== -1) {
            showCity(wanted);
            rememberCityInUrl();
        } else {
            showCity(cityIndexFromUrl());
        }
        document.querySelector('.map-jump').hidden = false;
        // A link to a part of the page (the map) was followed before that part
        // had its place; go there now that the list above it is in. On a
        // reload or a step back the browser puts the page where it was instead.
        const arrival = performance.getEntriesByType('navigation')[0]?.type;
        const target = window.location.hash ? document.getElementById(window.location.hash.slice(1)) : null;
        if (target && arrival !== 'reload' && arrival !== 'back_forward') target.scrollIntoView();
    } catch (error) {
        console.error('Error loading restaurant data:', error);
        document.getElementById('foodGrid').innerHTML =
            '<p class="list-message">The list didn&rsquo;t load. Reload the page to try again.</p>';
        // No list means nothing to map, and no other city to offer
        document.querySelector('.food-map').hidden = true;
        document.querySelectorAll('.page-head .answer').forEach((part) => { part.hidden = true; });
    } finally {
        // The list, or the reason there is none, takes the loading line's place
        document.getElementById('foodLoading')?.remove();
        window.HoldPlace?.release();
    }
}

// food.html?city=Tokyo opens on Tokyo
function cityIndexFromUrl() {
    const wanted = new URLSearchParams(window.location.search).get('city');
    if (!wanted) return 0;
    const index = citiesData.findIndex((city) => city.name.toLowerCase() === wanted.trim().toLowerCase());
    return index === -1 ? 0 : index;
}

function parseRestaurantData(values) {
    if (!values || values.length < 2) return [];

    const restaurants = [];
    for (let i = 1; i < values.length; i++) {
        const row = values[i];
        if (!row[0]) continue;

        const legacyCategory = row[1] || '';
        const categoryInfo = mapCategory(legacyCategory);

        restaurants.push({
            name: row[0] || '',
            category: legacyCategory,
            mainCategory: categoryInfo.mainCategory,
            subcategory: categoryInfo.subcategory,
            dateVisited: row[2] || null,
            address: row[3] || '',
            dishes: row[4] || '',
            lat: parseFloat(row[5]) || null,
            lng: parseFloat(row[6]) || null,
            yelpRating: parseFloat(row[7]) || null,
            googleRating: parseFloat(row[8]) || null
        });
    }
    return restaurants;
}

// Render city tabs
function renderCityTabs() {
    const container = document.querySelector('.city-tabs');
    // The buttons are about to be drawn again; whoever is on one with the
    // keyboard should still be on it afterwards
    const focused = container.contains(document.activeElement) ? document.activeElement.closest('.city-tab')?.dataset.city : null;
    container.innerHTML = citiesData.map((city, i) => {
        const isHomeBase = city.name === HOME_CITY;
        const recCount = city.restaurants?.length || 0;
        return `
            <button class="city-tab ${i === 0 ? 'active' : ''} ${isHomeBase ? 'home-base' : ''}" data-city="${i}" aria-pressed="${i === 0}">
                ${escapeHtml(city.name)}
                <span class="city-count">${recCount}</span>
            </button>
        `;
    }).join('');
    if (focused != null) container.querySelector(`.city-tab[data-city="${focused}"]`)?.focus({ preventScroll: true });
}

// The row of cities is in the page before the list is, so one can be picked
// while the list is still on its way. That choice is shown at once from what
// the button itself says, and kept for when the list lands.
function setupCityTabs() {
    const row = document.querySelector('.city-tabs');
    if (!row) return;
    row.addEventListener('click', (event) => {
        const tab = event.target instanceof Element ? event.target.closest('.city-tab') : null;
        if (!tab) return;
        const index = Number(tab.dataset.city);
        if (citiesData.length > 0) {
            showCity(index);
            rememberCityInUrl();
            return;
        }
        // By name: the buttons in the page and the list on its way may not
        // agree on the order
        wantedCity = tab.firstChild.textContent.trim();
        markCityTab(index);
        const heading = document.getElementById('cityHeading');
        if (heading) heading.textContent = wantedCity;
        const count = document.getElementById('cityCount');
        if (count) count.textContent = tab.querySelector('.city-count')?.textContent || '';
    });
}

function markCityTab(index) {
    document.querySelectorAll('.city-tab').forEach((tab, i) => {
        tab.classList.toggle('active', i === index);
        tab.setAttribute('aria-pressed', i === index ? 'true' : 'false');
    });
}

// Keep the address bar shareable without adding history entries
function rememberCityInUrl() {
    const city = citiesData[currentCity];
    if (!city || !window.history.replaceState) return;
    const url = new URL(window.location.href);
    // "#foodMap" belongs to the jump just made, not to the city now chosen
    url.hash = '';
    if (currentCity === 0) {
        url.searchParams.delete('city');
    } else {
        url.searchParams.set('city', city.name);
    }
    window.history.replaceState(null, '', url);
}

// Render main category filters, with how many places each holds in this city
// Below this many places a city gets no filter row
const MIN_PLACES_TO_FILTER = 12;
// Headings are only worth their space when they gather a few places each
const MIN_AVERAGE_GROUP = 3;
// The share of a city's places in one family at which that family stops being worth a heading
const MOSTLY_ONE_KIND = 0.7;

function renderMainCategoryFilters() {
    const container = document.getElementById('mainCategoryFilters');
    const places = citiesData[currentCity]?.restaurants || [];
    const countIn = (cat) => places.filter(r => r.mainCategory === cat).length;

    // Only offer the kinds of place this city has. A short list, or a list
    // of one kind, is quicker to read than to filter.
    const present = Object.keys(FOOD_CATEGORIES)
        .map((cat) => ({ cat, count: countIn(cat) }))
        .filter(({ count }) => count > 0);
    container.hidden = present.length < 2 || places.length < MIN_PLACES_TO_FILTER;

    container.innerHTML = `
        <button class="category-pill main-category-pill" data-category="all">
            All <span class="count">${places.length}</span>
        </button>
        ${present.map(({ cat, count }) => `
            <button class="category-pill main-category-pill" data-category="${escapeHtml(cat)}">
                ${escapeHtml(cat)} <span class="count">${count}</span>
            </button>`).join('')}
    `;

    const pills = container.querySelectorAll('.main-category-pill');
    const markActive = () => pills.forEach(p => {
        const active = p.dataset.category === currentMainCategory;
        p.classList.toggle('active', active);
        p.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    markActive();

    pills.forEach(pill => {
        pill.addEventListener('click', () => {
            currentMainCategory = pill.dataset.category;
            currentSubcategory = 'all'; // Reset subcategory when main changes
            markActive();
            renderSubcategoryFilters();
            renderCards();
            if (mapVisible) {
                updateMap(getFilteredRestaurants());
            }
        });
    });
}

// Render subcategory filters: only the ones this city actually has
function renderSubcategoryFilters() {
    const container = document.getElementById('subcategoryFilters');

    if (currentMainCategory === 'all') {
        container.innerHTML = '';
        container.classList.add('hidden');
        return;
    }

    const inCategory = (citiesData[currentCity]?.restaurants || []).filter(r => r.mainCategory === currentMainCategory);
    const known = FOOD_CATEGORIES[currentMainCategory]?.subcategories || [];
    const present = known.filter(sub => inCategory.some(r => r.subcategory === sub));

    if (present.length < 2) {
        container.innerHTML = '';
        container.classList.add('hidden');
        return;
    }

    container.innerHTML = `
        <button class="category-pill subcategory-pill active" data-subcategory="all" aria-pressed="true">
            All ${escapeHtml(currentMainCategory)}
        </button>
        ${present.map(sub => `
            <button class="category-pill subcategory-pill" data-subcategory="${escapeHtml(sub)}" aria-pressed="false">
                ${escapeHtml(sub)} <span class="count">${inCategory.filter(r => r.subcategory === sub).length}</span>
            </button>
        `).join('')}
    `;

    container.classList.remove('hidden');

    const pills = container.querySelectorAll('.subcategory-pill');
    pills.forEach(pill => {
        pill.addEventListener('click', () => {
            currentSubcategory = pill.dataset.subcategory;
            pills.forEach(p => {
                const active = p.dataset.subcategory === currentSubcategory;
                p.classList.toggle('active', active);
                p.setAttribute('aria-pressed', active ? 'true' : 'false');
            });

            renderCards();
            if (mapVisible) {
                updateMap(getFilteredRestaurants());
            }
        });
    });
}

// Get filtered restaurants for current city and category
function getFilteredRestaurants() {
    const cityData = citiesData[currentCity];
    if (!cityData) return [];

    let filtered = cityData.restaurants;

    if (currentMainCategory !== 'all') {
        filtered = filtered.filter(r => r.mainCategory === currentMainCategory);
    }

    if (currentSubcategory !== 'all') {
        filtered = filtered.filter(r => r.subcategory === currentSubcategory);
    }

    return filtered;
}

// Show city
function showCity(index) {
    currentCity = index;
    currentMainCategory = 'all';
    currentSubcategory = 'all';
    const city = citiesData[index];

    markCityTab(index);

    // On a phone the cities are one line that scrolls sideways; bring the
    // chosen one into view when it starts outside
    const tabRow = document.querySelector('.city-tabs');
    const chosen = tabRow?.querySelector('.city-tab.active');
    if (chosen) {
        const row = tabRow.getBoundingClientRect();
        const tab = chosen.getBoundingClientRect();
        // The row fades out over the room kept at its end; a city under the
        // fade is as good as out of view
        const fade = parseFloat(getComputedStyle(tabRow).paddingRight) || 0;
        if (tab.left < row.left || tab.right > row.right - fade) tabRow.scrollLeft += tab.left - row.left - 24;
    }

    // The question at the top of the page names the city
    const heading = document.getElementById('cityHeading');
    if (heading && city) heading.textContent = city.name;
    const count = document.getElementById('cityCount');
    if (count && city) count.textContent = city.restaurants.length;

    placeIndex = new Map((city?.restaurants || []).map((place, i) => [place, i]));

    renderMainCategoryFilters();
    renderSubcategoryFilters();
    renderDotMap();
    renderCards();

    if (mapVisible) {
        updateMap(getFilteredRestaurants());
    }
}

// The dot map always shows the whole city; filters fade what they exclude
function renderDotMap() {
    const container = document.getElementById('cityDotmap');
    const note = document.getElementById('cityDotmapNote');
    const city = citiesData[currentCity];
    if (!container || !city) return;

    const places = city.restaurants || [];
    // Where the dots of the city being left were, for moveDots() below
    const before = [...cityDots.values()].map((dot) => ({ ...centreOf(dot), red: dot.classList.contains('dot-favorite') }));
    // Drawn at the size it is shown, so the scale bar's lettering stays legible
    const size = Math.max(240, Math.round(container.clientWidth) || 480);
    const drawn = DotMap.render(container, places, {
        width: size,
        height: size,
        pad: Math.round(size * 0.075),
        label: `Dot map of ${places.length} places in ${city.name}`
    });
    cityDots = drawn.dots;
    cityAway = new Set(drawn.away.map(({ place }) => place));
    raisedDot = null;
    pinnedPlace = null;
    moveDots(before);

    if (note) {
        const sentences = [`Every dot is a place on the list, drawn where it sits in ${city.name}.`];
        if (places.some(r => r.isHansFavorite)) sentences.push('Red dots are favorites.');
        drawn.away.forEach(({ place, km }) => {
            sentences.push(`${place.name} is about ${Math.round(km / 10) * 10} km away, so it is off this map.`);
        });
        note.textContent = sentences.join(' ');
    }
}

function centreOf(dot) {
    return { x: Number(dot.getAttribute('cx')), y: Number(dot.getAttribute('cy')) };
}

// Changing city, the same ink rearranges itself: each dot of the new city
// starts from the nearest dot of the city just left and travels to its own
// place, red from red where it can. Dots the new city has no use for fade
// where they stand; dots it has to add fade in once the rest have arrived.
function moveDots(before) {
    const svg = document.querySelector('#cityDotmap svg');
    if (!svg || before.length === 0 || prefersReducedMotion() || typeof svg.animate !== 'function') return;

    const travel = { duration: 700, easing: 'cubic-bezier(0.6, 0, 0.3, 1)' };
    const free = [...before];
    const takeNearest = (to, candidates) => {
        let nearest = null;
        candidates.forEach((spot) => {
            if (!nearest || Math.hypot(spot.x - to.x, spot.y - to.y) < Math.hypot(nearest.x - to.x, nearest.y - to.y)) nearest = spot;
        });
        if (nearest) free.splice(free.indexOf(nearest), 1);
        return nearest;
    };

    // Favorites choose first, so the red ink is still there for them
    const dots = [...cityDots.values()];
    const starts = new Map();
    dots.filter((dot) => dot.classList.contains('dot-favorite'))
        .forEach((dot) => starts.set(dot, takeNearest(centreOf(dot), free.filter((spot) => spot.red))));
    dots.forEach((dot) => {
        if (!starts.get(dot)) starts.set(dot, takeNearest(centreOf(dot), free));
    });

    dots.forEach((dot) => {
        const from = starts.get(dot);
        if (!from) {
            dot.animate([{ opacity: 0 }, { opacity: 0, offset: 0.55 }, { opacity: 1 }], travel);
            return;
        }
        const to = centreOf(dot);
        dot.animate([{ transform: `translate(${from.x - to.x}px, ${from.y - to.y}px)` }, { transform: 'translate(0, 0)' }], travel);
    });

    // What is left over was the old city's alone
    const firstDot = svg.querySelector('.dot');
    free.forEach((spot) => {
        const ghost = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
        ghost.setAttribute('class', spot.red ? 'dot-ghost is-favorite' : 'dot-ghost');
        ghost.setAttribute('cx', spot.x);
        ghost.setAttribute('cy', spot.y);
        ghost.setAttribute('r', dots[0]?.getAttribute('r') || 5);
        svg.insertBefore(ghost, firstDot);
        ghost.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 260, easing: 'ease-out', fill: 'forwards' })
            .finished.then(() => ghost.remove(), () => ghost.remove());
    });
}

// Dots sit on top of one another where a city is dense, so asking each dot
// whether it was the one hit names the wrong place. One handler for the
// whole map finds the dot whose centre is nearest the pointer instead.
function setupDotMapPointer() {
    const container = document.getElementById('cityDotmap');
    if (!container) return;

    // How far from a dot's edge still counts, in pixels
    const REACH = 10;
    const nearestPlace = (event) => {
        const svg = container.querySelector('svg');
        if (!svg) return null;
        const frame = svg.getBoundingClientRect();
        const scale = svg.viewBox.baseVal.width / frame.width;
        const x = (event.clientX - frame.left) * scale;
        const y = (event.clientY - frame.top) * scale;
        let found = null;
        cityDots.forEach((dot, place) => {
            // A dot the filter has faded is not on the list to be picked
            if (dot.classList.contains('is-dim')) return;
            const centre = centreOf(dot);
            const distance = Math.hypot(centre.x - x, centre.y - y);
            const limit = Number(dot.getAttribute('r')) + REACH * scale;
            if (distance <= limit && (!found || distance < found.distance)) found = { place, distance };
        });
        return found ? placeIndex.get(found.place) : null;
    };

    let pointedAt = null;
    container.addEventListener('pointermove', (event) => {
        const index = nearestPlace(event);
        container.classList.toggle('is-near-dot', index !== null);
        if (index === pointedAt) return;
        pointedAt = index;
        if (index === null) restoreHighlight();
        else highlightPlace(index, true);
    });
    container.addEventListener('pointerleave', () => {
        pointedAt = null;
        container.classList.remove('is-near-dot');
        restoreHighlight();
    });
    container.addEventListener('click', (event) => {
        const index = nearestPlace(event);
        if (index === null) return;
        pinnedPlace = index;
        pickedAt = { x: event.clientX, y: event.clientY };
        highlightPlace(index, true);
        const row = rowFor(index);
        if (!row) return;
        row.scrollIntoView({ block: 'center', behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
        row.querySelector('a')?.focus({ preventScroll: true });
    });
}

function prefersReducedMotion() {
    return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function rowFor(index) {
    return document.querySelector(`.food-card[data-place="${index}"]`);
}

// Light up a place's dot and its row together. One place is lit at a time,
// so a dot tapped on a phone stays lit until the next one.
function highlightPlace(index, on, { raise = false } = {}) {
    document.querySelectorAll('.food-card.is-active, .dotmap .dot.is-active')
        .forEach((lit) => lit.classList.remove('is-active'));
    // The last dot lifted goes back where it was, so favorites stay on top
    if (raisedDot) {
        raisedDot.dot.parentNode?.insertBefore(raisedDot.dot, raisedDot.next);
        raisedDot = null;
    }

    const place = citiesData[currentCity]?.restaurants[index];
    const dot = place && cityDots.get(place);
    if (on) {
        rowFor(index)?.classList.add('is-active');
        dot?.classList.add('is-active');
        // Dots overlap where a city is dense; the one asked about goes above
        // the other dots, though still under the scale bar and north mark
        const lastDot = raise && dot ? [...dot.parentNode.querySelectorAll('.dot')].pop() : null;
        if (lastDot && lastDot !== dot) {
            raisedDot = { dot, next: dot.nextSibling };
            lastDot.after(dot);
        }
    }
    const caption = document.getElementById('cityDotmapCaption');
    if (!caption) return;
    if (!on || !place) {
        caption.textContent = '';
        return;
    }
    // Places at one address share a dot's worth of map; name them all
    const here = dot ? centreOf(dot) : null;
    const stacked = here ? [...cityDots].filter(([other, otherDot]) => {
        const there = centreOf(otherDot);
        return other !== place && !otherDot.classList.contains('is-dim') && Math.hypot(there.x - here.x, there.y - here.y) < 1.5;
    }).map(([other]) => other.name) : [];
    caption.textContent = [place.name, ...stacked].join(' · ');
}

// Back to the place picked on the map, or to nothing lit
function restoreHighlight() {
    if (pinnedPlace !== null && rowFor(pinnedPlace)) highlightPlace(pinnedPlace, true);
    else highlightPlace(null, false);
}

// Pointing at (or tabbing to) a row lights up its dot
function setupListHover() {
    const grid = document.getElementById('foodGrid');
    if (!grid) return;
    const indexOf = (target) => {
        const row = target instanceof Element ? target.closest('.food-card') : null;
        return row ? Number(row.dataset.place) : null;
    };
    const handle = (on) => (event) => {
        const index = indexOf(event.target);
        if (index === null) return;
        if (on) highlightPlace(index, true, { raise: true });
        else restoreHighlight();
    };
    // Picking a dot scrolls its row into view, and other rows slide under a
    // pointer that has not moved. They are not being pointed at.
    const pointed = (on) => (event) => {
        if (pickedAt) {
            if (Math.hypot(event.clientX - pickedAt.x, event.clientY - pickedAt.y) < 2) return;
            pickedAt = null;
        }
        handle(on)(event);
    };
    grid.addEventListener('pointerover', pointed(true));
    grid.addEventListener('pointerout', pointed(false));
    grid.addEventListener('focusin', handle(true));
    grid.addEventListener('focusout', handle(false));
}

// Group rows under a heading: by cuisine family for the whole city, by
// kind inside one family.
function groupRestaurants(restaurants) {
    // A place filed under this city but far outside it goes last, on its own
    const away = restaurants.filter((r) => cityAway.has(r));
    const near = restaurants.filter((r) => !cityAway.has(r));
    const list = groupNearby(near);
    if (away.length === 0) return list;
    if (list.length === 1 && list[0].title === null) return [{ title: null, items: [...list[0].items, ...away] }];
    return [...list, { title: 'Out of town', items: away }];
}

function groupNearby(restaurants) {
    if (currentSubcategory !== 'all') return [{ title: null, items: restaurants }];

    const keyOf = currentMainCategory === 'all'
        ? (r) => r.mainCategory || 'Other'
        : (r) => cuisineLabel(r);
    const order = currentMainCategory === 'all' ? Object.keys(FOOD_CATEGORIES) : [];

    // A handful of places under almost as many headings reads worse than one
    // plain list with the cuisine beside each name. So does nearly a whole
    // city under one heading: "Asian" over a list of places in Tokyo.
    const kinds = new Set(restaurants.map(keyOf)).size;
    const sizes = restaurants.reduce((count, r) => count.set(keyOf(r), (count.get(keyOf(r)) || 0) + 1), new Map());
    const mostlyOneKind = Math.max(0, ...sizes.values()) / restaurants.length >= MOSTLY_ONE_KIND;
    if (currentMainCategory === 'all' && (restaurants.length / kinds < MIN_AVERAGE_GROUP || mostlyOneKind)) {
        const rank = (r) => { const i = order.indexOf(keyOf(r)); return i === -1 ? 99 : i; };
        return [{ title: null, items: [...restaurants].sort((a, b) => rank(a) - rank(b)) }];
    }

    const groups = new Map();
    restaurants.forEach((r) => {
        const key = keyOf(r);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(r);
    });

    const titles = [...groups.keys()].sort((a, b) => {
        const ia = order.indexOf(a);
        const ib = order.indexOf(b);
        if (ia !== -1 || ib !== -1) return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
        return groups.get(b).length - groups.get(a).length || a.localeCompare(b);
    });
    const list = titles.map((title) => ({ title, items: groups.get(title) }));

    // Inside one category, places with no finer label than the category go
    // last under "Other"; if that is all of them, the heading says nothing new
    const rest = list.find((group) => group.title === currentMainCategory);
    if (rest) {
        rest.title = list.length > 1 ? 'Other' : null;
        list.push(list.splice(list.indexOf(rest), 1)[0]);
    }
    return list;
}

// The cuisine is only worth showing when the heading or the filter doesn't already say it
function cuisineBeside(r, groupTitle) {
    const cuisine = cuisineLabel(r) || '';
    // The family most of the list shares goes without saying: "Asian" is not
    // worth printing beside nine places in Tokyo, only what the other two are
    const said = [groupTitle, currentMainCategory, currentSubcategory, commonFamily];
    return said.includes(cuisine) ? '' : cuisine;
}

function renderRow(r, index, groupTitle) {
    const mapsLink = mapsLinkFor(r);
    const name = escapeHtml(r.name);

    // Things worth knowing about a place, said in words
    const highlights = [];
    if (r.isHansFavorite) highlights.push('<span class="badge badge-favorite">A favorite</span>');
    if (r.michelinStars) {
        highlights.push(`<span class="badge badge-michelin">Michelin, ${r.michelinStars} star${r.michelinStars > 1 ? 's' : ''}</span>`);
    } else if (r.michelinBibGourmand) {
        highlights.push('<span class="badge badge-michelin">Michelin Bib Gourmand</span>');
    }
    if (r.onEaterList) highlights.push('<span class="badge badge-eater">Eater 38</span>');
    if (r.onInfatuationList) highlights.push('<span class="badge badge-infatuation">The Infatuation</span>');

    const dishes = r.dishes
        ? `<p class="food-card-dishes">${r.dishes.split(',').map(d => escapeHtml(d.trim())).join(', ')}</p>`
        : '';
    const details = [
        r.address ? `<span class="food-card-address">${escapeHtml(shortAddress(r.address))}</span>` : '',
        ...highlights
    ].filter(Boolean).join('');

    // Under a heading a name is the next level down; in a plain list it
    // comes straight after the page's question
    const level = groupTitle ? 'h3' : 'h2';

    return `
        <li class="food-card ${r.isHansFavorite ? 'is-favorite' : ''}"
            data-place="${index}"
            data-category="${escapeHtml(r.mainCategory || r.category || 'general')}"
            data-subcategory="${escapeHtml(r.subcategory || '')}"
            data-rating="${r.googleRating || 0}">
            <div class="food-card-body">
                <${level} class="food-card-name">${mapsLink
                    ? `<a href="${escapeHtml(mapsLink)}" target="_blank" rel="noopener">${name}</a>`
                    : name}</${level}>
                ${dishes}
                ${details ? `<p class="food-card-meta">${details}</p>` : ''}
            </div>
            <p class="food-card-category">${escapeHtml(cuisineBeside(r, groupTitle))}</p>
            <p class="food-card-rating">${r.googleRating ? r.googleRating.toFixed(1) : ''}</p>
        </li>`;
}

// Render the list
function renderCards() {
    const grid = document.getElementById('foodGrid');
    const stats = document.getElementById('foodStats');
    const cityData = citiesData[currentCity];
    const all = cityData?.restaurants || [];
    const restaurants = getFilteredRestaurants();
    const total = all.length;
    const hasRatings = restaurants.some(r => r.googleRating);

    // The rows are about to be redrawn; nothing stays picked across that
    pinnedPlace = null;
    highlightPlace(null, false);

    // One line under the filters: what the filter kept, and what the number means
    const sentences = [];
    if (currentMainCategory !== 'all') {
        const kind = currentSubcategory === 'all' ? currentMainCategory : `${currentMainCategory}, ${currentSubcategory}`;
        sentences.push(`${restaurants.length} of ${total} places: ${kind}.`);
    }
    if (hasRatings) sentences.push('The number on the right is the Google rating.');
    stats.textContent = sentences.join(' ');
    stats.hidden = sentences.length === 0;

    // Fade the dots the filter leaves out
    const shown = new Set(restaurants);
    cityDots.forEach((dot, place) => dot.classList.toggle('is-dim', !shown.has(place)));

    if (restaurants.length === 0) {
        grid.innerHTML = '<p class="food-empty">Nothing in this category here yet.</p>';
        return;
    }

    const families = restaurants.reduce((count, r) => count.set(r.mainCategory, (count.get(r.mainCategory) || 0) + 1), new Map());
    commonFamily = [...families].find(([, size]) => size > restaurants.length / 2)?.[0] || null;

    const groups = groupRestaurants(restaurants);
    // Columns nothing would fill give their width back to the names
    grid.classList.toggle('no-rating', !hasRatings);
    grid.classList.toggle('no-cuisine', !groups.some(({ title, items }) => items.some((r) => cuisineBeside(r, title))));

    grid.innerHTML = groups.map(({ title, items }) => `
        <section class="food-group">
            ${title ? `<h2 class="food-group-title">${escapeHtml(title)} <span class="count">${items.length}</span></h2>` : ''}
            <ul class="food-rows">
                ${items.map((r) => renderRow(r, placeIndex.get(r), title)).join('')}
            </ul>
        </section>
    `).join('');
}

// Restaurant data is text; escape it before it goes into HTML strings
function escapeHtml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

// Google Maps
const CITY_CENTERS = {
    'NYC': { lat: 40.7128, lng: -74.0060 },
    'New York': { lat: 40.7128, lng: -74.0060 },
    'Toronto': { lat: 43.6532, lng: -79.3832 },
    'Tokyo': { lat: 35.6762, lng: 139.6503 },
    'Paris': { lat: 48.8566, lng: 2.3522 },
    'Portland': { lat: 45.5155, lng: -122.6789 }
};
const DEFAULT_CITY_CENTER = CITY_CENTERS.NYC;

// The street map drawn in the site's two inks, on paper or on blueprint
const MAP_THEMES = {
    light: {
        blue: '#2336d8',
        red: '#cc3216',
        paper: '#fcfcfa',
        styles: [
            { elementType: 'geometry', stylers: [{ color: '#f3f4fb' }] },
            { elementType: 'labels.icon', stylers: [{ visibility: 'off' }] },
            { elementType: 'labels.text.fill', stylers: [{ color: '#566096' }] },
            { elementType: 'labels.text.stroke', stylers: [{ color: '#fcfcfa' }] },
            { featureType: 'poi', stylers: [{ visibility: 'off' }] },
            { featureType: 'transit', stylers: [{ visibility: 'off' }] },
            { featureType: 'road', elementType: 'geometry', stylers: [{ color: '#ffffff' }] },
            { featureType: 'road', elementType: 'geometry.stroke', stylers: [{ color: '#d3d8f4' }] },
            { featureType: 'road.highway', elementType: 'geometry', stylers: [{ color: '#dfe3f8' }] },
            { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#c5cdf6' }] },
            { featureType: 'landscape.natural', elementType: 'geometry', stylers: [{ color: '#eceefa' }] },
            { featureType: 'administrative', elementType: 'geometry.stroke', stylers: [{ color: '#b6bfee' }] }
        ]
    },
    dark: {
        blue: '#aab7ff',
        red: '#ff806a',
        paper: '#0d1344',
        styles: [
            { elementType: 'geometry', stylers: [{ color: '#121a58' }] },
            { elementType: 'labels.icon', stylers: [{ visibility: 'off' }] },
            { elementType: 'labels.text.fill', stylers: [{ color: '#a2aadc' }] },
            { elementType: 'labels.text.stroke', stylers: [{ color: '#0d1344' }] },
            { featureType: 'poi', stylers: [{ visibility: 'off' }] },
            { featureType: 'transit', stylers: [{ visibility: 'off' }] },
            { featureType: 'road', elementType: 'geometry', stylers: [{ color: '#1e2876' }] },
            { featureType: 'road', elementType: 'geometry.stroke', stylers: [{ color: '#2a3484' }] },
            { featureType: 'road.highway', elementType: 'geometry', stylers: [{ color: '#2a3690' }] },
            { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#080d33' }] },
            { featureType: 'landscape.natural', elementType: 'geometry', stylers: [{ color: '#141d5e' }] },
            { featureType: 'administrative', elementType: 'geometry.stroke', stylers: [{ color: '#3a46a0' }] }
        ]
    }
};

function mapTheme() {
    return MAP_THEMES[document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light'];
}

// Redraw the street map when the reader switches between light and dark
new MutationObserver(() => {
    if (!map) return;
    map.setOptions({ styles: mapTheme().styles });
    if (mapVisible) updateMap(getFilteredRestaurants());
}).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

// Map marker: a dot, like the ones on the dot map
function createMapDot(color) {
    const svg = `
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" width="20" height="20">
            <circle cx="10" cy="10" r="7" fill="${color}" stroke="${mapTheme().paper}" stroke-width="2"/>
        </svg>
    `;
    return {
        url: 'data:image/svg+xml;charset=UTF-8,' + encodeURIComponent(svg),
        scaledSize: new google.maps.Size(20, 20),
        anchor: new google.maps.Point(10, 10)
    };
}

// Known center for the city, else the average of its restaurants' coordinates
function getCityCenter(city) {
    if (!city) return DEFAULT_CITY_CENTER;
    if (CITY_CENTERS[city.name]) return CITY_CENTERS[city.name];
    const located = (city.restaurants || []).filter(r => r.lat && r.lng);
    if (located.length === 0) return DEFAULT_CITY_CENTER;
    return {
        lat: located.reduce((sum, r) => sum + r.lat, 0) / located.length,
        lng: located.reduce((sum, r) => sum + r.lng, 0) / located.length
    };
}

function initMap() {
    const mapElement = document.getElementById('map');
    if (!mapElement) {
        console.error('Map container not found');
        return;
    }

    const center = getCityCenter(citiesData[currentCity]);

    try {
        // Clears the line shown when the map was asked for before it loaded
        mapElement.textContent = '';
        map = new google.maps.Map(mapElement, {
            zoom: 12,
            center: center,
            styles: mapTheme().styles,
            mapTypeControl: false,
            streetViewControl: false,
            fullscreenControl: false
        });
    } catch (error) {
        console.error('Failed to initialize map:', error);
        mapElement.innerHTML = '<p class="map-unavailable">Map unavailable</p>';
        return;
    }
    // Already asked for: draw the places now rather than at the next filter
    if (mapVisible) updateMap(getFilteredRestaurants());
}

function updateMap(restaurants) {
    if (!map) return;

    // Clear markers
    markers.forEach(m => m.setMap(null));
    markers = [];

    const valid = restaurants.filter(r => r.lat && r.lng);

    if (valid.length === 0) {
        map.setCenter(getCityCenter(citiesData[currentCity]));
        map.setZoom(12);
        return;
    }

    const bounds = new google.maps.LatLngBounds();

    valid.forEach(r => {
        const position = { lat: r.lat, lng: r.lng };

        const marker = new google.maps.Marker({
            position,
            map,
            title: r.name,
            icon: createMapDot(r.isHansFavorite ? mapTheme().red : mapTheme().blue)
        });

        const cuisine = cuisineLabel(r);
        const infoWindow = new google.maps.InfoWindow({
            content: `
                <div style="padding: 4px 2px; max-width: 220px; font-family: 'Libre Franklin', system-ui, sans-serif; color: #141c52;">
                    <h3 style="margin: 0 0 2px; font-size: 15px; font-weight: 600;">${escapeHtml(r.name)}</h3>
                    ${cuisine ? `<p style="margin: 0 0 4px; font-size: 13px; color: #566096;">${escapeHtml(cuisine)}</p>` : ''}
                    <p style="margin: 0; font-size: 13px;">${escapeHtml(r.address)}</p>
                </div>
            `
        });

        marker.addListener('click', () => {
            markers.forEach(m => m.infoWindow?.close());
            infoWindow.open(map, marker);
        });

        marker.infoWindow = infoWindow;
        markers.push(marker);
        bounds.extend(position);
    });

    if (valid.length === 1) {
        map.setCenter(bounds.getCenter());
        map.setZoom(15);
    } else {
        map.fitBounds(bounds);
        google.maps.event.addListenerOnce(map, 'bounds_changed', () => {
            if (map.getZoom() > 16) map.setZoom(16);
        });
    }
}

// ============================================
// CSV DOWNLOAD
// ============================================

// Download restaurants as CSV
function downloadCSV() {
    const allRestaurants = citiesData.flatMap(city =>
        city.restaurants.map(r => ({ ...r, city: city.name }))
    );

    const headers = ['Name', 'City', 'Category', 'Subcategory', 'Address', 'Latitude', 'Longitude', 'Yelp Rating', 'Google Rating', 'Date Visited', 'Badges'];

    const rows = allRestaurants.map(r => {
        const badges = [];
        if (r.isHansFavorite) badges.push('Hans Favorite');
        if (r.onEaterList) badges.push('Eater 38');
        if (r.onInfatuationList) badges.push('Infatuation');

        return [
            `"${r.name}"`,
            r.city,
            r.mainCategory || r.legacyCategory || '',
            r.subcategory || '',
            `"${r.address || ''}"`,
            r.lat || '',
            r.lng || '',
            r.yelpRating || '',
            r.googleRating || '',
            r.dateVisited || '',
            `"${badges.join(', ')}"`
        ].join(',');
    });

    const csv = [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = 'hans-food-guide.csv';
    link.click();
}

// Initialize action buttons
document.addEventListener('DOMContentLoaded', () => {
    const downloadBtn = document.getElementById('downloadCSV');

    if (downloadBtn) {
        downloadBtn.addEventListener('click', downloadCSV);
    }
});
