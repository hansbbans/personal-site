/**
 * @jest-environment jsdom
 */
const fs = require('fs');
const path = require('path');
const { TextDecoder } = require('util');

// jsdom does not expose TextDecoder; browsers do.
global.TextDecoder = global.TextDecoder || TextDecoder;
// admin-enhanced.html loads js/photo-page.js ahead of the admin script
global.PhotoPage = require('../../js/photo-page.js');

const root = path.join(__dirname, '../..');
const photosHtml = fs.readFileSync(path.join(root, 'photos.html'), 'utf8');

const loadAdminClass = () => {
  const src = fs.readFileSync(path.join(root, 'js/admin-enhanced.js'), 'utf8');
  const classSrc = src.slice(0, src.indexOf('// Global app instance'));
  return new Function(`${classSrc}\nreturn PhotoAdminApp;`)();
};

const makeApp = () => {
  const PhotoAdminApp = loadAdminClass();
  const app = Object.create(PhotoAdminApp.prototype);
  app.config = { repoOwner: 'owner', repoName: 'repo', githubToken: 't' };
  app.deletedPhotos = new Set();
  app.changes = new Map();
  return app;
};

const realPhotoCount = (html) =>
  (html.replace(/<!--[\s\S]*?-->/g, '').match(/<div class="photo-item"/g) || []).length;

describe('PhotoAdminApp photos.html round trip', () => {
  test('parses every photo, including ones with an unknown location, and skips commented-out templates', () => {
    const app = makeApp();
    const photos = app.parsePhotosFromHtml(photosHtml);
    expect(photos).toHaveLength(realPhotoCount(photosHtml));
    expect(photos.map((p) => p.src)).not.toContain('images/your-photo-name.jpg');
  });

  test('committed HTML keeps all photos, relative image paths and the unknown-location class', () => {
    const app = makeApp();
    app.photos = app.parsePhotosFromHtml(photosHtml);
    app.originalPhotosHtml = photosHtml;
    const html = app.generatePreviewHtml();

    expect(realPhotoCount(html)).toBe(realPhotoCount(photosHtml));
    expect(html).not.toContain('raw.githubusercontent.com');
    expect((html.match(/photo-location-unknown/g) || []).length)
      .toBe((photosHtml.match(/photo-location-unknown/g) || []).length);
  });

  test('committed HTML keeps image width/height attributes', () => {
    const app = makeApp();
    app.photos = app.parsePhotosFromHtml(photosHtml);
    app.originalPhotosHtml = photosHtml;
    const html = app.generatePreviewHtml();
    const dims = (h) => [...h.replace(/<!--[\s\S]*?-->/g, '').matchAll(/<img [^>]*width="(\d+)" height="(\d+)"/g)].map((m) => m[0].match(/src="[^"]+"|width="\d+"|height="\d+"/g).join(' '));
    expect(dims(html)).toEqual(dims(photosHtml));
  });

  test('editing an unknown location drops the unknown-location class for that photo', () => {
    const app = makeApp();
    app.photos = app.parsePhotosFromHtml(photosHtml);
    app.originalPhotosHtml = photosHtml;
    const unknown = app.photos.find((p) => p.locationUnknown);
    unknown.location = 'Kraków';
    const html = app.generatePreviewHtml();
    expect(html).toContain('<span class="photo-location">Kraków</span>');
  });

  test('tag and description edits are written and read back', () => {
    const app = makeApp();
    app.photos = app.parsePhotosFromHtml(photosHtml);
    app.originalPhotosHtml = photosHtml;
    Object.assign(app.photos[0], { tags: ['travel', 'night'], description: 'Late set "after hours" <live>' });
    const html = app.generatePreviewHtml();
    const reparsed = app.parsePhotosFromHtml(html);
    expect(reparsed[0].tags).toEqual(['travel', 'night']);
    expect(reparsed[0].description).toBe('Late set "after hours" <live>');
    expect(reparsed).toHaveLength(app.photos.length);
  });

  test('special characters in location and alt survive repeated commits unchanged', () => {
    const app = makeApp();
    app.photos = app.parsePhotosFromHtml(photosHtml);
    app.originalPhotosHtml = photosHtml;
    Object.assign(app.photos[0], { location: 'Rock & Roll "Hall" <of> Fame', alt: 'A "quoted" alt & more' });
    const first = app.generatePreviewHtml();
    const again = makeApp();
    again.photos = again.parsePhotosFromHtml(first);
    again.originalPhotosHtml = first;
    expect(again.photos[0].location).toBe('Rock & Roll "Hall" <of> Fame');
    expect(again.photos[0].alt).toBe('A "quoted" alt & more');
    expect(again.generatePreviewHtml()).toBe(first);
  });

  test('a saved page keeps every srcset and the same year buttons', () => {
    const app = makeApp();
    app.photos = app.parsePhotosFromHtml(photosHtml);
    app.originalPhotosHtml = photosHtml;
    const html = app.generatePreviewHtml();
    const written = (h) => h.replace(/<!--[\s\S]*?-->/g, '').match(/<img src="images\/[^>]*>|<button type="button" class="category-pill[^>]*>.*?<\/button>/g);
    expect(written(html)).toEqual(written(photosHtml));
    expect(written(html).length).toBeGreaterThan(app.photos.length);
  });

  test('deleting the only photo from a year takes that year\'s button away', () => {
    const app = makeApp();
    app.photos = app.parsePhotosFromHtml(photosHtml);
    app.originalPhotosHtml = photosHtml;
    const years = app.photos.map((p) => p.year);
    const loneYear = years.find((year) => years.filter((y) => y === year).length === 1);
    expect(loneYear).toBeTruthy();
    app.deletedPhotos.add(app.photos.find((p) => p.year === loneYear).id);

    const html = app.generatePreviewHtml();
    expect(photosHtml).toContain(`data-year="${loneYear}"`);
    expect(html).not.toContain(`data-year="${loneYear}"`);
    expect(html).toContain(`data-year="all" aria-pressed="true">All <span class="count">${app.photos.length - 1}</span>`);
  });

  test('an added photo is written with its srcset and counted under its year', async () => {
    const app = makeApp();
    let saved;
    global.fetch = jest.fn(async (url, options) => {
      if (options?.method === 'PUT') saved = Buffer.from(JSON.parse(options.body).content, 'base64').toString('utf8');
      return { ok: true, json: async () => ({ sha: 'abc', content: Buffer.from(photosHtml, 'utf8').toString('base64') }) };
    });
    await app.addPhotosToHtml([{ uploadedPath: 'images/new_one.jpg', alt: 'New', location: 'Lisbon', year: '1999', width: 800, height: 1200 }]);

    expect(saved).toContain('<img src="images/new_one.jpg" alt="New" width="800" height="1200" loading="lazy" srcset="images/optimized/small/new_one.jpg 267w,');
    expect(saved).toContain('data-year="1999" aria-pressed="false">1999 <span class="count">1</span>');
    expect(PhotoPage.syncPhotoPage(saved) === saved).toBe(true);
  });

  test('a page with nowhere to write the year buttons is still saved', () => {
    const app = makeApp();
    const older = photosHtml.replace(' id="photoYears"', '');
    app.photos = app.parsePhotosFromHtml(older);
    app.originalPhotosHtml = older;
    expect(realPhotoCount(app.generatePreviewHtml())).toBe(realPhotoCount(older));
  });

  test('decodes GitHub base64 content as UTF-8', () => {
    const app = makeApp();
    const b64 = Buffer.from(photosHtml, 'utf8').toString('base64').replace(/(.{60})/g, '$1\n');
    expect(app.decodeGitHubContent(b64)).toBe(photosHtml);
  });
});

describe('PhotoAdminApp upload naming', () => {
  test('optimized uploads are saved with a .jpg extension', async () => {
    const app = makeApp();
    global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({}) }));
    await app.uploadToGitHub({ filename: 'shot.PNG', dataUrl: 'data:image/png;base64,AAAA', optimizedDataUrl: 'BBBB' });
    expect(global.fetch.mock.calls[0][0]).toMatch(/\.jpg$/);
  });

  test('unoptimized uploads keep their original extension', async () => {
    const app = makeApp();
    global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({}) }));
    await app.uploadToGitHub({ filename: 'shot.PNG', dataUrl: 'data:image/png;base64,AAAA' });
    expect(global.fetch.mock.calls[0][0]).toMatch(/\.png$/);
  });
});
