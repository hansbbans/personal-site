# Design

The site is a set of questions friends keep asking Hans, each with its answer.
It should read like a printed interview: the question set large, flush left,
and the answer starting at an indent. Everything below follows from that.

## Two inks

Blue ink for the writing, red for marks, on white paper. Dark mode is the same
two inks on blueprint blue. Nothing else gets a color.

| Token | Light | Dark | Used for |
|-------|-------|------|----------|
| `--paper` | `#fcfcfa` | `#0d1344` | Page background |
| `--ink` | `#141c52` | `#e7eaff` | Running text |
| `--blue` | `#2336d8` | `#aab7ff` | Questions, labels, links, rules |
| `--soft` | `#566096` | `#a2aadc` | Secondary text |
| `--rule` | `#d3d8f4` | `#2a3484` | Hairlines |
| `--wash` | `#eef0fb` | `#161e60` | Highlighted row, image placeholder |
| `--red` | `#cc3216` | `#ff806a` | Favorites and "you are here" only |

Red is rare on purpose. It marks a favorite, the current page in the
navigation, the city being asked about, and a small link under the pointer.
A chosen filter is blue, so a favorite stays the loudest thing in a list.
If red starts showing up as decoration, it stops meaning anything.

## Type

- **Besley** (a Clarendon) for display. Italic 500 for questions, bold roman
  for labels in the margin and for names.
- **Libre Franklin** for everything you read.
- Both are self-hosted variable fonts in `fonts/` (SIL Open Font License).
- Until they arrive, Georgia and Helvetica stand in, set to the same widths
  (`Besley Fallback` and `Franklin Fallback` in `css/style.css`), so lines
  break in the same places and nothing moves when the real fonts land.
- No monospace, no uppercase letterspaced labels.

## Layout

- `.wrap` is the page column (max 78rem) with a `--gutter` on each side.
- `--indent` (14rem, 1.5rem on phones) is where answers start. Labels sit in
  the margin to its left: `.entry` / `.entry-label` / `.entry-body`.
- `--measure` (38rem) is the widest a paragraph gets.
- A 2px blue rule opens a section; 1px `--rule` hairlines separate rows.

## Dot maps

`js/dotmap.js` draws restaurants as dots from their coordinates, north up,
with no map tiles. The home page shows one small map per city; the food page
shows a large one tied to the list (hover a row and its dot lights up, and the
other way round). Pointing anywhere on the map picks the nearest dot, never
whichever happens to be drawn on top; dots that share a spot are named
together, and a dot that has been picked stays lit. The Google street map is
restyled in the same two inks and swaps in for the dot map on request.

## Lists and links

- A list is rows separated by hairlines. Books are the one exception: covers
  standing on a hairline, each with its title and author underneath.
- Anything that goes somewhere is underlined: thin and quiet for names in a
  list (one weight and one offset on every page), blue for links in running
  text.
- Filters (kinds of food, kinds of book, years of photos) are one row of plain
  words with counts. On a phone the cities scroll sideways on a single line
  that fades out at its right edge, the one gradient on the site, there to
  say the row goes on. The years sit in even columns.
- A kind of food is not printed beside a place when the heading, the chosen
  filter or most of the list already says it.

## Nothing moves while a page loads

Food, gear and books are drawn from data after the page arrives. So that
nothing on screen jumps when they land:

- City names, counts and the photo year buttons are written into the HTML.
  `npm run sync` (`scripts/sync-static.js`) rewrites them from
  `data/food-data.json` and `photos.html`; a unit test fails when they drift
  and CI warns. The photo admin does the same to `photos.html` when it saves.
  The order of the cities lives in one place, `js/cities.js`.
- The loading line stands outside the list and holds a screen of room.
- After a reload or a step back, the page is held as tall as it was until the
  list is in (`js/hold-place.js`), so the browser can put it back where it
  was.
- Squares for maps and covers have their shape before they are filled.

## Photos

Every photo has four sizes in `images/optimized/`: `small` (400px on the long
edge), `medium` (800), `large` (1200) for the grid, chosen by the browser
from `srcset`, and `xlarge` (2048) for the enlarged view. The full-size
original stays in `src` for the admin tool and as a fallback; the site only
loads it on a very large screen or when a sized file is missing.
`./optimize-images.sh` makes whichever sizes a photo doesn't have yet.

## Share cards

A link to any page unfolds into a 1200 by 630 card in `images/share/`: the
page's question and its short answer, set like the page, with the home city's
dot map on the food and home cards and the first photo on the photos card.
`npm run cards` (`scripts/share-cards.js`) makes them from
`scripts/share-card.html`; run it again after changing a question, the fonts,
the colours or the first photo.

## Motion

One thing moves. On the food page, changing city sends each dot from the
nearest dot of the city just left to its own place, in under a second: the
same ink, rearranged. Favorites travel to favorites. A dot the new city has
no use for fades where it stands, and one it has to add fades in. It is
skipped when the visitor has asked for reduced motion.

Two quiet fades sit beside it: one page cross-fades into the next where the
browser can do that, and the phone menu fades in. Nothing else on the site
animates.

## What to keep out

Emoji, cards, pills, drop shadows, gradients, rounded boxes, hover-lift,
scroll-triggered fade-ins, progress bars, badges with background fills, a
third color, a cream background with a terracotta accent. Lists are rows with
hairlines; emphasis comes from type and from the one red mark.

## Pages

Every page opens with its question in `.question` (the only `h1`), then the
answer in `.answer`.

| Page | Question |
|------|----------|
| `index.html` | (introduction, then all six questions) |
| `food.html` | Where should I eat in *city*? |
| `gear.html` | What backpack should I get? |
| `books.html` | What should I read next? |
| `photos.html` | Where was that taken? |
| `now.html` | What are you up to? |
| `about.html` | Who are you, anyway? |
| `404.html` | Where did that page go? |
