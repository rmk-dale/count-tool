# Count Tool — Specification

Version 1.0 · 2026-12-03 · Owner: Carls Dale Escalo (IT)
Visual plan and clickable mock-up: https://claude.ai/artifact/BLnNGkuvYtXfobxenpceU3

## 1. Summary

Count Tool is a static web app that fills batch numbers into a stock count. The user uploads two Excel files:

1. **Samooha export**: the system's *Locator Count Sheet*. It lists locators and, under each one, the products with their batch numbers.
2. **The Pack count**: the physical count, one row per Locator + Product. The Batch Number column is blank.

The app matches each Pack row to Samooha on **Locator + Product**, fills in the batch, and gives rows it can't fill a generated batch built from the user's stock take name (`STK-123456789-0`, `-1`, `-2`…). The user downloads the result as an .xlsx file in the layout Samooha imports.

All processing happens in the user's browser. Nothing is uploaded, stored or logged.

### Users
The IT department only, on desktop browsers (Chrome/Edge). It must also be usable at 720px wide; phones are not a target.

### Hard constraints
- **No data leaves the browser.** No backend, API routes, serverless functions, database, analytics or telemetry. No localStorage or IndexedDB for file data.
- Closing or reloading the tab clears everything.
- Deployed as a static site on Vercel.

## 2. Stack

| Layer | Choice | Notes |
|---|---|---|
| Build | Vite + React 18 + TypeScript (strict) | Static output in `dist/` |
| Excel I/O | SheetJS (`xlsx`), current community edition from `https://cdn.sheetjs.com` (not the stale npm `xlsx@0.18`) | Reads .xlsx, .xls and .csv; writes .xlsx |
| Processing | Web Worker | Parsing and matching run off the main thread |
| UI | Tailwind CSS + TanStack Table (+ `@tanstack/react-virtual`) | Review table must handle 10,000+ rows |
| Tests | Vitest (unit, core logic) + Playwright (one end-to-end upload → download test) | Fixtures in `/fixtures` |
| Lint | ESLint + Prettier | |
| Hosting | Vercel static, `vercel.json` with security headers (§9) | Access protection: see §11 |

### Suggested structure
```
/fixtures                  test inputs + expected outputs (provided)
/src
  /core                    pure TypeScript, no React, no DOM
    parseSamooha.ts
    parsePack.ts
    process.ts             matching, modes, numbering, flags
    writeOutput.ts
    types.ts
  /worker/processor.worker.ts
  /ui                      React components
  App.tsx, main.tsx
/tests                     vitest + playwright
SPEC.md
```
`/src/core` must stay free of React and DOM code, so it can be tested directly against the fixtures.

## 3. Input 1: Samooha export

Real example: `fixtures/samooha-STK-26120001-test.xlsx`. Layout (first sheet):

```
Row 1  Rustan Marketing Corporation
Row 2  Locator Count Sheet
Row 3  Date : 31-Dec-2026  Document # : STK-26120001  Reference # : …  Warehouse : …
Row 4  Part Number | Product Name | Batch Number | Mfg Date | (merged) | Expiry Date | UOM | (merged) | Product Count | Comments
Row 5  OB1-A01                                ← locator row: only column A filled
Row 6  HMH11013WHB34 | 1101- 3s Premium … | PUI-000001854 | 20-Feb-2026 | | 20-Feb-2031 | Piece | | |
…      (more product rows, then the next locator row)
Footer Stock Take Date : / Stock Taker : / Verified By : / Signature :
```

Parsing rules:
1. **Header row**: the first row with a cell equal to `Part Number` (trimmed, case-insensitive). Map columns by header text, not by fixed letter: `Part Number`, `Product Name`, `Batch Number`, `Mfg Date`, `Expiry Date`, `UOM`. Mfg Date and UOM are merged cells: read the value from the left cell of the merge.
2. **Document #**: search the rows above the header for `Document #\s*:\s*(\S+)`. If found, show it on the upload card and pre-fill the stock take name field (§6). It is only a suggestion; the user can change it.
3. **Locator row**: Part Number is filled, and Product Name and Batch Number are both empty. This sets the *current locator* for the rows below it.
4. **Product row**: Part Number and Product Name are filled. Record `{locator: currentLocator, product, name, batch, uom, mfg, expiry, sourceRow}`. A product row before any locator row is a parse error.
5. **Stop** at the first row whose column A starts with `Stock Take Date`, `Stock Taker` or `Signature`, or at the end of the sheet. Skip blank rows.
6. Batch may be empty in the export. Treat an empty batch as "no batch" for matching (§5).
7. Dates in this file are text like `20-Feb-2026`. They are informational only and are not used in the output.

## 4. Input 2: The Pack count

Example: `fixtures/pack-STK-25120001.xlsx`. First sheet, header in row 1:

`Locator | Product | Description | UOM | Quantity | Batch Number | Mfg Date | Expiry Date | Remarks`

Parsing rules:
1. The header row is the first row that contains both `Locator` and `Product`. Map columns by header text.
2. Every row with a non-empty Locator **and** Product is a count row. Keep the original order; output order equals Pack order.
3. Mfg Date and Expiry Date are real Excel dates (they may also be text dates; accept both). Keep the values and write them back as dates.
4. Quantity is numeric. Quantity is **not** used for matching. A quantity of 0 is kept and flagged.
5. Batch Number in the Pack is normally blank and is ignored. The app always computes it.
6. A missing `Locator` or `Product` column is a parse error.

## 5. Processing

### 5.1 Matching key
`key = normalize(locator) + "|" + normalize(product)`, where `normalize` trims, collapses inner whitespace and uppercases. The Samooha index maps each key to its **distinct, non-empty** batch values, in file order.

### 5.2 Per-row resolution (before modes)
| Samooha batches for key | Result | Flag |
|---|---|---|
| exactly 1 | use it | `found` |
| 0 (key missing, or only empty batches) | needs a generated batch | `na` |
| 2 or more | user must choose one of the batches or "Generate STK" | `conflict` |

### 5.3 Batch mode (user setting, default `keep`)
| Mode | UI label | Behaviour |
|---|---|---|
| `keep` | Use Samooha batches | Only `na` rows (and conflicts set to Generate) get generated batches |
| `dup` | Fix duplicates | Also generate for every row whose batch is a **duplicate** (§5.5). Use when Samooha rejects the file for duplicates |
| `all` | Replace all with STK numbers | Every row gets a generated batch. Conflicts need no choice |

### 5.4 Generated batch numbers
- Format: `{prefix}-{n}`, where `prefix` is the stock take name (trimmed, uppercased) and `n` is the counter.
- **Defaults: start number 0, no padding** → `STK-123456789-0`, `-1`, `-2`, …, `-10`. Optional padding setting: none (default), 2 or 3 digits (`String(n).padStart(d,"0")`).
- The counter goes up only for rows that receive a generated batch, in Pack row order. Rows that keep a Samooha batch don't use a number.
- Numbers are recomputed live whenever settings, mode or conflict choices change. They are final at download.
- **Name clash check**: if a generated value already exists as a batch anywhere in the Samooha export, flag the row `clash` and show a warning (this happens if a stock take name is reused). Do not block the download.

### 5.5 Duplicate batch check (Samooha import rule)
This replaces the user's spreadsheet formula `=IF(COUNTIF(K:K,K2)>1,"Duplicate","Unique")`.
- Computed on the batch values *after* §5.2 and conflict choices, *before* the `dup` and `all` replacements.
- **Duplicate key** (setting, default `batch`): `batch` | `product+batch` | `locator+product+batch`. A row is a duplicate when its key value occurs on 2 or more rows. Rows without a batch are never duplicates.
- Every row in a duplicate group is flagged `duplicateBatch`, in all modes. In `dup` mode, **every** row of each group is replaced (not "keep the first"). This matches the legacy output.

### 5.6 Other flags (indicators only, never change data)
| Flag | Condition |
|---|---|
| `zeroQty` | Quantity is 0 or empty |
| `duplicateRow` | The same Locator + Product key appears on 2+ Pack rows |

### 5.7 Bulk replace of one batch
In the review table the user can choose **"Replace this batch on all rows"** from a batch cell's menu. Every row with that exact batch then gets a generated number (row order). This is for when Samooha refuses one specific batch value. It can be undone per batch from a "Replaced batches" list above the table. It applies in `keep` and `dup` modes; in `all` mode it is redundant.

### 5.8 UOM (user setting, default `blank`)
- `blank`: write UOM exactly as in the Pack file (normally empty).
- `fill`: fill empty Pack UOM cells from the matched Samooha row. For `na` rows, use the UOM of any Samooha row with the same product; otherwise leave it blank.

### 5.9 Download gate
Download is disabled while any `conflict` row has no choice (except in `all` mode). Every other flag is only a warning.

## 6. UI

There are three steps in a left rail. A step can be revisited at any time, and the state is kept while the tab is open.

**Step 1: Upload**
- Two drop zones (click or drag), each accepting .xlsx, .xls or .csv, up to 20 MB.
- After a file is parsed, its card shows: file name, Document # (Samooha), locator count, product row count (Samooha) / count rows (Pack), and a green check list.
- A file that fails to parse shows a specific error (e.g. `Column "Locator" not found in The Pack file`, `No "Part Number" header found — is this a Samooha Locator Count Sheet?`) with a "Replace file" button.
- Continue is enabled when both files have parsed.

**Step 2: Settings**
- Stock take name (text, required; pre-filled from the Samooha Document #; allowed characters `A–Z 0–9 - _`).
- Start number (default 0).
- Padding (None / 2 / 3; default None).
- Live preview of the first generated value, e.g. `STK-123456789-0`.
- UOM: Leave blank / Fill from Samooha.
- Duplicate key: Batch / Product + Batch / Locator + Product + Batch (default Batch).
- "Process" button → Step 3.

**Step 3: Review & download**
- **Batch numbers** mode switch: three options with the labels and one-line descriptions from §5.3.
- **Filter chips with counts**: All, Found, N/A, Conflict, Duplicate batch, Zero qty, Duplicate row, Name clash. Clicking a chip filters the table.
- **Table columns**: Locator, Product, Description, UOM, Qty, Batch Number, Indicators. Generated batches are shown in the accent colour. Conflict rows have a dropdown: their batches plus "Generate STK". Batch cells have the bulk-replace menu (§5.7). Table text can be searched.
- **Status line**: e.g. "1 conflict to resolve before download", "71 rows share a batch — Samooha may reject the import", or "Ready: 74 rows".
- **Download button**: `Download {name}.xlsx`.
- **Export exceptions button**: a separate .xlsx with only flagged rows plus a `Flags` column. It is never added to the main output.
- **Start over button**: clears all state after a confirm dialog built into the page (no `window.confirm`).

Visual direction: follow the mock-up in the plan link. Neutral aluminium grey surfaces, black text, one orange accent (`#ff4f00`) used only for generated batches and the primary button, Geist font, light and dark theme following the system setting.

## 7. Output file

- File name: `{stock take name}.xlsx`. One sheet, named with the stock take name (cut to 31 characters; `[]:*?/\` removed).
- Columns in this exact order, header in row 1:
  `Locator | Product | Description | UOM | Quantity | Batch Number | Mfg Date | Expiry Date | Remarks`
- One row per Pack count row, in Pack order. No rows are dropped.
- Quantity is written as a number. Mfg and Expiry dates are written as real Excel dates with format `dd-mmm-yyyy`. Other columns are copied from the Pack file unchanged (§5.8 for UOM).
- No formulas, styling, extra sheets or helper columns, so Samooha imports it cleanly.

## 8. Test fixtures (in `/fixtures`)

| File | What it is |
|---|---|
| `samooha-STK-25120001.xlsx` | Samooha export for the 2025 count, rebuilt in the raw export layout (§3). 8 locators, 74 product rows, Document # STK-25120001 |
| `pack-STK-25120001.xlsx` | The Pack count for the same stock take, 74 rows |
| `samooha-STK-26120001-test.xlsx` | Real 2026 test export. Use it to test parsing, merged cells, and keys with 2 batches (e.g. OB1-A01 / HMR11106WHT0M has `STK-25120001-6` and `STK-25120245-422`) |
| `expected-keep.json` | Expected output for mode `keep` |
| `expected-fix-duplicates.json` | Expected output for mode `dup` |
| `expected-replace-all.json` | Expected output for mode `all` |

All expected files use these settings: name `STK-25120001`, start 0, no padding, duplicate key `batch`, UOM `blank`. Each row lists its batch and its flags.

Expected totals for the 2025 pair:
| Mode | Rows | Generated | Kept Samooha batch |
|---|---|---|---|
| keep | 74 | 1 (OB1-A03 / HMR11066WHT0M → `STK-25120001-0`) | 73 |
| dup | 74 | 72 | 2 (`SARD-25090065`, `PUI-000001285`) |
| all | 74 | 74 | 0 |

Flags in every mode: found 73, na 1, duplicateBatch 71 (all `PUI-000001495`), zeroQty 1, conflict 0.

Note: `dup` mode reproduces the team's hand-made legacy output, with two deliberate differences. The legacy file dropped the zero-quantity row (the app keeps it), so its numbers from `-22` onward are one lower. The legacy file also had a manual quantity change (OB1-A07 / HMM11136WHT0M 4 → 2), which the app doesn't reproduce.

## 9. Security & privacy

- `vercel.json` headers on all routes:
  - `Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: blob:; connect-src 'self'; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'none'`
  - `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Permissions-Policy: camera=(), microphone=(), geolocation=()`
- Self-host fonts (Geist via `@fontsource`), so no third-party requests are made.
- No analytics SDKs, no error-reporting services, no `console.log` of file contents in production builds.
- Every cell value is rendered as text (React escaping). Never use `dangerouslySetInnerHTML`.
- Downloads are generated as a Blob and saved with an object URL, which is revoked afterwards.
- Run `npm audit` with no high or critical findings before release.

## 10. Acceptance criteria

1. For each of the three modes, running core `process()` on the 2025 fixture pair produces output identical to its expected JSON (batch values and flags, row by row).
2. Parsing the 2026 test export gives the correct locator for every product row, finds Document # `STK-26120001`, and creates `conflict` rows for keys with 2 batches.
3. The downloaded .xlsx reopens with the 9 exact headers, numeric quantities and real dates, and its batches match what the review table showed.
4. Changing the start number, padding, mode, a conflict choice or a bulk replace updates the batch numbers immediately and keeps them contiguous in row order.
5. With DevTools open, a full upload → download run makes **zero** network requests after the initial page load.
6. A 10,000-row Pack file processes in under 3 seconds on an office PC, and the table scrolls smoothly.
7. Every error case in §6 shows its message instead of a blank or crashed screen.
8. The UI works with keyboard only, and every control has a visible focus state.

## 11. Open items (defaults apply until decided)

1. **Samooha's duplicate rule**: is it batch alone, Product + Batch, or Locator + Product + Batch? Default: batch alone (setting in §5.5).
2. **Access protection**: Vercel Deployment Protection (which options depend on the plan) or hosting on the company servers managed by Kollab. The build is static either way.
3. **Raw Samooha export format**: confirm it is always .xlsx with the §3 layout. Re-check the parser if the system exports .xls or .csv differently.

## 12. Out of scope
User accounts, saving or history of runs, editing quantities in the app, connecting directly to Samooha, mobile layout.
