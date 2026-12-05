// Books Page Script
const GOOGLE_SHEETS_API_KEY = SITE_CONFIG.googleSheetsApiKey;
const BOOKS_SPREADSHEET_ID = SITE_CONFIG.spreadsheets.books;
const BooksCategoryFilterUtils = window.CategoryFilterUtils || {
    buildCategoryCounts(items, categorySelector) {
        const counts = {};

        items.forEach((item) => {
            const category = categorySelector(item);
            if (typeof category !== 'string') return;
            const trimmed = category.trim();
            if (!trimmed) return;
            counts[trimmed] = (counts[trimmed] || 0) + 1;
        });

        return Object.entries(counts).sort((a, b) => {
            if (b[1] !== a[1]) return b[1] - a[1];
            return a[0].localeCompare(b[0]);
        });
    },
    matchesCategory(category, selectedCategory) {
        if (selectedCategory === 'all') return true;
        if (typeof category !== 'string') return false;
        return category.trim().toLowerCase() === String(selectedCategory).trim().toLowerCase();
    }
};

// Board colors for books without a cover image: shades of the site's blue
const SPINE_COLORS = ['#2336d8', '#1c2bb0', '#3d4fe0', '#2a3cc4'];

// State
let currentCategory = 'all';
let booksData = [];
let activeBookIndex = null;

// A shelf holds as many books as the grid shows in a row (see books.css),
// so the detail panel opens right under the row that was picked
const NARROW_SHELF = window.matchMedia('(max-width: 900px)');
const booksPerShelf = () => (NARROW_SHELF.matches ? 5 : 10);

function hashStr(str) {
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
        hash = str.charCodeAt(i) + ((hash << 5) - hash);
    }
    return Math.abs(hash);
}

function getSpineColor(book) {
    return SPINE_COLORS[hashStr(book.title + book.author) % SPINE_COLORS.length];
}

// Initialize
document.addEventListener('DOMContentLoaded', () => {
    loadBooksData();
});

// Crossing the breakpoint changes how many books fit on a shelf
NARROW_SHELF.addEventListener('change', () => {
    if (booksData.length) renderBooks();
});

// Load data from Google Sheets
async function loadBooksData() {
    try {
        const dataUrl = `https://sheets.googleapis.com/v4/spreadsheets/${BOOKS_SPREADSHEET_ID}/values/Sheet1?key=${GOOGLE_SHEETS_API_KEY}`;
        const response = await fetch(dataUrl);
        const data = await response.json();
        // Sheets API errors (bad key, quota) come back as JSON with no values
        if (!response.ok || data.error) {
            throw new Error(data.error?.message || `HTTP ${response.status}`);
        }

        booksData = parseBookData(data.values);

        renderCategoryFilters();
        renderBooks();
        document.getElementById('booksToolbar').hidden = false;
    } catch (error) {
        console.error('Error loading books:', error);
        document.getElementById('booksGrid').innerHTML =
            '<p class="list-message">Unable to load books.</p>';
    } finally {
        // The shelf, or the reason there is none, takes the loading line's place
        document.getElementById('booksLoading')?.remove();
    }
}

function parseBookData(values) {
    if (!values || values.length < 2) return [];

    // Headers: Title, Author, Category, Rating, Status, Notes, Amazon Link
    const books = [];
    for (let i = 1; i < values.length; i++) {
        const row = values[i];
        if (!row[0]) continue;

        const amazonLink = row[6] || '';
        const asinMatch = amazonLink.match(/\/dp\/([A-Z0-9]+)/i);
        const isbn = asinMatch ? asinMatch[1] : null;

        books.push({
            title: row[0] || '',
            author: row[1] || '',
            category: row[2] || '',
            rating: row[3] ? parseFloat(row[3]) : null,
            status: row[4] || 'Read',
            notes: row[5] || '',
            amazonLink: amazonLink,
            isbn: isbn,
            coverUrl: isbn ? `https://images-na.ssl-images-amazon.com/images/P/${isbn}.01.LZZZZZZZ.jpg` : null
        });
    }
    return books;
}

// Render category filter pills
function renderCategoryFilters() {
    const container = document.getElementById('categoryFilters');
    const sorted = BooksCategoryFilterUtils.buildCategoryCounts(booksData, (book) => book.category);

    container.innerHTML = `
        <button class="category-pill active" data-category="all">
            All <span class="count">${booksData.length}</span>
        </button>
        ${sorted.map(([cat, count]) => `
            <button class="category-pill" data-category="${escapeAttr(cat)}">
                ${escapeHtml(cat)}
                <span class="count">${count}</span>
            </button>
        `).join('')}
    `;

    container.querySelectorAll('.category-pill').forEach(pill => {
        pill.addEventListener('click', () => {
            currentCategory = pill.dataset.category;
            container.querySelectorAll('.category-pill').forEach(p =>
                p.classList.toggle('active', p.dataset.category === currentCategory)
            );
            activeBookIndex = null;
            renderBooks();
        });
    });
}

function getFilteredBooks() {
    return booksData.filter((book) => BooksCategoryFilterUtils.matchesCategory(book.category, currentCategory));
}

// Main render — builds bookshelf rows
function renderBooks() {
    const grid = document.getElementById('booksGrid');
    const books = getFilteredBooks();
    const stats = document.getElementById('booksStats');

    // The filter row already counts everything; only say what a filter kept
    stats.textContent = currentCategory === 'all' ? '' : `${books.length} of ${booksData.length} books.`;
    stats.hidden = currentCategory === 'all';

    if (books.length === 0) {
        grid.innerHTML = `
            <p class="books-empty">No books in this category yet.</p>
        `;
        return;
    }

    activeBookIndex = null;

    // Split into shelf rows
    const perShelf = booksPerShelf();
    const shelves = [];
    for (let i = 0; i < books.length; i += perShelf) {
        shelves.push(books.slice(i, i + perShelf));
    }

    grid.innerHTML = `
        <div class="bookshelf-container">
            ${shelves.map((shelf, shelfIdx) => `
                <div class="shelf-section" data-shelf="${shelfIdx}">
                    <div class="shelf-row">
                        ${shelf.map((book, bookIdx) => {
                            const globalIdx = shelfIdx * perShelf + bookIdx;
                            const color = getSpineColor(book);
                            return `
                                <div class="book-cover-item"
                                     role="button"
                                     tabindex="0"
                                     aria-expanded="false"
                                     aria-controls="detail-shelf-${shelfIdx}"
                                     aria-label="${escapeAttr(book.title)} by ${escapeAttr(book.author)}"
                                     data-book-index="${globalIdx}"
                                     data-shelf="${shelfIdx}"
                                     title="${escapeAttr(book.title)} — ${escapeAttr(book.author)}">
                                    ${book.coverUrl ? `
                                    <div class="book-cover-face">
                                        <img src="${book.coverUrl}" alt="${escapeAttr(book.title)}" loading="lazy">
                                    </div>
                                    <div class="book-cover-fallback" style="display:none; background-color:${color};">
                                        <span class="book-cover-fallback-title">${escapeHtml(book.title)}</span>
                                        <span class="book-cover-fallback-author">${escapeHtml(book.author)}</span>
                                    </div>` : `
                                    <div class="book-cover-fallback" style="background-color:${color};">
                                        <span class="book-cover-fallback-title">${escapeHtml(book.title)}</span>
                                        <span class="book-cover-fallback-author">${escapeHtml(book.author)}</span>
                                    </div>`}
                                    ${book.rating && book.rating >= 4.5 ? '<div class="book-cover-star" title="Rated 4.5 or higher"></div>' : ''}
                                </div>
                            `;
                        }).join('')}
                    </div>
                    <div class="shelf-plank"></div>
                    <div class="book-detail-panel" id="detail-shelf-${shelfIdx}"></div>
                </div>
            `).join('')}
        </div>
    `;

    // A missing cover either fails to load or arrives as a 1x1 blank;
    // either way, show the title board instead.
    grid.querySelectorAll('.book-cover-face img').forEach((img) => {
        const showBoard = () => {
            img.closest('.book-cover-face').style.display = 'none';
            const fallback = img.closest('.book-cover-item').querySelector('.book-cover-fallback');
            if (fallback) fallback.style.display = 'flex';
        };
        const check = () => { if (img.naturalWidth < 20) showBoard(); };
        img.addEventListener('error', showBoard);
        img.addEventListener('load', check);
        if (img.complete && img.naturalWidth > 0) check();
    });

    // Attach click handlers
    grid.querySelectorAll('.book-cover-item').forEach(spine => {
        spine.addEventListener('click', () => {
            const bookIdx = parseInt(spine.dataset.bookIndex);
            const shelfIdx = parseInt(spine.dataset.shelf);
            handleSpineClick(bookIdx, shelfIdx, books);
            syncSpineExpanded();
        });
        spine.addEventListener('keydown', (e) => {
            if (e.key !== 'Enter' && e.key !== ' ') return;
            e.preventDefault();
            spine.click();
        });
    });
}

// scrollIntoView({block: 'nearest'}) ignores the sticky navbar, so opening a
// book after another panel collapsed could park the new panel under it.
function scrollPanelIntoView(panel) {
    const gap = 12;
    const navBottom = document.querySelector('.navbar')?.getBoundingClientRect().bottom || 0;
    const rect = panel.getBoundingClientRect();
    let delta = 0;
    if (rect.top < navBottom + gap) {
        delta = rect.top - navBottom - gap;
    } else if (rect.bottom > window.innerHeight - gap) {
        // Bring the bottom into view, but never push the top under the navbar
        delta = Math.min(rect.bottom - window.innerHeight + gap, rect.top - navBottom - gap);
    }
    if (delta) window.scrollBy({ top: delta, behavior: 'smooth' });
}

// Keep aria-expanded in step with the .active class on each cover
function syncSpineExpanded() {
    document.querySelectorAll('.book-cover-item').forEach((s) => {
        s.setAttribute('aria-expanded', s.classList.contains('active') ? 'true' : 'false');
    });
}

function handleSpineClick(bookIdx, shelfIdx, books) {
    const book = books[bookIdx];
    const panel = document.getElementById(`detail-shelf-${shelfIdx}`);
    const allPanels = document.querySelectorAll('.book-detail-panel');
    const allSpines = document.querySelectorAll('.book-cover-item');

    // Toggle off if same book clicked again
    if (activeBookIndex === bookIdx) {
        panel.classList.remove('visible');
        panel.innerHTML = '';
        allSpines.forEach(s => s.classList.remove('active'));
        activeBookIndex = null;
        return;
    }

    // Close all open panels and deactivate spines
    allPanels.forEach(p => { p.classList.remove('visible'); p.innerHTML = ''; });
    allSpines.forEach(s => s.classList.remove('active'));

    // Activate clicked spine
    const activeSpine = document.querySelector(`.book-cover-item[data-book-index="${bookIdx}"]`);
    if (activeSpine) activeSpine.classList.add('active');
    activeBookIndex = bookIdx;

    // Render and show detail panel
    panel.innerHTML = renderDetailPanel(book);
    panel.classList.add('visible');

    // Scroll so the panel is visible below the sticky navbar
    setTimeout(() => scrollPanelIntoView(panel), 50);

    // Close button
    panel.querySelector('.btn-close-detail').addEventListener('click', (e) => {
        e.stopPropagation();
        panel.classList.remove('visible');
        panel.innerHTML = '';
        if (activeSpine) {
            activeSpine.classList.remove('active');
            activeSpine.focus();
        }
        activeBookIndex = null;
        syncSpineExpanded();
    });
}

function renderDetailPanel(book) {
    const statusLower = (book.status || '').toLowerCase();
    const statusBadge = statusLower === 'reading'
        ? `<span class="book-card-status reading">Reading now</span>`
        : statusLower === 'to read'
            ? `<span class="book-card-status to-read">To read</span>`
            : '';
    const link = /^https?:\/\//i.test(book.amazonLink || '') ? book.amazonLink : '';

    return `
        <div class="book-detail-inner">
            <div class="book-detail-cover">
                ${book.coverUrl
                    ? `<img src="${escapeAttr(book.coverUrl)}" alt="" onerror="this.parentElement.innerHTML='<span class=\\'detail-cover-placeholder\\'></span>'">`
                    : `<span class="detail-cover-placeholder"></span>`
                }
            </div>
            <div class="book-detail-body">
                <h3 class="book-detail-title">${escapeHtml(book.title)}</h3>
                <p class="book-detail-author">by ${escapeHtml(book.author)}</p>
                <p class="book-detail-meta">
                    ${book.category ? `<span class="book-card-category">${escapeHtml(book.category)}</span>` : ''}
                    ${book.rating ? `<span class="book-card-rating">Rated ${book.rating} out of 5</span>` : ''}
                    ${statusBadge}
                </p>
                ${book.notes ? `<p class="book-detail-notes">${escapeHtml(book.notes)}</p>` : ''}
                <div class="book-detail-actions">
                    ${link ? `<a href="${escapeAttr(link)}" target="_blank" rel="noopener" class="btn-amazon">View on Amazon</a>` : ''}
                    <button class="btn-close-detail" type="button">Close</button>
                </div>
            </div>
        </div>
    `;
}

function escapeHtml(str) {
    if (!str) return '';
    return str
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function escapeAttr(str) {
    if (!str) return '';
    return str.replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
