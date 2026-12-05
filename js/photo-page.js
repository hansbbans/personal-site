// Two parts of photos.html are worked out from its photos and written into
// the page, so they are right on the first paint: the row of year buttons,
// and each photo's srcset. syncPhotoPage() rewrites both from the photos the
// page holds. The photo admin runs it on the page it saves, and
// scripts/sync-static.js runs it from the command line.
//
// In the browser this needs js/photo-loader.js loaded first.
const PhotoPage = (() => {
    const inNode = typeof module !== 'undefined' && module.exports;
    const loader = () => (inNode ? require('./photo-loader.js') : { photoSrcset, PHOTO_GRID_SIZES });

    // Swap what sits between an opening tag and its closing tag, keeping both
    function fill(html, opening, closing, lines, indent) {
        const escaped = closing.replace(/[/]/g, '\\/');
        const pattern = new RegExp(`(${opening})[\\s\\S]*?(\\n[ ]*${escaped})`);
        if (!pattern.test(html)) throw new Error(`Could not find ${opening}`);
        return html.replace(pattern, (match, open, close) => `${open}\n${lines.map((line) => indent + line).join('\n')}${close}`);
    }

    function syncPhotoPage(html) {
        const { photoSrcset, PHOTO_GRID_SIZES } = loader();

        const withSrcset = html.replace(/<img src="images\/([^"/]+)"[^>]*>/g, (tag, filename) => {
            const plain = tag.replace(/ (srcset|sizes)="[^"]*"/g, '');
            // A space or comma in the name can't be written in a srcset
            if (/[\s,]/.test(filename)) return plain;
            const size = (name) => Number(plain.match(new RegExp(` ${name}="(\\d+)"`))?.[1]);
            return `${plain.slice(0, -1)} srcset="${photoSrcset(filename, size('width'), size('height'))}" sizes="${PHOTO_GRID_SIZES}">`;
        });

        // A page from before the year buttons has nowhere to write them
        if (!/ id="photoYears"/.test(withSrcset)) return withSrcset;

        // The gallery, without the commented-out example block
        const years = [...withSrcset.replace(/<!--[\s\S]*?-->/g, '').matchAll(/<span class="photo-year">(\d{4})<\/span>/g)].map((m) => m[1]);
        const pill = (value, label, number, active) =>
            `<button type="button" class="category-pill${active ? ' active' : ''}" data-year="${value}" aria-pressed="${active}">${label} <span class="count">${number}</span></button>`;
        const pills = [
            pill('all', 'All', years.length, true),
            ...[...new Set(years)].sort((a, b) => b - a).map((year) => pill(year, year, years.filter((y) => y === year).length, false))
        ];
        return fill(withSrcset, '<div class="[^"]*" id="photoYears"[^>]*>', '</div>', pills, ' '.repeat(16));
    }

    return { fill, syncPhotoPage };
})();

if (typeof module !== 'undefined' && module.exports) {
    module.exports = PhotoPage;
}
