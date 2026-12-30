# Personal Site (`hanscho.com`)

Static personal website (`hansbbans/personal-site`), hosted via GitHub Pages (`CNAME` = `hanscho.com`) with Cloudflare analytics/caching. No framework and no build step—HTML, CSS, and JS are served directly. Also hosts published game bundles under `flyer/`, `racers/`, and `traincrash/` (deployed from their own repos).

## Structure
- **Core pages:** `index.html`, `about.html`, `food.html`, `gear.html`, `books.html`, `photos.html`, `now.html`, `404.html` (absolute paths so it works at any depth).
- **Admin pages (unlinked):** `admin.html`, `admin-enhanced.html`, `food-admin.html`.
- **Styles & design:** `css/style.css` (main styles + `:root` / `[data-theme="dark"]` tokens), `css/food.css`, `css/books.css`, `css/admin-styles.css`. Read `DESIGN.md` before changing visuals (two inks `--ink`/`--blue` on paper with one red mark `--red`; self-hosted Besley + Libre Franklin in `fonts/`).
- **Scripts (`js/`):**
  - `config.js` (shared Google Sheets API key & sheet IDs—domain-restricted in Google Cloud Console; loaded before page scripts), `sheets.js` (10 s timeout for gear/books), `hold-place.js` (in `<head>`, preserves scroll/filter state across reloads), `navigation.js`, `theme.js`.
  - Food & home: `home.js`, `dotmap.js`, `cities.js` (canonical city order), `food.js`, `food-categories.js`, `food-admin.js`.
  - Gear & books: `gear.js`, `books.js`.
  - Photos: `photo-loader.js`, `photo-page.js`, `photos-filters.js`, `lightbox.js`, `photo-admin.js`, `admin-app.js`, `admin-enhanced.js`.
- **Data & images:** `data/food-data.json`, `photo-metadata.json`, `images/` (originals), `images/optimized/{small,medium,large,xlarge}/`, `images/share/` (link-preview cards via `npm run cards`).

## Commands & workflow rules
- **Sync static HTML & cache stamps:** Run `npm run sync` (`node scripts/sync-static.js`) after editing `data/food-data.json`, photos in `photos.html`, or **any file in `css/` or `js/`**. It updates inline city counts / photo year buttons (enforced by unit tests) and restamps `?v=<hash>` query strings so Cloudflare's 4-hour cache does not serve stale assets.
- **Photos:** After adding photos, run `./optimize-images.sh` to generate missing responsive sizes.
- **Tests:** `npm test` (`npm run test:unit && npm run test:e2e`) or `./run-tests.sh`; schema validation via `npm run test:schema`. If Firefox hangs locally, run `npm run test:e2e -- --project=chromium --project=webkit --project="Mobile Chrome" --project="Mobile Safari" --project=iPad`. Report the local gap and check the full E2E job in CI for Firefox coverage.
- **Visual baselines:** `tests/visual/*-snapshots/` are rendered on Linux and must be updated in CI: delete stale PNGs, temporarily set "Upload Baseline Screenshots" in `.github/workflows/test.yml` to `if: always()`, push and run `gh workflow run test.yml --ref <branch>`, download the `visual-baselines` artifact into `tests/visual/`, restore `if: failure()`, and commit.
