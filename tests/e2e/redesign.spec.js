// Behaviour added with the December 2026 redesign.
const { test, expect } = require('@playwright/test');

// Whether the browser under test puts a reloaded page back where it was at
// all, asked of a page that is tall from the start. The Firefox the test tool
// drives does not, so tests about keeping one's place have nothing to check there.
async function putsReloadedPageBack(page) {
  await page.goto('/photos.html');
  await page.evaluate(() => window.scrollTo(0, 700));
  await page.waitForTimeout(400);
  await page.reload();
  return expect.poll(() => page.evaluate(() => window.scrollY), { timeout: 3000 }).toBeGreaterThan(600).then(() => true, () => false);
}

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
        : { '/index.html': '.city-multiple svg', '/books.html': '.book', '/gear.html': '.gear-category-item', '/photos.html': '.photo-item' }[path]);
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
    const lit = page.locator('#cityDotmap circle.dot.is-active');
    await expect(lit).toHaveCount(1);
    const name = (await page.locator('.food-card').nth(1).locator('.food-card-name').textContent()).trim();
    await expect(page.locator('#cityDotmapCaption')).toHaveText(name);

    // The halo is really drawn, and the dot sits on top of its neighbours
    const look = await lit.evaluate((dot) => ({
      stroke: getComputedStyle(dot).stroke,
      onTop: !dot.nextElementSibling || !dot.nextElementSibling.matches('circle.dot')
    }));
    expect(look.stroke).not.toMatch(/rgba\(0, 0, 0, 0\)|transparent|none/);
    expect(look.onTop).toBe(true);
  });

  test('a dot lifted above its neighbours goes back when the pointer moves on', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/food.html');
    await page.waitForSelector('.food-card');
    // Everything drawn on the map, in stacking order
    const stack = () => page.locator('#cityDotmap svg > *').evaluateAll((nodes) =>
      nodes.map((node) => node.matches('.dot') ? `${node.getAttribute('cx')},${node.getAttribute('cy')}` : node.getAttribute('class')));
    const before = await stack();
    expect(before.slice(-2)).toEqual(['dotmap-scale', 'dotmap-north']);

    await page.locator('.food-card:not(.is-favorite)').first().hover();
    await expect(page.locator('#cityDotmap circle.dot.is-active')).toHaveCount(1);
    // Lifted above the dots, but the scale bar and north mark stay over it
    const during = await stack();
    expect(during).not.toEqual(before);
    expect(during.slice(-2)).toEqual(['dotmap-scale', 'dotmap-north']);

    await page.locator('.question').first().hover();
    await expect(page.locator('#cityDotmap circle.dot.is-active')).toHaveCount(0);
    expect(await stack()).toEqual(before);
  });

  test('changing city moves the dots to their new places, unless motion is turned down', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/food.html');
    await page.waitForSelector('.food-card');
    const moving = () => page.evaluate(() => document.getAnimations().filter((a) => a.effect.target.matches('.dot')).length);
    // Nothing moves on the way in
    expect(await moving()).toBe(0);

    await page.locator('.city-tab', { hasText: 'Tokyo' }).click();
    expect(await moving()).toBe(await page.locator('#cityDotmap circle.dot').count());

    // Each dot comes to rest where the map says it is
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
    const offBy = await page.locator('#cityDotmap circle.dot').evaluateAll((dots) => Math.max(...dots.map((dot) => {
      const svg = dot.ownerSVGElement;
      const frame = svg.getBoundingClientRect();
      const scale = frame.width / svg.viewBox.baseVal.width;
      const box = dot.getBoundingClientRect();
      return Math.abs(box.left + box.width / 2 - frame.left - Number(dot.getAttribute('cx')) * scale);
    })));
    expect(offBy).toBeLessThan(1);

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.locator('.city-tab', { hasText: 'Paris' }).click();
    await expect(page.locator('#cityHeading')).toHaveText('Paris');
    expect(await moving()).toBe(0);
  });

  test('a filter does not repeat its own name beside every place', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/food.html');
    await page.waitForSelector('.food-card');
    await page.locator('.main-category-pill', { hasText: 'Asian' }).click();
    const kind = page.locator('.subcategory-pill:not([data-subcategory="all"])').first();
    const name = await kind.getAttribute('data-subcategory');
    await kind.click();
    await expect(page.locator('.subcategory-pill.active')).toHaveAttribute('data-subcategory', name);
    const beside = await page.locator('.food-card-category').allTextContents();
    expect(beside.length).toBeGreaterThan(0);
    expect(beside.map((text) => text.trim())).not.toContain(name);
  });

  test('picking a dot lights up its row and moves focus to it', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/food.html?city=Paris');
    await page.waitForSelector('.food-card');
    const dot = page.locator('#cityDotmap circle.dot').first();
    const name = await dot.locator('title').textContent();
    const box = await dot.boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    const row = page.locator('.food-card.is-active');
    await expect(row).toHaveCount(1);
    await expect(row.locator('.food-card-name')).toHaveText(name);
    await expect(row.locator('.food-card-name a')).toBeFocused();

    // It stays lit after the pointer has gone elsewhere, until another is pointed at
    await page.mouse.move(5, 5);
    await expect(page.locator('.food-card.is-active .food-card-name')).toHaveText(name);
    await expect(page.locator('#cityDotmap circle.dot.is-active')).toHaveCount(1);
  });

  test('a picked dot\'s row stays the lit one when the list slides under a still pointer', async ({ page, isMobile }) => {
    test.skip(isMobile, 'a finger does not rest on the screen the way a mouse pointer does');
    // One column: the map is below the list, so picking a dot scrolls a long way
    await page.setViewportSize({ width: 768, height: 1024 });
    await page.goto('/food.html');
    await page.waitForSelector('.food-card');
    const name = (await page.locator('.food-card-name').nth(12).textContent()).trim();
    const dot = page.locator('#cityDotmap circle.dot', { has: page.locator('title', { hasText: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }) }).first();
    // Away from the middle of the screen, where the row will come to rest
    await dot.evaluate((el) => window.scrollTo(0, window.scrollY + el.getBoundingClientRect().top - 220));
    const box = await dot.boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    const row = page.locator('.food-card', { has: page.locator('.food-card-name a:focus') });
    await expect(row.locator('.food-card-name')).toHaveText(name);
    // Let the scroll finish and the rows settle under the pointer
    await expect.poll(async () => {
      const first = await page.evaluate(() => window.scrollY);
      await page.waitForTimeout(150);
      return (await page.evaluate(() => window.scrollY)) === first;
    }).toBe(true);
    await expect(page.locator('.food-card.is-active')).toHaveCount(1);
    await expect(page.locator('.food-card.is-active .food-card-name')).toHaveText(name);
    await expect(page.locator('#cityDotmapCaption')).toContainText(name);
  });

  test('a dot the filter has faded is not offered as a place to pick', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/food.html');
    await page.waitForSelector('.food-card');
    await page.locator('#mainCategoryFilters .category-pill', { hasText: 'European' }).click();
    const faded = page.locator('#cityDotmap circle.dot.is-dim').first();
    const box = await faded.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    const said = await page.locator('#cityDotmapCaption').textContent();
    const shown = await page.locator('.food-card-name').allTextContents();
    // Nothing, or a shown place that happens to sit beside it
    expect(said === '' || said.split(' · ').every((place) => shown.map((n) => n.trim()).includes(place))).toBe(true);
    const fadedName = await faded.locator('title').textContent();
    expect(said.split(' · ')).not.toContain(fadedName);
  });

  test('a city picked before the list has arrived is the city shown when it does', async ({ page }) => {
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    await page.route(/data\/food-data\.json/, async (route) => { await held; await route.continue(); });
    await page.goto('/food.html', { waitUntil: 'domcontentloaded' });
    await page.locator('.city-tab', { hasText: 'Tokyo' }).click();
    // The click shows at once, while the list is still on its way
    await expect(page.locator('#cityHeading')).toHaveText('Tokyo');
    await expect(page.locator('.city-tab.active')).toContainText('Tokyo');
    await page.locator('.city-tab', { hasText: 'Tokyo' }).focus();
    release();
    await page.waitForSelector('.food-card');
    await expect(page.locator('#cityHeading')).toHaveText('Tokyo');
    await expect(page.locator('.city-tab.active')).toContainText('Tokyo');
    // The buttons were drawn again; the keyboard is still on the one picked
    await expect(page.locator('.city-tab.active')).toBeFocused();
    await expect(page.locator('.food-card')).toHaveCount(Number(await page.locator('#cityCount').textContent()));
    expect(new URL(page.url()).searchParams.get('city')).toBe('Tokyo');
  });

  test('a link to the map lands on the map, and changing city drops that part of the address', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const restores = await putsReloadedPageBack(page);
    await page.goto('/food.html#foodMap');
    await page.waitForSelector('.food-card');
    await expect(page.locator('#foodMap')).toBeInViewport();
    // Having scrolled back up the list, a reload must not throw the reader
    // down to the map again. (A browser that never puts a reloaded page back
    // goes to the map by itself, as it would on a first visit.)
    if (restores) {
      await page.evaluate(() => window.scrollTo(0, 900));
      await page.waitForTimeout(400);
      await page.reload();
      await page.waitForSelector('.food-card');
      await page.waitForTimeout(600);
      await expect(page.locator('#foodMap')).not.toBeInViewport();
    }
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.locator('.city-tab', { hasText: 'Paris' }).click();
    expect(new URL(page.url()).hash).toBe('');
    expect(new URL(page.url()).searchParams.get('city')).toBe('Paris');
  });

  test('pointing at any dot names the place that dot stands for', async ({ page }) => {
    // NYC is the dense one: dots overlap, and each used to answer for its neighbours
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/food.html');
    await page.waitForSelector('.food-card');
    const dots = await page.locator('#cityDotmap circle.dot').evaluateAll((all) => all.map((dot) => {
      const svg = dot.ownerSVGElement.getBoundingClientRect();
      const scale = svg.width / dot.ownerSVGElement.viewBox.baseVal.width;
      return {
        name: dot.querySelector('title').textContent,
        x: svg.left + Number(dot.getAttribute('cx')) * scale,
        y: svg.top + Number(dot.getAttribute('cy')) * scale
      };
    }));
    expect(dots.length).toBeGreaterThan(30);
    const wrong = [];
    for (const dot of dots) {
      await page.mouse.move(dot.x, dot.y);
      const said = await page.locator('#cityDotmapCaption').textContent();
      // Places at one address are named together
      if (!said.split(' · ').includes(dot.name)) wrong.push(`${dot.name} → ${said}`);
    }
    expect(wrong).toEqual([]);
    await expect(page.locator('#cityDotmap')).toHaveClass(/is-near-dot/);

    await page.mouse.move(dots[0].x, dots[0].y);
    await expect(page.locator('.food-card.is-active .food-card-name')).toHaveText(dots[0].name);
  });

  test('a favorite is marked without pushing its name out of line', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/food.html?city=Paris');
    await page.waitForSelector('.food-card.is-favorite');
    const edges = await page.locator('.food-card-name').evaluateAll((names) => names.map((name) => Math.round(name.getBoundingClientRect().left)));
    expect(new Set(edges).size).toBe(1);
  });

  test('a place far outside its city comes last in the list', async ({ page }) => {
    await page.goto('/food.html?city=New%20Orleans');
    await page.waitForSelector('.food-card');
    const note = await page.locator('#cityDotmapNote').textContent();
    const away = note.match(/\. ([^.]+?) is about \d+ km away/)[1];
    await expect(page.locator('.food-card').last().locator('.food-card-name')).toHaveText(away);
  });

  test('on a phone the cities are one line, and a linked city is brought into it', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/food.html?city=Toronto');
    await page.waitForSelector('.food-card');
    const row = page.locator('.city-tabs');
    const tops = await row.locator('.city-tab').evaluateAll((tabs) => tabs.map((tab) => Math.round(tab.getBoundingClientRect().top)));
    expect(new Set(tops).size).toBe(1);
    const visible = await row.evaluate((el) => {
      const tab = el.querySelector('.city-tab.active').getBoundingClientRect();
      return tab.left >= 0 && tab.right <= window.innerWidth;
    });
    expect(visible).toBe(true);
    // Nor is a chosen city left under the fade at the row's end: Los Angeles
    // is the one that used to stop half inside it
    await page.goto('/food.html?city=Los%20Angeles');
    await page.waitForSelector('.food-card');
    const clear = await row.evaluate((el) => {
      const tab = el.querySelector('.city-tab.active').getBoundingClientRect();
      const fade = parseFloat(getComputedStyle(el).paddingRight);
      return tab.right <= el.getBoundingClientRect().right - fade + 1;
    });
    expect(clear).toBe(true);
    await page.goto('/food.html?city=Toronto');
    await page.waitForSelector('.food-card');
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    // The row fades out at its right edge, which says there are more cities that way
    const fade = await row.evaluate((el) => getComputedStyle(el).maskImage || getComputedStyle(el).webkitMaskImage);
    expect(fade).toContain('gradient');
    // The map is a long way down a phone's page, so the list offers a way to it
    await expect(page.locator('.map-jump a')).toBeVisible();
  });

  test('when the list cannot be loaded the page says so and offers no map', async ({ page }) => {
    await page.route(/data\/food-data\.json/, (route) => route.abort());
    await page.goto('/food.html');
    await expect(page.locator('#foodGrid')).toContainText('The list didn’t load.');
    await expect(page.locator('#foodLoading')).toHaveCount(0);
    await expect(page.locator('.food-map')).toBeHidden();
    // Nor a row of cities that could not show anything
    await expect(page.locator('.city-tabs')).toBeHidden();
    await expect(page.locator('.page-head p.answer')).toBeHidden();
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
    // With no heading to say it, a row carries its own kind, except the
    // kind most of the list shares, which goes without saying
    const beside = await page.locator('.food-card').evaluateAll((rows) => rows.map((row) =>
      [row.dataset.category, row.querySelector('.food-card-category').textContent.trim()]));
    const count = (kind) => beside.filter(([category]) => category === kind).length;
    for (const [category, label] of beside) {
      if (count(category) > beside.length / 2) expect(label).not.toBe(category);
      else expect(label).not.toBe('');
    }
    expect(beside.some(([, label]) => label)).toBe(true);
  });

  test('headings never skip a level: names are h2 in a plain list, h3 under a heading', async ({ page }) => {
    await page.goto('/food.html?city=Tokyo');
    await page.waitForSelector('.food-card');
    await expect(page.locator('.food-group-title')).toHaveCount(0);
    await expect(page.locator('h3.food-card-name')).toHaveCount(0);
    await expect(page.locator('h2.food-card-name').first()).toBeVisible();
    await page.goto('/food.html');
    await page.waitForSelector('.food-card');
    await expect(page.locator('h2.food-group-title').first()).toBeVisible();
    await expect(page.locator('h2.food-card-name')).toHaveCount(0);
    await expect(page.locator('h3.food-card-name').first()).toBeVisible();
  });

  test('a city that is nearly all one kind gets no heading for it', async ({ page }) => {
    await page.goto('/food.html?city=Tokyo');
    await page.waitForSelector('.food-card');
    await expect(page.locator('.food-group-title')).toHaveCount(0);
    await expect(page.locator('.food-card-category', { hasText: /^Asian$/ })).toHaveCount(0);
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

  test('a street map asked for before it has loaded says so, then draws when it arrives', async ({ page }) => {
    // Google's script is blocked for this group of tests
    await page.goto('/food.html');
    await page.waitForSelector('.food-card');
    await page.locator('#mapToggle').click();
    await expect(page.locator('#map .map-unavailable')).toHaveText(/hasn.t loaded/);

    // The script turns up late and calls back, as the real one does
    await page.evaluate(() => {
      window.pins = 0;
      window.google = { maps: {
        Map: class { constructor(box) { box.dataset.drawn = 'yes'; } setCenter() {} setZoom() {} fitBounds() {} getZoom() { return 12; } },
        Marker: class { constructor() { window.pins += 1; } setMap() {} addListener() {} },
        InfoWindow: class { open() {} close() {} },
        LatLngBounds: class { extend() {} getCenter() {} },
        event: { trigger() {}, addListenerOnce() {} },
        Size: class {}, Point: class {}
      } };
      window.initMap();
    });
    await expect(page.locator('#map')).toHaveAttribute('data-drawn', 'yes');
    await expect(page.locator('#map .map-unavailable')).toHaveCount(0);
    expect(await page.evaluate(() => window.pins)).toBeGreaterThan(0);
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

test.describe('Books page', () => {
  const kinds = ['Fiction', 'Fiction', 'Business'];
  const books = Array.from({ length: 23 }, (_, i) =>
    [`Book ${i}`, `Author ${i}`, kinds[i % 3], '', 'Read', '', i === 1 ? '' : `https://www.amazon.com/dp/B00000000${i % 10}`]);
  // One real cover shape, one blank the size Amazon sends for a missing cover
  const pixel = Buffer.from('R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==', 'base64');
  const upright = '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="300"><rect width="200" height="300" fill="#345"/></svg>';
  const stub = async (page) => {
    await page.route(/sheets\.googleapis\.com/, (route) =>
      route.fulfill({ contentType: 'application/json', body: JSON.stringify({ values: [['Title', 'Author', 'Category'], ...books] }) }));
    await page.route(/images-na\.ssl-images-amazon\.com/, (route) => (route.request().url().includes('B000000002')
      ? route.fulfill({ contentType: 'image/gif', body: pixel })
      : route.fulfill({ contentType: 'image/svg+xml', body: upright })));
  };

  test('every book is named under its cover, and the title leads to it', async ({ page }) => {
    await stub(page);
    await page.goto('/books.html');
    await page.waitForSelector('.book');
    await expect(page.locator('.book')).toHaveCount(23);
    const first = page.locator('.book').first();
    await expect(first.locator('.book-title')).toHaveText('Book 0');
    await expect(first.locator('.book-author')).toHaveText('Author 0');
    await expect(first.locator('.book-title a')).toHaveAttribute('href', 'https://www.amazon.com/dp/B000000000');
    // A book with no link is still listed, as plain text
    await expect(page.locator('.book').nth(1).locator('a')).toHaveCount(0);
    await expect(page.locator('.book').nth(1).locator('.book-title')).toHaveText('Book 1');
  });

  test('a book with no usable cover gets its title on a board', async ({ page }) => {
    await stub(page);
    await page.goto('/books.html');
    await page.waitForSelector('.book');
    const blank = page.locator('.book').nth(2);
    await expect(blank.locator('.book-board')).toBeVisible();
    await expect(blank.locator('.book-board-title')).toHaveText('Book 2');
    await expect(blank.locator('img')).toBeHidden();
    // No link means no cover address either
    await expect(page.locator('.book').nth(1).locator('.book-board')).toBeVisible();
    // A real cover shows, without the board
    await expect(page.locator('.book').first().locator('img')).toBeVisible();
    await expect(page.locator('.book').first().locator('.book-board')).toBeHidden();
  });

  for (const [width, least, most] of [[1280, 6, 8], [390, 3, 3]]) {
    test(`covers stay a readable size at ${width}px`, async ({ page }) => {
      await stub(page);
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/books.html');
      await page.waitForSelector('.book');
      const row = await page.locator('.book').evaluateAll((items) => {
        const top = items[0].getBoundingClientRect().top;
        return { perRow: items.filter((item) => Math.abs(item.getBoundingClientRect().top - top) < 2).length,
          cover: items[0].querySelector('.book-cover').getBoundingClientRect().width };
      });
      expect(row.perRow).toBeGreaterThanOrEqual(least);
      expect(row.perRow).toBeLessThanOrEqual(most);
      expect(row.cover).toBeGreaterThanOrEqual(88);
    });
  }

  test('picking a kind shows only that kind', async ({ page }) => {
    await stub(page);
    await page.goto('/books.html');
    await page.waitForSelector('.book');
    const business = page.locator('#categoryFilters .category-pill', { hasText: 'Business' });
    await business.click();
    await expect(business).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#categoryFilters .category-pill[aria-pressed="true"]')).toHaveCount(1);
    await expect(page.locator('.book')).toHaveCount(7);
    await page.locator('#categoryFilters .category-pill').first().click();
    await expect(page.locator('.book')).toHaveCount(23);
  });
});

test.describe('A list that never arrives', () => {
  for (const [path, grid] of [['/gear.html', '#gearGrid'], ['/books.html', 'main']]) {
    test(`${path} stops waiting and says so`, async ({ page }) => {
      await page.clock.install();
      await page.route(/sheets\.googleapis\.com/, () => {});
      await page.goto(path);
      await expect(page.locator(grid)).toContainText('Loading');
      await page.clock.fastForward(20000);
      await expect(page.locator(grid)).toContainText('The list didn’t load.');
      await expect(page.locator(grid)).not.toContainText('Loading');
    });
  }
});

test.describe('A reload keeps your place', () => {
  // These pages draw their lists after they load. For a moment the page is
  // too short for the browser to put it back where it was, unless it is held.
  const gear = [['Name', 'Category', 'Description', 'Badge', 'Amazon Link'],
    ...Array.from({ length: 60 }, (_, i) => [`Thing ${i}`, `Kind ${i % 6}`, 'A note about it that runs a little way along the line', '', ''])];
  const pages = [
    ['/food.html', '.food-card', null],
    ['/gear.html', '.gear-category-item', gear]
  ];
  for (const [path, row, sheet] of pages) {
    test(`${path} comes back where it was`, async ({ page }) => {
      // A browser that does not put even a finished page back has nothing
      // for the list pages to hold on to
      test.skip(!(await putsReloadedPageBack(page)), 'this test browser does not put a reloaded page back where it was');

      if (sheet) {
        await page.route(/sheets\.googleapis\.com/, async (route) => {
          await new Promise((resolve) => setTimeout(resolve, 300));
          await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ values: sheet }) });
        });
      } else {
        await page.route(/data\/food-data\.json/, async (route) => {
          await new Promise((resolve) => setTimeout(resolve, 300));
          await route.continue();
        });
      }
      await page.goto(path);
      await page.waitForSelector(row);
      const left = await page.evaluate(() => {
        const y = Math.round((document.documentElement.scrollHeight - window.innerHeight) * 0.6);
        window.scrollTo(0, y);
        return y;
      });
      expect(left).toBeGreaterThan(400);
      // A browser notes where a page is a moment after it stops moving
      await page.waitForTimeout(400);
      await page.reload();
      await page.waitForSelector(row);
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(left - 80);
      expect(await page.evaluate(() => window.scrollY)).toBeLessThan(left + 80);
      // Nothing is left propping the page open
      expect(await page.evaluate(() => document.documentElement.style.minHeight)).toBe('');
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

  test('when the full-size original fails on a very large screen, the sharp photo stays', async ({ browser, browserName }) => {
    test.skip(browserName !== 'chromium', 'One browser is enough for a screen this size');
    // Big and dense enough that the viewer asks for more than the 2048px file
    const context = await browser.newContext({ viewport: { width: 2000, height: 1400 }, deviceScaleFactor: 2 });
    const page = await context.newPage();
    const asked = [];
    await page.route(/\/images\/[^/]+\.jpe?g$/i, (route) => { asked.push(route.request().url()); return route.abort(); });
    await page.goto('/photos.html');
    await page.locator('.photo-item').first().click();

    const viewer = page.locator('#lightbox-img');
    await expect(viewer).toHaveAttribute('src', /optimized\/xlarge/);
    await expect.poll(() => asked.length).toBeGreaterThan(0);
    await page.waitForTimeout(300);
    await expect(viewer).toHaveAttribute('src', /optimized\/xlarge/);
    expect(await viewer.evaluate((img) => img.naturalWidth)).toBeGreaterThan(0);
    await context.close();
  });

  test('the year buttons sit in the same rows before and after the fonts arrive', async ({ page, browser }) => {
    const rows = async (target) => {
      await target.setViewportSize({ width: 390, height: 844 });
      await target.goto('/photos.html');
      await target.evaluate(() => document.fonts.ready);
      // Which row each button is on. Where the rows start is not compared:
      // a machine with neither Georgia nor Helvetica sets the question above
      // them in whatever it has.
      return target.locator('#photoYears button').evaluateAll((buttons) => {
        const tops = buttons.map((button) => Math.round(button.getBoundingClientRect().top));
        const rows = [...new Set(tops)].sort((a, b) => a - b);
        return tops.map((top) => rows.indexOf(top));
      });
    };
    const withFonts = await rows(page);
    const context = await browser.newContext();
    const bare = await context.newPage();
    await bare.route(/\.woff2/, (route) => route.abort());
    const withoutFonts = await rows(bare);
    await context.close();
    expect(new Set(withFonts).size).toBeGreaterThan(1);
    expect(withoutFonts).toEqual(withFonts);
  });

  test('on a short screen the caption sits under the photo, not across it', async ({ page }) => {
    for (const size of [{ width: 844, height: 390 }, { width: 1280, height: 500 }, { width: 568, height: 320 }]) {
      await page.setViewportSize(size);
      await page.goto('/photos.html');
      await page.locator('.photo-item').first().click();
      await expect(page.locator('#lightbox')).toHaveClass(/active/);
      await expect(page.locator('#lightbox-caption')).not.toBeEmpty();
      const photo = await page.locator('#lightbox-img').boundingBox();
      const caption = await page.locator('#lightbox-caption').boundingBox();
      expect(Math.round(photo.y + photo.height), `${size.width} by ${size.height}`).toBeLessThanOrEqual(Math.round(caption.y));
    }
  });

  test('photos run newest first', async ({ page }) => {
    await page.goto('/photos.html');
    const years = (await page.locator('.photo-item .photo-year').allTextContents()).map(Number);
    expect(years).toEqual([...years].sort((a, b) => b - a));
  });
});

test.describe('Phone menu', () => {
  test('the open menu keeps the keyboard inside it and offers a way home', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/food.html');
    await page.waitForSelector('.food-card');
    const toggle = page.locator('.mobile-menu-toggle');
    await expect(toggle).toHaveAccessibleName('Menu');
    await toggle.click();
    await expect(toggle).toHaveAccessibleName('Close');
    await expect(page.locator('.nav-menu a').first()).toBeFocused();
    await expect(page.locator('.nav-menu a').first()).toHaveText('Home');

    // Tab through more stops than the menu has: focus never lands behind it
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press('Tab');
      const inside = await page.evaluate(() => {
        const el = document.activeElement;
        return el === document.body || Boolean(el.closest('.nav-menu, .mobile-menu-toggle'));
      });
      expect(inside).toBe(true);
    }

    // Closing gives the page back
    await page.keyboard.press('Escape');
    await expect(toggle).toBeFocused();
    expect(await page.evaluate(() => document.querySelector('main').inert)).toBe(false);
  });

  test('on a wide screen the menu has no Home item; the name is the way home', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/about.html');
    await expect(page.locator('.nav-menu .nav-home')).toBeHidden();
    await expect(page.locator('.nav-brand')).toHaveAttribute('href', 'index.html');
  });
});

test.describe('Dark mode switch', () => {
  test('says whether it is on, and colours the browser\'s bar to match the paper', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto('/about.html');
    const toggle = page.locator('.theme-toggle');
    const bar = () => page.locator('meta[name="theme-color"]').evaluateAll((tags) => [...new Set(tags.map((tag) => tag.content))]);
    await expect(toggle).toHaveAccessibleName('Dark mode');
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    expect(await bar()).toEqual(['#0d1344']);
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    expect(await bar()).toEqual(['#fcfcfa']);
  });
});

test.describe('With scripts turned off', () => {
  test('the pages that draw their lists say so instead of loading for good', async ({ browser }) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    for (const path of ['/food.html', '/gear.html', '/books.html']) {
      await page.goto(path);
      // The test tool leaves <noscript> out of a page's text, so look at the note itself
      await expect(page.locator('main noscript .list-message')).toBeVisible();
      await expect(page.locator('.loading-message')).toBeHidden();
      await expect(page.locator('.footer')).toContainText(/\u00a9 \d{4}/);
    }
    await context.close();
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
