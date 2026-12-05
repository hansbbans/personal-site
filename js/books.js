// Books page: every book as its cover, with the title and author underneath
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

// State
let currentCategory = 'all';
let booksData = [];

// Initialize
document.addEventListener('DOMContentLoaded', () => {
    loadBooksData();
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
    } catch (error) {
        console.error('Error loading books:', error);
        showMessage('The list didn’t load. Reload the page to try again.');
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

// What stands in for the list when there is nothing to show
function showMessage(text) {
    const list = document.getElementById('booksGrid');
    list.hidden = true;
    list.insertAdjacentHTML('afterend', `<p class="list-message">${escapeHtml(text)}</p>`);
}

// One button per category, with how many books it holds
function renderCategoryFilters() {
    const container = document.getElementById('categoryFilters');
    const sorted = BooksCategoryFilterUtils.buildCategoryCounts(booksData, (book) => book.category);
    const pill = (value, label, count) => `
        <button type="button" class="category-pill" data-category="${escapeHtml(value)}">
            ${escapeHtml(label)} <span class="count">${count}</span>
        </button>`;

    container.innerHTML = pill('all', 'All', booksData.length) + sorted.map(([cat, count]) => pill(cat, cat, count)).join('');
    // One category needs no filter
    container.hidden = sorted.length < 2;

    const mark = () => container.querySelectorAll('.category-pill').forEach((p) => {
        const active = p.dataset.category === currentCategory;
        p.classList.toggle('active', active);
        p.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    container.addEventListener('click', (event) => {
        const picked = event.target instanceof Element ? event.target.closest('.category-pill') : null;
        if (!picked) return;
        currentCategory = picked.dataset.category;
        mark();
        renderBooks();
    });
    mark();
}

function getFilteredBooks() {
    return booksData.filter((book) => BooksCategoryFilterUtils.matchesCategory(book.category, currentCategory));
}

function renderBook(book) {
    const link = /^https?:\/\//i.test(book.amazonLink || '') ? escapeHtml(book.amazonLink) : '';
    const title = escapeHtml(book.title);
    const author = escapeHtml(book.author);
    const status = (book.status || '').toLowerCase();
    const statusLine = status === 'reading' ? 'Reading now' : status === 'to read' ? 'Up next' : '';

    // The title set on a blue board, for a book with no cover image
    const picture = `
        ${book.coverUrl ? `<img src="${escapeHtml(book.coverUrl)}" alt="" loading="lazy">` : ''}
        <span class="book-board"${book.coverUrl ? ' hidden' : ''}>
            <span class="book-board-title">${title}</span>
            <span class="book-board-author">${author}</span>
        </span>`;

    return `
        <li class="book${book.rating >= 4.5 ? ' is-favorite' : ''}">
            ${link
                // The title below is the link a keyboard or screen reader uses; the cover repeats it for pointers
                ? `<a class="book-cover" href="${link}" target="_blank" rel="noopener" tabindex="-1" aria-hidden="true">${picture}</a>`
                : `<span class="book-cover">${picture}</span>`}
            <h2 class="book-title">${link ? `<a href="${link}" target="_blank" rel="noopener">${title}</a>` : title}</h2>
            <p class="book-author">${author}</p>
            ${statusLine ? `<p class="book-status">${statusLine}</p>` : ''}
            ${book.notes ? `<p class="book-notes">${escapeHtml(book.notes)}</p>` : ''}
        </li>`;
}

function renderBooks() {
    const list = document.getElementById('booksGrid');
    const books = getFilteredBooks();
    if (books.length === 0) {
        showMessage('No books yet.');
        return;
    }

    list.innerHTML = books.map(renderBook).join('');
    list.hidden = false;

    // Amazon answers a missing cover with a 1x1 blank and an unreleased one
    // with a square placeholder. A real cover is taller than it is wide;
    // anything else gets the title board.
    list.querySelectorAll('.book-cover img').forEach((img) => {
        const showBoard = () => {
            img.hidden = true;
            img.nextElementSibling.hidden = false;
        };
        const check = () => {
            if (img.naturalWidth < 20 || img.naturalWidth >= img.naturalHeight) showBoard();
        };
        img.addEventListener('error', showBoard);
        img.addEventListener('load', check);
        if (img.complete) check();
    });
}

function escapeHtml(str) {
    if (!str) return '';
    return str
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}
