// Gallery photos load natively. Each <img> lists its optimized sizes in
// srcset, so the browser picks one for the screen, loads it when the photo
// nears the viewport, and never touches the full-size original in src.
//
// This script covers the two cases plain markup can't: a photo written
// without a srcset gets one, and a photo whose optimized files are missing
// falls back to its original.

// Longest edge of each optimized size, in pixels
const PHOTO_EDGES = { small: 400, medium: 800, large: 1200 };

// How wide a photo is drawn: one, two or three columns of the page
const PHOTO_GRID_SIZES = '(max-width: 520px) 100vw, (max-width: 960px) 50vw, (max-width: 1248px) 33vw, 24rem';

// Each size is scaled to fit a square, so a portrait photo is narrower than
// a landscape one in the same folder; srcset has to state the real width.
function photoSrcset(filename, width, height) {
    const portrait = width > 0 && height > width;
    return Object.entries(PHOTO_EDGES)
        .map(([size, edge]) => `images/optimized/${size}/${filename} ${portrait ? Math.round(edge * width / height) : edge}w`)
        .join(', ');
}

function setUpPhoto(img) {
    const original = img.getAttribute('src');
    if (!original) return;

    const filename = original.split('/').pop();
    // A space or comma in the name can't be written in a srcset
    if (!img.hasAttribute('srcset') && !/[\s,]/.test(filename)) {
        const width = Number(img.getAttribute('width'));
        const height = Number(img.getAttribute('height'));
        img.setAttribute('sizes', PHOTO_GRID_SIZES);
        img.setAttribute('srcset', photoSrcset(filename, width, height));
    }

    const useOriginal = () => {
        img.removeAttribute('srcset');
        img.removeAttribute('sizes');
    };
    // A photo near the top can fail before this script runs
    if (img.complete && img.naturalWidth === 0) useOriginal();
    else img.addEventListener('error', useOriginal, { once: true });
}

if (typeof document !== 'undefined') {
    document.addEventListener('DOMContentLoaded', () => {
        document.querySelectorAll('.photo-item img').forEach(setUpPhoto);
    });
}

// scripts/sync-static.js writes the same srcset into photos.html
if (typeof module !== 'undefined' && module.exports) {
    module.exports = { photoSrcset, setUpPhoto, PHOTO_GRID_SIZES };
}
