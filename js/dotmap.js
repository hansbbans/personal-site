// Dot maps: a set of places drawn as dots where they sit, from nothing but
// their coordinates. No tiles and no network; the pattern of dots is the map.
const DotMap = (() => {
    const SVG_NS = 'http://www.w3.org/2000/svg';
    const KM_PER_DEGREE = 111.32;
    // Round lengths a scale bar may show, in km
    const SCALE_STEPS = [0.1, 0.25, 0.5, 1, 2, 5, 10, 20, 50, 100, 200];

    // A place filed under a city but far outside it would shrink the whole
    // city to a speck. Anything this far from the middle of the pack is left
    // off the map and handed back to the caller instead.
    const AWAY_KM = 75;

    function located(places) {
        return places.filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng));
    }

    function median(values) {
        const sorted = [...values].sort((a, b) => a - b);
        const mid = Math.floor(sorted.length / 2);
        return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
    }

    // Splits places into the ones in the city and the ones too far away to draw
    function sift(places) {
        const points = located(places);
        if (points.length < 3) return { near: points, away: [] };

        const lat = median(points.map((p) => p.lat));
        const lng = median(points.map((p) => p.lng));
        const squeeze = Math.cos(lat * Math.PI / 180);
        const near = [];
        const away = [];
        points.forEach((place) => {
            const km = Math.hypot((place.lat - lat) * KM_PER_DEGREE, (place.lng - lng) * squeeze * KM_PER_DEGREE);
            if (km > AWAY_KM) away.push({ place, km });
            else near.push(place);
        });
        return { near, away };
    }

    // North-up projection that keeps distances true at the middle latitude.
    // Returns pixel positions and how many km one pixel covers.
    function project(places, width, height, pad) {
        const points = located(places);
        if (points.length === 0) return { points: [], kmPerPixel: 0 };

        const lats = points.map((p) => p.lat);
        const lngs = points.map((p) => p.lng);
        const midLat = (Math.min(...lats) + Math.max(...lats)) / 2;
        const midLng = (Math.min(...lngs) + Math.max(...lngs)) / 2;
        const squeeze = Math.cos(midLat * Math.PI / 180);

        // A single place, or several at one address, still needs some extent
        const minSpan = 0.006;
        const spanX = Math.max((Math.max(...lngs) - Math.min(...lngs)) * squeeze, minSpan);
        const spanY = Math.max(Math.max(...lats) - Math.min(...lats), minSpan);
        const scale = Math.min((width - 2 * pad) / spanX, (height - 2 * pad) / spanY);

        return {
            points: points.map((place) => ({
                place,
                x: width / 2 + (place.lng - midLng) * squeeze * scale,
                y: height / 2 - (place.lat - midLat) * scale
            })),
            kmPerPixel: KM_PER_DEGREE / scale
        };
    }

    function el(name, attrs, text) {
        const node = document.createElementNS(SVG_NS, name);
        Object.entries(attrs || {}).forEach(([key, value]) => node.setAttribute(key, value));
        if (text !== undefined) node.textContent = text;
        return node;
    }

    function formatKm(km) {
        return km < 1 ? `${Math.round(km * 1000)} m` : `${km} km`;
    }

    function drawScaleBar(svg, kmPerPixel, width, height) {
        const maxPixels = width * 0.3;
        const km = [...SCALE_STEPS].reverse().find((step) => step / kmPerPixel <= maxPixels);
        if (!km) return;
        const length = km / kmPerPixel;
        const x = 16;
        const y = height - 16;
        const group = el('g', { class: 'dotmap-scale' });
        group.appendChild(el('path', { d: `M${x} ${y - 5}V${y}H${x + length}V${y - 5}` }));
        group.appendChild(el('text', { x: x + length + 8, y: y }, formatKm(km)));
        svg.appendChild(group);
    }

    function drawNorth(svg, width) {
        const x = width - 22;
        const group = el('g', { class: 'dotmap-north' });
        group.appendChild(el('path', { d: `M${x} 40V20M${x - 4} 26l4-6 4 6` }));
        group.appendChild(el('text', { x, y: 54, 'text-anchor': 'middle' }, 'N'));
        svg.appendChild(group);
    }

    // Draws `places` into `container`. Returns the dots keyed by place, so
    // callers can highlight a dot from a list row and the other way round,
    // plus any places that were too far away to draw.
    function render(container, places, options = {}) {
        const {
            width = 480,
            height = 480,
            pad = 36,
            radius = 5,
            furniture = true,   // scale bar and north mark
            label = ''
        } = options;

        const svg = el('svg', {
            viewBox: `0 0 ${width} ${height}`,
            class: 'dotmap-svg',
            role: 'img',
            'aria-label': label
        });
        const { near, away } = sift(places);
        const { points, kmPerPixel } = project(near, width, height, pad);

        // Favorites last, so they sit on top of their neighbours
        const ordered = [...points].sort((a, b) => Number(!!a.place.isHansFavorite) - Number(!!b.place.isHansFavorite));
        const dots = new Map();
        ordered.forEach(({ place, x, y }) => {
            const dot = el('circle', {
                class: place.isHansFavorite ? 'dot dot-favorite' : 'dot',
                cx: x.toFixed(1),
                cy: y.toFixed(1),
                r: radius
            });
            if (furniture) dot.appendChild(el('title', {}, place.name));
            svg.appendChild(dot);
            dots.set(place, dot);
        });

        if (furniture && points.length > 1) {
            drawScaleBar(svg, kmPerPixel, width, height);
            drawNorth(svg, width);
        }

        container.replaceChildren(svg);
        return { svg, dots, away };
    }

    return { render, project, sift };
})();

if (typeof module !== 'undefined' && module.exports) {
    module.exports = DotMap;
}
