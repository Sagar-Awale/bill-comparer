# Decisions

Choices made while building the initial Bill comparer framework, keeping as close as possible to `README.md` with minimal dependencies.

## 1. Single dependency: `pdfjs-dist` (bundled locally)
- **Choice:** Use Mozilla's `pdfjs-dist` as the sole npm dependency, and copy its prebuilt `pdf.min.mjs` and `pdf.worker.min.mjs` into `public/vendor/`.
- **Why:** Real phone, internet, and energy PDF bills use compressed streams, CIDFonts, and ToUnicode tables that a hand-rolled PDF parser cannot reliably read. Bundling PDF.js into `public/vendor/` keeps the page 100% offline with zero external requests, and avoids adding a JS bundler (Vite/Webpack/esbuild) to the dependency tree.

## 2. Tiny zero-dependency local server (`server.mjs`)
- **Choice:** Serve `public/` and `src/` over `http://127.0.0.1:4173` using Node's built-in `node:http` module.
- **Why:** Modern browsers block ES modules and module Web Workers (`pdf.worker.min.mjs`) when opened over `file://`. A 60-line localhost-only server lets the browser load the bundled PDF reader and shared ES modules cleanly while staying completely offline. `public/index.html` also sets `connect-src 'none'` in its Content Security Policy so the browser blocks any network requests.

## 3. Shared-layout column learning instead of company templates
- **Choice:** Reconstruct rows by Y-coordinate across both PDFs, then cluster money tokens from **both bills together** to learn the shared amount column (right-aligned or left-aligned) and currency symbol.
- **Why:** Both bills come from the same company and share a layout. Clustering amounts jointly across both bills automatically finds the line-total column without writing per-company parsers, and generalizes across different companies and currencies (`$`, `£`, `€`, `₹`), including decimal commas (`1.234,56 €`) and Indian digit groups (`₹1,20,000.00`).

## 4. Handling unreadable / low-confidence lines
- **Choice:** Any row in the learned amount column with an unparseable amount or missing/garbled label, or any row with a broken amount token (e.g. `$4.??`), is kept in an `unreadable` list and displayed as `"couldn't read this line"` with its bill name, page number, and raw text.
- **Why:** Silently dropping a line could hide a real charge increase. Showing it explicitly lets the user check the PDF.
- **When reading falls short:** If one bill has no readable charge at all (for example a scan), the page says so instead of "Nothing was added". If the printed total rose by more than the readable lines explain, the page shows by how much.
- **Totals:** The surest label wins (`Amount due` before `Total charges` before a plain `Total`). Any other line with "Total" in its name is left out only if it adds up the lines directly above it, so a charge such as `Total Protection Plan` is still compared.

## 5. Matching & filtering strictly to added, removed, or went up
- **Choice:** Normalize item names by stripping dates, billing periods, and punctuation; score pairs using token Dice + character bigram Dice + token containment (with a strict sign-compatibility rule so a negative discount never matches a positive fee, plus a small same-price boost); run 1-to-1 greedy matching. Output **only** `added`, `removed`, and `increased` items, sorted by upward bill impact, plus the overall total change.
- **Why:** Directly implements the README brief ("lines up the items and shows only what was added, removed or went up"). Items that stayed the same or went down are omitted from the changes list, while the total change still reflects the true difference between the two bill totals. Removing a negative discount (e.g. `-$15.00`) is shown as `Removed` with a `+$15.00` bill impact.

## 6. Integer cents arithmetic
- **Choice:** Represent all monetary values as integer cents (`Math.round(amount * 100)`).
- **Why:** Avoids floating-point rounding drift (e.g. `0.1 + 0.2 !== 0.3`) when comparing prices and summing totals.

## 7. Built-in Node test runner and zero-dependency PDF fixtures
- **Choice:** Use Node's built-in `node --test` and a small pure-JS PDF 1.4 generator (`test/pdf-fixtures.mjs`) for tests and sample bills.
- **Why:** Keeps dependencies to a minimum while still exercising the full real PDF pipeline (`PDF bytes -> PDF.js -> parser -> matcher`) in every test.
