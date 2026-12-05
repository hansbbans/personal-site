// Behaviour added with the December 2026 redesign.
const { test, expect } = require('@playwright/test');

test.describe('Home page', () => {
  test('pointing at a city puts it in the question and links to its list', async ({ page }) => {
    await page.goto('/index.html');
    await page.waitForSelector('.city-multiple svg');
    await expect(page.locator('.city-multiple')).toHaveCount(12);
    await expect(page.locator('#foodQuestionCity')).toHaveText('NYC');

    const paris = page.locator('.city-multiple', { hasText: 'Paris' });
    await paris.focus();
    await expect(page.locator('#foodQuestionCity')).toHaveText('Paris');
    await expect(page.locator('#foodQuestion')).toHaveAttribute('href', 'food.html?city=Paris');
    await expect(paris).toHaveAttribute('href', 'food.html?city=Paris');
  });

  test('a city link opens the food page on that city', async ({ page }) => {
    await page.route(/maps\.googleapis\.com/, (route) => route.abort());
    await page.goto('/food.html?city=Mexico%20City');
    await page.waitForSelector('.food-card');
    await expect(page.locator('#cityHeading')).toHaveText('Mexico City');
    await expect(page.locator('.city-tab.active')).toContainText('Mexico City');
    await expect(page.locator('#cityCount')).toHaveText(String(await page.locator('.food-card').count()));
  });
});

test.describe('Pages hold still while their lists load', () => {
  const gear = [['Name', 'Category', 'Description', 'Badge', 'Amazon Link'],
    ...Array.from({ length: 12 }, (_, i) => [`Thing ${i}`, i % 2 ? 'Carry' : 'Desk', 'A note about it', '', ''])];
  const books = [['Title', 'Author', 'Category'],
    ...Array.from({ length: 23 }, (_, i) => [`Book ${i}`, `Author ${i}`, ['Fiction', 'Non-Fiction', 'Business', 'Theology'][i % 4]])];

  for (const path of ['/index.html', '/food.html', '/food.html?city=Tokyo', '/books.html', '/gear.html', '/photos.html']) {
    test(`${path} does not shift`, async ({ page, browserName }) => {
      test.skip(browserName !== 'chromium', 'Only Chromium reports layout shifts');
      await page.route(/maps\.googleapis\.com/, (route) => route.abort());
      // Data that arrives after the first paint, as it does for a real visitor
      const late = (body) => async (route) => {
        await new Promise((resolve) => setTimeout(resolve, 300));
        return body ? route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) }) : route.continue();
      };
      await page.route(/data\/food-data\.json/, late());
      await page.route(/sheets\.googleapis\.com/, (route) =>
        late({ values: path === '/gear.html' ? gear : books })(route));
      await page.addInitScript(() => {
        window.layoutShift = 0;
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) if (!entry.hadRecentInput) window.layoutShift += entry.value;
        }).observe({ type: 'layout-shift', buffered: true });
      });

      await page.goto(path);
      await page.waitForSelector(path.startsWith('/food') ? '.food-card'
        : { '/index.html': '.city-multiple svg', '/books.html': '.book-cover-item', '/gear.html': '.gear-category-item', '/photos.html': '.photo-item' }[path]);
      await page.waitForTimeout(500);
      // 0.1 is the most a page may shift and still count as steady; these should not move at all
      expect(await page.evaluate(() => window.layoutShift)).toBeLessThan(0.02);
    });
  }

  test('a link to one city shows that city before the list arrives', async ({ page }) => {
    await page.route(/maps\.googleapis\.com/, (route) => route.abort());
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    await page.route(/data\/food-data\.json/, async (route) => { await held; await route.continue(); });
    await page.goto('/food.html?city=tokyo');

    await expect(page.locator('#foodLoading')).toBeVisible();
    await expect(page.locator('#cityHeading')).toHaveText('Tokyo');
    await expect(page.locator('.city-tab.active')).toContainText('Tokyo');
    const count = await page.locator('#cityCount').textContent();

    release();
    await page.waitForSelector('.food-card');
    await expect(page.locator('#foodLoading')).toHaveCount(0);
    await expect(page.locator('#cityHeading')).toHaveText('Tokyo');
    await expect(page.locator('.food-card')).toHaveCount(Number(count));
  });
});

test.describe('Food page list and dot map', () => {
  test.beforeEach(async ({ page }) => {
    await page.route(/maps\.googleapis\.com/, (route) => route.abort());
  });

  test('every place with coordinates has a dot, and a row lights up its dot', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/food.html?city=Paris');
    await page.waitForSelector('.food-card');
    const rows = await page.locator('.food-card').count();
    await expect(page.locator('#cityDotmap circle.dot')).toHaveCount(rows);

    await page.locator('.food-card').nth(1).hover();
    await expect(page.locator('.food-card.is-active')).toHaveCount(1);
    await expect(page.locator('#cityDotmap circle.dot.is-active')).toHaveCount(1);
    const name = (await page.locator('.food-card').nth(1).locator('.food-card-name').textContent()).trim();
    await expect(page.locator('#cityDotmapCaption')).toHaveText(name);
  });

  test('a place far outside its city is left off the map and named in the note', async ({ page }) => {
    const near = (name, lat, lng) => ({ name, mainCategory: 'American', subcategory: 'Southern/BBQ', lat, lng, address: `${name} St` });
    await page.route(/data\/food-data\.json/, (route) => route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({ metadata: {}, categories: {}, cities: [{ name: 'NYC', restaurants: [
        near('One', 29.958, -90.062), near('Two', 29.945, -90.07), near('Three', 29.921, -90.102),
        near('Far Away Diner', 29.705, -95.57)
      ] }] })
    }));
    await page.goto('/food.html');
    await page.waitForSelector('.food-card');
    await expect(page.locator('.food-card')).toHaveCount(4);
    await expect(page.locator('#cityDotmap circle.dot')).toHaveCount(3);
    await expect(page.locator('#cityDotmapNote')).toContainText('Far Away Diner is about');
  });

  test('a short list is one plain list: no filters, no headings', async ({ page }) => {
    await page.goto('/food.html?city=Kyoto');
    await page.waitForSelector('.food-card');
    await expect(page.locator('#mainCategoryFilters')).toBeHidden();
    await expect(page.locator('.food-group-title')).toHaveCount(0);
    // With no heading to say it, each row carries its own cuisine
    await expect(page.locator('.food-card-category').first()).not.toBeEmpty();
  });

  test('the street map takes the dot map\'s place and gives it back', async ({ page }) => {
    await page.goto('/food.html');
    await page.waitForSelector('.food-card');
    const toggle = page.locator('#mapToggle');
    await expect(page.locator('.dotmap-frame')).toBeVisible();
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('#mapWrapper')).toBeVisible();
    await expect(page.locator('.dotmap-frame')).toBeHidden();
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('.dotmap-frame')).toBeVisible();
    await expect(page.locator('#mapWrapper')).toBeHidden();
  });

  test('on a phone the first restaurant is on the first screen', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/food.html');
    await page.waitForSelector('.food-card');
    const top = await page.locator('.food-card').first().evaluate((el) => el.getBoundingClientRect().top);
    expect(top).toBeLessThan(844);
  });
});

test.describe('Gear page', () => {
  const rows = [
    ['Name', 'Category', 'Description', 'Badge', 'Amazon Link'],
    ['Tee', 'Clothes', 'Soft', '', ''],
    ['Bag One', 'Carry', 'Both are great', 'Daily Driver', 'https://example.com/one'],
    ['Bag Two', 'Carry', 'Both are great', 'Daily Driver', 'https://example.com/two'],
    ['Bottle', 'Carry', 'Easy to clean', '', '']
  ];

  test('the most recommended category leads, and a shared note is printed once', async ({ page }) => {
    await page.route(/sheets\.googleapis\.com/, (route) =>
      route.fulfill({ contentType: 'application/json', body: JSON.stringify({ values: rows }) }));
    await page.goto('/gear.html');
    await page.waitForSelector('.gear-category-item');
    await expect(page.locator('.gear-category-title').first()).toContainText('Carry');
    const carry = page.locator('.gear-category-group').first();
    await expect(carry.locator('.gear-category-item')).toHaveCount(3);
    await expect(carry.locator('.gear-item-description')).toHaveText(['Both are great', 'Easy to clean']);
    await expect(carry.locator('.gear-item-badge')).toHaveText(['Daily Driver', 'Daily Driver']);
  });
});

test.describe('Books page shelves', () => {
  const books = Array.from({ length: 23 }, (_, i) => [`Book ${i}`, `Author ${i}`, 'Fiction', '', 'Read', '', '']);
  const stub = (page) => page.route(/sheets\.googleapis\.com/, (route) =>
    route.fulfill({ contentType: 'application/json', body: JSON.stringify({ values: [['Title', 'Author', 'Category'], ...books] }) }));

  for (const [width, perShelf] of [[1280, 10], [390, 5]]) {
    test(`a shelf holds ${perShelf} books at ${width}px and the details open under the picked row`, async ({ page }) => {
      await stub(page);
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/books.html');
      await page.waitForSelector('.book-cover-item');
      await expect(page.locator('.shelf-section').first().locator('.book-cover-item')).toHaveCount(perShelf);

      const cover = page.locator('.book-cover-item').nth(perShelf + 1);
      await cover.click();
      const panel = page.locator('.book-detail-panel.visible');
      await expect(panel).toHaveCount(1);
      await expect(panel).toContainText(`Book ${perShelf + 1}`);
      // The panel sits directly below the row the cover is in
      const gap = await page.evaluate((index) => {
        const picked = document.querySelectorAll('.book-cover-item')[index].getBoundingClientRect();
        const opened = document.querySelector('.book-detail-panel.visible').getBoundingClientRect();
        return opened.top - picked.bottom;
      }, perShelf + 1);
      expect(gap).toBeGreaterThanOrEqual(0);
      expect(gap).toBeLessThan(80);
    });
  }
});

test.describe('Photos page', () => {
  test('the enlarged photo says where and when it was taken', async ({ page }) => {
    await page.goto('/photos.html');
    const placed = page.locator('.photo-item', { has: page.locator('.photo-location:not(.photo-location-unknown)') }).first();
    const place = (await placed.locator('.photo-location').textContent()).trim();
    const year = (await placed.locator('.photo-year').textContent()).trim();
    await placed.click();
    await expect(page.locator('#lightbox')).toHaveClass(/active/);
    await expect(page.locator('#lightbox-caption')).toHaveText(`${place}, ${year}`);
  });

  test('a photo with no known place shows only its year', async ({ page }) => {
    await page.goto('/photos.html');
    const unplaced = page.locator('.photo-item', { has: page.locator('.photo-location-unknown') }).first();
    const year = (await unplaced.locator('.photo-year').textContent()).trim();
    await unplaced.scrollIntoViewIfNeeded();
    await unplaced.click();
    await expect(page.locator('#lightbox')).toHaveClass(/active/);
    await expect(page.locator('#lightbox-caption')).toHaveText(year);
  });

  test('picking a year shows only that year, in the grid and in the viewer', async ({ page }) => {
    await page.goto('/photos.html');
    await page.waitForSelector('#photoYears .category-pill');
    const pill = page.locator('#photoYears .category-pill').nth(1);
    const year = await pill.getAttribute('data-year');
    const count = Number((await pill.locator('.count').textContent()).trim());
    await pill.click();
    await expect(pill).toHaveAttribute('aria-pressed', 'true');

    const shown = page.locator('.photo-item:not(.is-filtered-out)');
    await expect(shown).toHaveCount(count);
    await expect(shown.locator('.photo-year')).toHaveText(Array(count).fill(year));

    await shown.first().click();
    await expect(page.locator('.lightbox-counter')).toHaveText(`1 / ${count}`);
    await page.keyboard.press('Escape');

    await page.locator('#photoYears .category-pill').first().click();
    await expect(page.locator('.photo-item.is-filtered-out')).toHaveCount(0);
  });

  test('the full-size originals are never downloaded, in the grid or enlarged', async ({ page }) => {
    const originals = [];
    page.on('request', (req) => { if (/\/images\/[^/]+$/.test(new URL(req.url()).pathname)) originals.push(req.url()); });
    await page.goto('/photos.html');
    const images = page.locator('.photo-item img');
    for (let i = 0; i < await images.count(); i++) await images.nth(i).scrollIntoViewIfNeeded();

    await page.locator('.photo-item').first().click();
    await expect(page.locator('#lightbox-img')).toHaveAttribute('src', /optimized\/xlarge/);
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('.lightbox-counter')).toHaveText(/^2 \//);
    await expect(page.locator('#lightbox-img')).toHaveAttribute('src', /optimized\/xlarge/);
    expect(originals).toEqual([]);
  });

  test('an enlarged photo holds its size while the sharp file loads', async ({ page }) => {
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    await page.route(/optimized\/xlarge\//, async (route) => { await held; await route.continue(); });
    await page.goto('/photos.html');
    const first = page.locator('.photo-item img').first();
    await expect.poll(() => first.evaluate((img) => img.naturalWidth)).toBeGreaterThan(0);
    await first.click();

    const viewer = page.locator('#lightbox-img');
    await expect(viewer).toHaveAttribute('src', /optimized\/(small|medium|large)\//);
    const before = await viewer.boundingBox();
    expect(before.width).toBeGreaterThan(page.viewportSize().width * 0.5);

    release();
    await expect(viewer).toHaveAttribute('src', /optimized\/xlarge/);
    const after = await viewer.boundingBox();
    expect(after).toEqual(before);
  });

  test('photos run newest first', async ({ page }) => {
    await page.goto('/photos.html');
    const years = (await page.locator('.photo-item .photo-year').allTextContents()).map(Number);
    expect(years).toEqual([...years].sort((a, b) => b - a));
  });
});

test.describe('Not-found page', () => {
  test('works from any depth: styles load and links point at the site root', async ({ page }) => {
    const missing = [];
    page.on('response', (res) => { if (res.status() === 404 && !res.url().endsWith('/deep/missing/page')) missing.push(res.url()); });
    // http-server serves 404.html for unknown paths, as the host does
    await page.goto('/deep/missing/page');
    await expect(page.locator('h1')).toHaveText('Where did that page go?');
    await expect(page.locator('.questions-small a')).toHaveCount(6);
    await expect(page.locator('.questions-small a').first()).toHaveAttribute('href', '/food.html');
    const font = await page.locator('h1').evaluate((el) => getComputedStyle(el).fontStyle);
    expect(font).toBe('italic');
    expect(missing).toEqual([]);
  });
});
