// Photos page: a row of years above the grid; pick one to see only that year
document.addEventListener('DOMContentLoaded', () => {
    const grid = document.querySelector('.photos-grid');
    const row = document.getElementById('photoYears');
    if (!grid || !row) return;

    const items = Array.from(grid.querySelectorAll('.photo-item')).map((item) => ({
        item,
        year: item.querySelector('.photo-year')?.textContent.trim() || ''
    }));
    const years = [...new Set(items.map((entry) => entry.year).filter(Boolean))]
        .sort((a, b) => Number(b) - Number(a));
    // One year of photos needs no filter
    if (years.length < 2) return;

    const makePill = (value, label, count) => {
        const pill = document.createElement('button');
        pill.type = 'button';
        pill.className = 'category-pill';
        pill.dataset.year = value;
        const number = document.createElement('span');
        number.className = 'count';
        number.textContent = count;
        pill.append(`${label} `, number);
        return pill;
    };

    let selected = 'all';
    const apply = () => {
        items.forEach(({ item, year }) => {
            item.classList.toggle('is-filtered-out', selected !== 'all' && year !== selected);
        });
        row.querySelectorAll('.category-pill').forEach((pill) => {
            const active = pill.dataset.year === selected;
            pill.classList.toggle('active', active);
            pill.setAttribute('aria-pressed', active ? 'true' : 'false');
        });
    };

    // The page is written with these same buttons, so redrawing moves nothing
    row.replaceChildren(
        makePill('all', 'All', items.length),
        ...years.map((year) => makePill(year, year, items.filter((entry) => entry.year === year).length))
    );
    row.addEventListener('click', (event) => {
        const pill = event.target instanceof Element ? event.target.closest('.category-pill') : null;
        if (!pill) return;
        selected = pill.dataset.year;
        apply();
    });
    apply();
});
