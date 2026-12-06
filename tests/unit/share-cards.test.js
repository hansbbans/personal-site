// Each page's og:image is a card made by scripts/share-cards.js: the page's
// question and answer, set like the page. These check the pages point at
// cards that exist, are the size they claim, and say what the tags say.
const fs = require('fs');
const path = require('path');
const { CARDS, WIDTH, HEIGHT, ICON, cardAlt } = require('../../scripts/share-cards.js');

const root = path.join(__dirname, '../..');
const meta = (html, name) => html.match(new RegExp(`<meta (?:property|name)="${name}" content="([^"]*)"`))?.[1];
const unescape = (text) => text.replace(/&quot;/g, '"').replace(/&amp;/g, '&');

describe.each(CARDS)('the card for $page.html', (card) => {
  const html = fs.readFileSync(path.join(root, `${card.page}.html`), 'utf8');
  const file = path.join(root, 'images/share', `${card.page}.png`);

  test('is the picture the page asks to be shared with', () => {
    expect(meta(html, 'og:image')).toBe(`https://hanscho.com/images/share/${card.page}.png`);
    expect(meta(html, 'twitter:card')).toBe('summary_large_image');
    expect(unescape(meta(html, 'og:image:alt'))).toBe(cardAlt(card));
  });

  test('exists at the size the page states', () => {
    const png = fs.readFileSync(file);
    expect(png.subarray(1, 4).toString()).toBe('PNG');
    // Width and height sit at fixed places in a PNG's first chunk
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([WIDTH, HEIGHT]);
    expect([meta(html, 'og:image:width'), meta(html, 'og:image:height')]).toEqual([String(WIDTH), String(HEIGHT)]);
    // Flat colour and type; a card far heavier than this has gone wrong.
    // A photo, where a card carries one, weighs more than the rest of it.
    expect(png.length).toBeLessThan((card.photo ? 450 : 200) * 1024);
  });
});

test('every page that can be shared has a card', () => {
  const pages = fs.readdirSync(root).filter((name) => /\.html$/.test(name) && !/admin/.test(name) && name !== '404.html');
  expect(pages.sort()).toEqual(CARDS.map((card) => `${card.page}.html`).sort());
});

test('the home-screen icon is there, square, and every page names it', () => {
  const png = fs.readFileSync(path.join(root, 'apple-touch-icon.png'));
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([ICON, ICON]);
  for (const card of CARDS) {
    expect(fs.readFileSync(path.join(root, `${card.page}.html`), 'utf8')).toContain('<link rel="apple-touch-icon" href="apple-touch-icon.png">');
  }
});
