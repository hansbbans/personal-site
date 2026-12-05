/**
 * @jest-environment jsdom
 */
// photo-loader.js: gallery photos load from srcset; the script fills in a
// missing srcset and falls back to the original when a file is missing.
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '../..');
const source = fs.readFileSync(path.join(root, 'js/photo-loader.js'), 'utf8');
const { photoSrcset, setUpPhoto, PHOTO_GRID_SIZES } = new Function(
  `${source}\nreturn { photoSrcset, setUpPhoto, PHOTO_GRID_SIZES };`
)();

const photo = (attrs) => {
  document.body.innerHTML = `<div class="photo-item"><img ${attrs} alt="Photo" loading="lazy"></div>`;
  return document.querySelector('img');
};

afterEach(() => {
  document.body.innerHTML = '';
});

describe('photoSrcset', () => {
  test('a landscape photo is as wide as the longest edge of each size', () => {
    expect(photoSrcset('a.jpg', 1200, 800)).toBe(
      'images/optimized/small/a.jpg 400w, images/optimized/medium/a.jpg 800w, images/optimized/large/a.jpg 1200w'
    );
  });

  test('a portrait photo is narrower, so its real width is stated', () => {
    expect(photoSrcset('a.jpg', 800, 1200)).toBe(
      'images/optimized/small/a.jpg 267w, images/optimized/medium/a.jpg 533w, images/optimized/large/a.jpg 800w'
    );
  });

  test('a photo with unknown dimensions is treated as landscape', () => {
    expect(photoSrcset('a.jpg', 0, 0)).toContain('images/optimized/small/a.jpg 400w');
  });
});

describe('setUpPhoto', () => {
  test('gives a photo written without a srcset its optimized sizes', () => {
    const img = photo('src="images/a.jpg" width="800" height="1200"');
    setUpPhoto(img);
    expect(img.getAttribute('srcset')).toBe(photoSrcset('a.jpg', 800, 1200));
    expect(img.getAttribute('sizes')).toBe(PHOTO_GRID_SIZES);
    expect(img.getAttribute('src')).toBe('images/a.jpg');
  });

  test('leaves a srcset that is already there alone', () => {
    const img = photo('src="images/a.jpg" srcset="images/optimized/small/a.jpg 400w" sizes="10rem"');
    setUpPhoto(img);
    expect(img.getAttribute('srcset')).toBe('images/optimized/small/a.jpg 400w');
    expect(img.getAttribute('sizes')).toBe('10rem');
  });

  test('falls back to the original when an optimized file is missing', () => {
    const img = photo('src="images/a.jpg" width="1200" height="800"');
    setUpPhoto(img);
    img.dispatchEvent(new Event('error'));
    expect(img.hasAttribute('srcset')).toBe(false);
    expect(img.hasAttribute('sizes')).toBe(false);
    expect(img.getAttribute('src')).toBe('images/a.jpg');
  });

  test('falls back at once when the photo had already failed', () => {
    const img = photo('src="images/a.jpg" srcset="images/optimized/small/a.jpg 400w"');
    Object.defineProperty(img, 'complete', { value: true });
    Object.defineProperty(img, 'naturalWidth', { value: 0 });
    setUpPhoto(img);
    expect(img.hasAttribute('srcset')).toBe(false);
  });

  test('skips the srcset for a file name it cannot be written with', () => {
    const img = photo('src="images/my photo, final.jpg"');
    setUpPhoto(img);
    expect(img.hasAttribute('srcset')).toBe(false);
  });
});

describe('the gallery page', () => {
  const html = fs.readFileSync(path.join(root, 'photos.html'), 'utf8');
  const tags = html.match(/<img src="images\/[^"/]+"[^>]*>/g);

  test('every photo already carries the srcset the script would give it', () => {
    expect(tags.length).toBeGreaterThan(0);
    for (const tag of tags) {
      const attr = (name) => tag.match(new RegExp(` ${name}="([^"]*)"`))[1];
      const filename = attr('src').split('/').pop();
      expect(attr('srcset')).toBe(photoSrcset(filename, Number(attr('width')), Number(attr('height'))));
      expect(attr('sizes')).toBe(PHOTO_GRID_SIZES);
      expect(attr('loading')).toBe('lazy');
    }
  });

  test('the admin tool writes the same attributes', () => {
    const adminSource = fs.readFileSync(path.join(root, 'js/admin-enhanced.js'), 'utf8');
    const PhotoAdminApp = new Function(
      `${adminSource.slice(0, adminSource.indexOf('// Global app instance'))}\nreturn PhotoAdminApp;`
    )();
    const admin = Object.create(PhotoAdminApp.prototype);
    for (const [width, height] of [['1200', '800'], ['800', '1200'], ['', '']]) {
      expect(admin.srcsetAttrs('images/a.jpg', { width, height })).toBe(
        ` srcset="${photoSrcset('a.jpg', Number(width), Number(height))}" sizes="${PHOTO_GRID_SIZES}"`
      );
    }
  });
});
