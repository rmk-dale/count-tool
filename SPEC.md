# Count Tool — Specification

Version 1.12 · 2026-12-14 (Excel text cells like `="00123"` in CSV files, Process can no longer get stuck, see §13) · Owner: Carls Dale Escalo (IT)
Visual plan and clickable mock-up: https://claude.ai/artifact/BLnNGkuvYtXfobxenpceU3

## 1. Summary

Count Tool is a static web app that fills batch numbers into a stock count. The user uploads two Excel files:

1. **Samooha export**: the system's *Locator Count Sheet*. It lists locators and, under each one, the products with their batch numbers.
2. **The Pack count**: the physical count, one row per Locator + Product. The Batch Number column is blank.

The app matches each Pack row to Samooha on **Locator + Product**, fills in the batch, and gives rows it can't fill a generated batch built from the user's stock take name (`STK-123456789-0`, `-1`, `-2`…). The user downloads the result as an Excel (.xlsx) or CSV (.csv) file in the layout Samooha imports.

An optional **Compare** tab checks the app's result against a count file the team prepared by hand, row by row (§4.1, §5.10).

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
| Excel I/O | SheetJS (`xlsx`), current community edition from `https://cdn.sheetjs.com` (not the stale npm `xlsx@0.18`) | Reads .xlsx, .xls and .csv; writes .xlsx and .csv |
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
    readWorkbook.ts        opens .xlsx, .xls and .csv for all three parsers (§4.2)
    dates.ts               reads text dates, works out day/month order (§4.3)
    parseManual.ts         optional manual file for Compare (§4.1)
    process.ts             matching, numbering, duplicate fix, flags
    compare.ts             manual file vs app result (§5.10)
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
3. Mfg Date and Expiry Date are real Excel dates or text dates; accept both. Text dates are read as described in §4.3. Write them back as dates.
4. Quantity is numeric. Quantity is **not** used for matching. A quantity of 0 is kept and flagged.
5. Batch Number in the Pack is normally blank and is ignored. The app always computes it.
6. A missing `Locator` or `Product` column is a parse error.

### 4.1 Optional input: manual file (Compare tab only)
The finished count file the team made by hand, ready for Samooha. Example: `fixtures/manual-STK-25120001.xlsx`. It has the output layout (§7.1), with the batches already filled in. It is used only for comparing: it never changes the batches, flags or download.

Parsing rules:
1. **Sheet and header:** go through the sheets in order and use the first one with a row that contains `Locator`, `Product` **and** `Batch Number` (trimmed, case-insensitive). That row is the header. Map columns by header text; if a header appears twice, the first one counts. Ignore any other column, such as a `Check` column with the old COUNTIF formula.
2. No such row in any sheet is a parse error: `No header row with "Locator", "Product" and "Batch Number" found — is this the finished manual file?`
3. `Description`, `UOM`, `Quantity`, `Mfg Date`, `Expiry Date` and `Remarks` are optional. A missing column is not compared, and the upload card says so: `Not compared (column missing): UOM, Remarks`.
4. Every row with a non-empty Locator **and** Product is a row. Keep its sheet row number so the user can find it in Excel. No such rows is a parse error: `The manual file has a header but no count rows.`
5. **Formula cells:** use the saved result, never the formula text.
6. **Error cells** (`#N/A`, `#REF!`…): read the displayed text, e.g. `#N/A`. SheetJS stores these as type `e` with a number in `v` (`#N/A` is 42), so reading `v` would show a false batch or quantity of 42.
7. **Quantity:** a number, with thousands separators accepted. Text that isn't a number is kept as text and counts as a difference. Empty is empty, not 0.
8. **Dates:** real Excel dates or text dates, read as described in §4.3. The manual file's day/month order is worked out on its own, because it can differ from the Pack's.
9. **CSV files:** read as described in §4.2.
10. If the Batch Number is empty on every row, the file still loads, with a warning on the card: `Every Batch Number is empty. Is this the Pack count instead of the finished manual file?`

### 4.2 Reading CSV files (all inputs)
The Samooha export, the Pack count and the manual file are all opened by one shared function, `readWorkbook(data)` in `src/core/readWorkbook.ts`. A CSV has no column types, so SheetJS guesses by default, and that changes values: product `00123` became `123` and no longer matched Samooha.

1. **Detect by content, not by file name.** Bytes starting with `50 4B` (.xlsx) or `D0 CF 11 E0` (.xls), or containing a zero byte, go to SheetJS as they are, with the same options as before. Anything else is a text file.
2. **Text files:** decode as UTF-8, with or without a BOM. If the bytes aren't valid UTF-8, decode as Windows-1252 (Excel's plain "CSV"). Then call `XLSX.read(text, { type: 'string', raw: true })`, which keeps every cell as the text in the file.
3. **Text columns stay exactly as written** (apart from trimming and rule 8): Locator, Product, Description, UOM, Batch Number, Remarks. For example `00123`, `1E5`, `0.50`, `1-2`, `TRUE`, `#N/A` and `+639171234567` are not converted.
4. **Quantity** is still a number: `10`, `1,250`, `-3`, `2.5` and `1e3` read as before. Text with a currency sign, percent sign or brackets (`$5`, `5%`, `(5)`) isn't a quantity and is treated like any other text, such as `10 pcs`.
5. **Dates** are read as described in §4.3.
6. Comma, semicolon and tab separators, a `sep=` first line, quoted values and Windows line endings work as before.
7. How .xlsx and .xls files are opened doesn't change. Their text dates also follow §4.3.
8. **Excel text cells:** some systems write a code as `="00123"` so that Excel keeps the leading zeros. In a text file, a cell that is only `="…"` is read as the text between the quotes: `="00123"` → `00123`.
   - It applies to every cell, headers included, before any other rule. A quantity `="10"` is 10, and a date `="31/12/2025"` follows §4.3.
   - Ignore spaces around the cell. A doubled quote inside is one quote: `="5"" pipe"` → `5" pipe`. `=""` is an empty cell.
   - The whole cell must be one quoted text. Anything else stays as written: `=1+1`, `=A1`, `="A"&"B"`, `="00123`.
   - Remove the wrapper once only. The result is text and is never converted to a number or run as a formula.
   - It works the same when the CSV quotes the cell, which looks like `"=""00123"""` in the file.
   - It doesn't apply to .xlsx and .xls files.

### 4.3 Reading text dates (Pack and manual file)
Applies to Mfg Date and Expiry Date cells that hold text. Real Excel dates are always clear and don't use these rules. Samooha's dates are informational (§3 rule 7) and aren't affected.

Excel saves dates to CSV the way they look on screen, so `05/12/2025` can be 5 December or 12 May. The app must never guess between the two.

**Formats**

| Format | Examples | Read as |
|---|---|---|
| Month name | `01-Dec-2025`, `1-Dec-25`, `1 December 2025`, `Dec 1, 2025` | always clear |
| Year first | `2025-12-01`, `2025/12/01`, `2025-12-01 0:00:00` | always clear |
| Excel date number | exactly 5 digits, `45992` | `2025-12-01` |
| Numeric, year last | `31/12/2025`, `5-12-25`, `05.12.2025`, with `/`, `-` or `.` | needs the day/month order, below |
| Anything else | `N/A`, `Dec-25` | not a date: keep the text |

- A time after the date is accepted and ignored. Two-digit years are 20xx.
- **Every result must be a real calendar day.** `45/13/2025`, `2025-13-45` and `Feb 30, 2025` aren't dates: keep the text. Never roll over to another day.
- Don't use JavaScript's `new Date(text)` to read dates. It guesses month first, turns `Dec-25` into 2001 and `Feb 30, 2025` into 2 March.
- The output writer (§7) applies the same calendar check, so a text that only looks like an ISO date is written as text, not as a different day.

**Day/month order, per file.** Look at every numeric year-last date in both date columns of all count rows:

| Date | Meaning |
|---|---|
| Only the first number is above 12 (`31/12/2025`) | clear, and shows the file is **day first** |
| Only the second number is above 12 (`12/31/2025`) | clear, and shows the file is **month first** |
| Both numbers are the same (`05/05/2025`) | clear, but shows nothing about the file |
| Both are 12 or lower, and different (`05/12/2025`) | **unclear** |

| The file has | Unclear dates are read as |
|---|---|
| no unclear dates | nothing to decide |
| clear dates showing one order only | that order |
| no clear date showing an order | what the user picks (`needsChoice`) |
| clear dates showing **both** orders (`mixed`) | what the user picks (`needsChoice`) |

A date that isn't a real calendar day (`31/02/2025`) shows nothing about the order. Clear dates are always read by their own order, whatever the user picks. A wrong pick or a mixed file never changes them.

**Result:** each parser returns `dateInfo: { order: 'dmy' | 'mdy' | null, mixed, needsChoice, unclearCount, example, evidence }` with its rows. `order` is set only when the file itself shows it. `example` is the first unclear date as typed, and `evidence` is the first clear date that shows the order as typed (both null if there is none). Unclear dates keep their text until the order is known. The user's pick is `dateOrder` in the processing settings (Pack) or in the compare request (manual file).

**`dateCheck` issues.** A Pack row has a date issue when, for either date column:
1. the text isn't a date, or
2. the file is `mixed` and the row's unclear date was read using the user's pick.

Each issue records the column, the original text and the date it was read as, if any.

## 5. Processing

### 5.1 Matching key
`key = normalize(locator) + "|" + normalize(product)`, where `normalize` trims, collapses inner whitespace and uppercases. The Samooha index maps each key to its **distinct, non-empty** batch values, in file order.

**Only the exact pair matches.** A batch is never taken from another locator, even when the product is listed there. Example: Pack has `OB1-A02 / HMR11106WHT0L`, but Samooha lists that product only under OB1-A01 and OB1-A04 → the row is `na` and gets a generated batch.

### 5.2 Per-row resolution
The batches below are the key's batches (§5.1).

| Samooha batches | Result | Flag |
|---|---|---|
| exactly 1 | use it | `found` |
| 0 (the Locator + Product pair has no batch) | needs a generated batch | `na` |
| 2 or more | use the **first one listed** in the Samooha file; no user choice | `found` + `multiBatch` |

Example: Samooha lists OB1-A01 / HMR11106WHT0M twice, with `STK-25120001-6` then `STK-25120245-422` → the row gets `STK-25120001-6`. The same part in OB1-A04 gets OB1-A04's own batch, `STK-25120001-26`.

### 5.3 When a row gets a generated (STK) batch
There is no mode switch. Zero-quantity rows never get a batch (§5.6). Any other row gets a generated batch when any of these is true:
1. It is `na` (no Samooha batch for its exact Locator + Product).
2. The user clicked **"Give them STK numbers"** on the duplicate banner and the row is in a duplicate group (§5.5).
3. The user chose **"Replace this batch on all rows"** for its batch (§5.7).
4. The user turned on **"Replace all with STK numbers"** under More options (§5.7). Every row gets one.

Processing options (internal names): `fixDuplicates: boolean` (default false), `replaceAll: boolean` (default false), `bulkReplaced: string[]` (default empty).

### 5.4 Generated batch numbers
- Format: `{prefix}-{n}`, where `prefix` is the stock take name (trimmed, uppercased) and `n` is the counter.
- **Defaults: start number 0, no padding** → `STK-123456789-0`, `-1`, `-2`, …, `-10`. Optional padding setting: none (default), 2 or 3 digits (`String(n).padStart(d,"0")`).
- The counter goes up only for rows that receive a generated batch, in Pack row order. Rows that keep a Samooha batch don't use a number.
- Numbers are recomputed live whenever settings or any of the §5.3 actions change. They are final at download.
- **Name clash check**: if a generated value already exists as a batch anywhere in the Samooha export, flag the row `clash` and show a warning (this happens if a stock take name is reused). Do not block the download.

### 5.5 Duplicate batch check (Samooha import rule)
This replaces the user's spreadsheet formula `=IF(COUNTIF(K:K,K2)>1,"Duplicate","Unique")`, which looked at the batch column alone. The app also compares the locator and the product. There are no settings.
- **Rule:** a row is a duplicate when another output row has the **same locator, the same product and the same batch value**. If any of the three differs, it is not a duplicate. One batch can cover several products and be stored in several places, and Samooha's own export lists them that way.
- A **duplicate group** is all output rows with the same locator + product + batch. Locator and product are compared after `normalize` (§5.1); batch values are compared exactly after trimming.
- Examples (2025 pair, all `PUI-000001495`), none of them duplicates: HMR11066WHT0M in OB1-A04 and OB1-A05 (different locators); OB1-A01 / HMH11013BLK28 and HMH11013BLK38 (different products).
- In practice this means the Pack file lists the same Locator + Product twice. `duplicateRow` (§5.6) is broader: it also counts N/A and zero-quantity rows.
- Rows without a batch, and zero-quantity rows (not exported, §5.6), are never duplicates.
- Computed on the batch values *after* §5.2 and bulk replaces, *before* the duplicate fix and Replace all.
- Every row in a duplicate group is flagged `duplicateBatch`. The flag stays even after the fix, so the user can see which rows were changed.
- **Banner:** when at least one duplicate group exists, show one warning banner above the review table:
  `⚠ {n} rows repeat the same locator, product and batch ({first 3 batch values, then "+ k more"}). Samooha may reject this file.` Each batch value is listed once, even when it has several groups.
  with one button: **Give them STK numbers**.
- **Fix:** clicking the button sets `fixDuplicates = true`. **Every** row of each group (not "keep the first") gets a generated number, in row order, from the same counter as N/A rows. The banner then reads `{n} duplicate rows now have STK numbers.` and the button becomes **Undo**, which sets `fixDuplicates = false`.
- No banner when there are no duplicates. While Replace all is on, the banner is hidden.
- If Samooha rejects a batch that is shared by different products or locators, the user replaces it with **Replace this batch on all rows** (§5.7).

### 5.6 Other flags
| Flag | Condition |
|---|---|
| `zeroQty` | Quantity is 0 or empty. **The row is left out of the downloaded file (Excel and CSV).** It stays in the review table (chip "Zero qty · not exported", Batch Number cell left empty) and in Export exceptions. It gets no batch, uses no STK number and is not counted as a duplicate. |
| `noDescription` | The row has a quantity (not 0 or empty) but its Description in the Pack file is empty or only spaces. A warning only: the row keeps its batch and is downloaded with a blank Description. The review table shows `(blank)` in the Description cell. |
| `dateCheck` | A date needs checking (§4.3): it isn't a real date, or it was unclear in a file that mixes day-first and month-first dates. Zero-quantity rows don't get this flag. A warning only: the row is downloaded, with a text that isn't a date written as typed. |
| `duplicateRow` | The same Locator + Product key appears on 2+ Pack rows |
| `multiBatch` | Samooha had 2+ batches for the row; the first listed was used (§5.2) |

### 5.7 Bulk replace of one batch
In the review table the user can choose **"Replace this batch on all rows"** from a batch cell's menu. Every row with that exact batch then gets a generated number (row order). This is for when Samooha refuses one specific batch value. It can be undone per batch from a "Replaced batches" list above the table. It is also available from the **More options** menu (pick a batch from a list).

**Replace all with STK numbers** is a toggle in the **More options** menu above the table. It is for when Samooha won't accept the batch numbers at all. When it's on, every row gets a generated number in row order, and a small notice reads "All batches replaced with STK numbers" with a **Turn off** link.

### 5.8 UOM (user setting, default `blank`)
- `blank`: write UOM exactly as in the Pack file (normally empty).
- `fill`: fill empty Pack UOM cells from the matched Samooha row. For `na` rows, use the UOM of any Samooha row with the same product; otherwise leave it blank.

### 5.9 Download gate
Nothing blocks the download. Every flag is only a warning. (Before processing, Settings may ask for the date order, §4.3.) This includes any difference found in Compare (§5.10).

### 5.10 Compare with the manual file
`compareWithManual(processedRows, manual, settings)` in `src/core/compare.ts` is a pure function. The **app side** is the current result exactly as it would be downloaded: the §7.1 columns, without zero-quantity rows, and with every fix and bulk replace made so far.

**Pairing rows**
- Rows pair on Locator + Product, using `makeLocatorProductKey` (§5.1). Row order is not compared, so a sorted manual file is fine.
- When a key appears more than once, pair within the key in three passes, each in row order: (1) same batch and same quantity, (2) same batch, (3) whatever is left. Each row is used at most once.

**Results for a paired row.** A row can have several of the first four.

| Result | Condition | To check? |
|---|---|---|
| `batch` | The batches differ, and it is not `stkNumber` | yes |
| `quantity` | The quantities differ | yes |
| `other` | Description, UOM, Mfg Date, Expiry Date or Remarks differ. List each column with both values | yes |
| `stkNumber` | Both sides have a generated number, but not the same one | no |
| `match` | None of the above | no |

**Results for a row without a pair**

| Result | Condition | To check? |
|---|---|---|
| `onlyApp` | The app exports the row, and the manual file doesn't have it | yes |
| `onlyManual` | The manual file has the row, and the app doesn't export it | yes |
| `zeroQty` | The manual file has the row with quantity 0 or empty, and the app left out the same Locator + Product because its quantity is 0 | no |

- An `onlyManual` row whose Locator + Product is a zero-quantity row in the app gets the note `Quantity is 0 in The Pack count, so the app leaves it out.`
- A zero-quantity app row that isn't in the manual file is not listed, because both sides leave it out. Each zero-quantity app row explains at most one manual row.

**`stkNumber`, why it is separate:** generated numbers run in row order, so one extra generated row shifts every number after it. Without this rule, one real difference would look like dozens. A batch difference is `stkNumber` only when all three are true:
1. The app's batch is generated (`isGenerated`).
2. The manual batch is `{prefix}-{digits}`, where `prefix` is the current stock take name. Padding doesn't matter.
3. The manual batch is not the row's own Samooha batch (`samoohaBatch`). Samooha batches can look like `STK-25120001-6` too.

**Comparing values**
- Batch: exact after trimming, as in §5.5.
- Text columns: case-sensitive, after trimming and collapsing inner whitespace.
- Quantity: by number, so `10` equals `10.0`. Empty and 0 are different.
- Dates: by calendar day, whatever the display format. Text that isn't a valid date is compared as text.
- Empty cells equal empty cells. Columns missing from the manual file are skipped (§4.1).

**Order and totals**
- List the app's rows in Pack order, then the `onlyManual` and `zeroQty` rows in manual file order.
- Return a count per result plus `toCheck`, the number of **rows** with at least one "yes" result. A row with two differences counts once in `toCheck` and once in each result count.

**Staying current:** the comparison is recomputed after every `process` run, so it always matches what the Download button would produce.

## 6. UI

The left rail has four entries: Upload, Settings, Compare (optional) and Review & download. An entry can be revisited at any time, and the state is kept while the tab is open.

**Step 1: Upload**
- Two drop zones (click or drag), each accepting .xlsx, .xls or .csv, up to 20 MB.
- After a file is parsed, its card shows: file name, Document # (Samooha), locator count, product row count (Samooha) / count rows (Pack), and a green check list.
- A file that fails to parse shows a specific error (e.g. `Column "Locator" not found in The Pack file`, `No "Part Number" header found — is this a Samooha Locator Count Sheet?`) with a "Replace file" button.
- When a Pack date order was worked out from the file (§4.3), the Pack card says so: `Dates read as day first (from 31/12/2025)` or `Dates read as month first (from 12/31/2025)`. The date shown is the first clear one.
- Continue is enabled when both files have parsed.

**Step 2: Settings**
- Stock take name (text, required; pre-filled from the Samooha Document #; allowed characters `A–Z 0–9 - _`).
- Start number (default 0).
- Padding (None / 2 / 3; default None).
- Live preview of the first generated value, e.g. `STK-123456789-0`.
- UOM: Leave blank / Fill from Samooha.
- **Date order**, shown only when the Pack file's `needsChoice` is true (§4.3). Title: "How are dates written in The Pack file?" Text: `{n} dates can be read two ways, for example {example}.` When the file is `mixed`, add: `This file mixes day-first and month-first dates, so check the rows marked "Check date".`
  - Two options (radio group), each showing the example in full: `Day first: 05-Dec-2025` and `Month first: 12-May-2025`.
  - Nothing is picked in advance. Process is disabled until the user picks, with the hint "Choose how to read the dates."
  - Changing it later updates the result live, like the other settings. Loading another Pack file or Start over clears it.
- "Process" button → Step 4. Compare is optional, so the normal flow skips it.
- **While processing runs**, the button is disabled and reads "Processing…". Only the newest run counts. Choosing a Samooha or Pack file (even one that is rejected or fails to parse) or confirming Start over cancels the current run: its result or error is ignored, it doesn't move the user to another step, and the button goes back to normal at once. The button must never stay on "Processing…" when no run is active.

**Step 3: Compare (optional)**

For double-checking the app's result against the count file made by hand. Rules in §4.1 and §5.10.
- **Left rail:** between Settings and Review & download, label "Compare", sublabel "Optional check". It is enabled when a processed result exists, the same condition as Review & download. It shows the green check only when a manual file is loaded and `toCheck` is 0.
- **Heading:** "Compare with manual file", with the text "Check the file you made by hand against this app's current result, including any batch replacements."
- **Upload card:** one drop zone, the same component, file types and 20 MB limit as Step 1. When loaded, it shows the file name, sheet name, row count and any §4.1 notices, with **Replace file** and **Remove file** buttons. The loaded card shrinks to one line (plus any notices), so the table keeps most of the screen. A parse error shows on the card and clears the previous comparison.
- **Date order for the manual file:** when its own `needsChoice` is true, the same question as in Step 2 shows below the card, titled "How are dates written in the manual file?". The comparison shows only after the user picks. The pick can be changed, and is cleared when the file is replaced or removed, and by Start over. When the order was worked out from the file, the card says so, as in Step 1.
- **Summary** (announced politely to assistive tech), the first one that applies:
  - No Locator + Product in common: `⚠ No rows share a locator and product. Are both files from the same stock take?`
  - `toCheck` > 0: `⚠ {n} rows to check`
  - `toCheck` = 0: `✓ No differences to check`
  - Second line: `{m} rows match · Manual file: {a} rows · This app: {b} rows`. If there are any `stkNumber` rows, add `{k} rows differ only in their STK number. This is normal when the two files number rows in a different order.`
- **Filter chips with counts:** To check, All, Matching, Batch different, Quantity different, Other columns, Only in manual, Only in this app, STK number only, Zero qty. "To check" and "All" always show; the others show only when their count is above 0. The default is "To check" when `toCheck` > 0, otherwise "All". Loading another file resets the filter; a live recompute keeps it unless its chip is gone.
- **Table** (virtualised, same style as Step 4): Locator, Product, Manual batch, App batch, Manual qty, App qty, Result. Differing cells use the warning tone **and** bold text, so colour is never the only signal. The Result column has the result pills, one line per `other` difference (`Mfg Date: 01-Dec-2025 → 01-Jan-2026`, manual → app), any note, and `Manual row {n}`. An empty value next to a filled one shows `(blank)`; the side with no row shows `—`. Dates show as `dd-mmm-yyyy`. The table text can be searched.
- **Empty table:** with no file loaded, show only the upload card. When a filter or search has no rows, show "No rows match this filter."
- **Footer:** "Back" → Settings, and the primary button "Continue to review & download" → Step 4.
- Compare is read-only. To change a batch, the user goes to Step 4; the comparison updates by itself.
- The manual file is kept when the settings or the Step 1 files change. Start over clears it.

**Step 4: Review & download**
- **Duplicate banner** (only when duplicates exist), as specified in §5.5.
- **More options menu** (top right of the table): "Replace a batch on all rows…" and the "Replace all with STK numbers" toggle (§5.7).
- **Date warning** (only when `dateCheck` rows exist), above the table, because the table has no date columns: `⚠ {n} rows have a date to check ({first 3}, then "+ k more").` Each entry reads `OB1-A01 / HMH11013BLK28: Expiry Date 45/13/2025 is not a date` or `…: Mfg Date 05/12/2025 read as 05-Dec-2025`. With one row: `1 row has a date to check`. Announced politely to assistive tech.
- **Filter chips with counts**: All, Found, N/A, Duplicate batch, Zero qty, No description, Check date, Duplicate row, Name clash, Multiple batches. Clicking a chip filters the table.
- **Table columns**: Locator, Product, Description, UOM, Qty, Batch Number, Indicators. Generated batches are shown in the accent colour. Batch cells have the bulk-replace menu (§5.7). Table text can be searched.
- **Total quantity**: directly left of the search box, the sum of Qty for the rows shown, e.g. `Total qty: 1,234`. With a filter or search on, it also shows the overall total: `Total qty: 120 of 1,234`. Empty quantities count as 0. Rows flagged `noDescription` (§5.6) are not counted in either number, although they are still downloaded.
- **Status line**: e.g. "2 rows repeat the same locator, product and batch — Samooha may reject the import", "1 row has a quantity but no description", or "Ready: 74 rows". Only the first that applies is shown: name clash, duplicates, no description, ready.
- **File format choice**: a two-option control directly left of the Download button, **Excel (.xlsx)** and **CSV (.csv)**. Exactly one is selected; the default is Excel. Picking a format only changes the selection; it does not start a download or re-run processing.
  - It is a radio group labelled "File format" for assistive tech: arrow keys move between options, with a visible focus state. It is disabled while a file is being prepared.
  - The selected option uses neutral colours, not the orange accent (the accent is reserved, see below).
  - The choice is kept while the tab is open, including when the user goes back to another step. Start over resets it to Excel. It is not saved anywhere.
- **Download button**: `Download {name}.xlsx` or `Download {name}.csv`, following the selected format. One click downloads one file.
- **CSV formula warning**: shown directly above the footer buttons when CSV is selected and the download has at least one risky cell (§7.4). It is separate from the status line and does not replace it.
  - Text: `⚠ {n} rows have text that Excel could run as a formula ({first 3 rows as "Locator / Product: Column, Column"}, then "+ k more"). Import this CSV straight into Samooha. To view it in Excel, download the .xlsx.` With one row: `1 row has text…`.
  - Warning tone, announced politely to assistive tech. It has no buttons and can't be dismissed. It disappears when Excel is selected or no risky cells remain.
  - It never disables or delays the Download button (§5.9).
- **Export exceptions button**: always a separate .xlsx, whatever format is selected, with only flagged rows plus a `Flags` column. It is never added to the main output.
- **Start over button**: clears all state after a confirm dialog built into the page (no `window.confirm`).

Visual direction: follow the mock-up in the plan link. Neutral aluminium grey surfaces, black text, one orange accent (`#ff4f00`) used only for generated batches and the primary button, Geist font, light and dark theme following the system setting.

## 7. Output file

The user picks the format in Step 4 (§6). Both formats hold the same rows, columns and values; only the file type differs.

### 7.1 Both formats
- Columns in this exact order, header in row 1:
  `Locator | Product | Description | UOM | Quantity | Batch Number | Mfg Date | Expiry Date | Remarks`
- One row per Pack count row, in Pack order, except zero-quantity rows, which are left out (§5.6).
- Other columns are copied from the Pack file unchanged (§5.8 for UOM).
- No formulas, styling, extra sheets or helper columns, so Samooha imports it cleanly.

### 7.2 Excel (.xlsx), the default
- File name: `{stock take name}.xlsx`. One sheet, named with the stock take name (cut to 31 characters; `[]:*?/\` removed).
- Quantity is written as a number. Mfg and Expiry dates are written as real Excel dates with format `dd-mmm-yyyy`.

### 7.3 CSV (.csv)
The format follows the team's existing CSV count file (`fixtures/pack-STK-26120001.csv`).
- File name: `{stock take name}.csv`, MIME type `text/csv;charset=utf-8`.
- Comma-separated, UTF-8 **without** a byte-order mark (BOM), `\n` line endings. A BOM could stop Samooha from recognising the first header, `Locator`.
- Dates are text in the form `01-Dec-2025`. They must never appear as Excel serial numbers (`45992`).
- Quantity is a plain number with no thousands separator. Empty values are empty fields.
- A value containing a comma, double quote or line break is wrapped in double quotes, and inner quotes are doubled.
- Values are written exactly as they are. Nothing is prefixed or escaped for Excel, because that would change what Samooha imports.
- Opening the CSV in Excel and saving it again can change values (e.g. drop leading zeros). Users who want to look at or edit the file in Excel should download the .xlsx.

### 7.4 Formula check (CSV only)
When Excel opens a CSV, it can run a cell that starts with certain characters as a formula (CSV injection, CWE-1236). The .xlsx is not affected, because its cells are stored as text.
- **Risky cell:** a text value of 2 or more characters whose first character is `=`, `+`, `-`, `@`, a tab or a carriage return. A single character on its own, such as a `-` placeholder, is not risky.
- **Checked:** Locator, Product, Description, UOM, Batch Number (Samooha or generated) and Remarks, plus Mfg Date and Expiry Date when they are written as text because they aren't valid dates. Quantity is a number and is not checked.
- Only rows in the download count, so zero-quantity rows are skipped. The result follows the current batches, so it updates when a batch is replaced.
- The app only warns (§6). The CSV values stay exactly as they are (§7.3).
- **Accepted risk:** the warning can't stop someone from opening the CSV in Excel. Changing the values (e.g. adding a leading `'`) was rejected, because Samooha could import the changed text.

## 8. Test fixtures (in `/fixtures`)

| File | What it is |
|---|---|
| `samooha-STK-25120001.xlsx` | Samooha export for the 2025 count, rebuilt in the raw export layout (§3). 8 locators, 74 product rows, Document # STK-25120001 |
| `pack-STK-25120001.xlsx` | The Pack count for the same stock take, 74 rows |
| `samooha-STK-26120001-test.xlsx` | Real 2026 test export. Use it to test parsing, merged cells, and keys with 2 batches (e.g. OB1-A01 / HMR11106WHT0M has `STK-25120001-6` and `STK-25120245-422`) |
| `samooha-STK-26120001-physical.xls` + `pack-STK-26120001.csv` | 2026 export as .xls and its Pack count as .csv. Tests strict Locator + Product matching: 12 found (1 with multiple batches, first listed used), 62 N/A (1 of them zero qty, so 61 generated; 12 have the product only under another locator, e.g. OB1-A02 / HMR11106WHT0L), 0 duplicateBatch |
| `manual-STK-25120001.xlsx` | Manual file for the Compare tab, 73 rows. **Rebuilt** from `expected-replace-batch.json` to stand in for the team's hand-made 2025 file, including its quantity change (OB1-A07 / HMM11136WHT0M 4 → 2). It also has a `Check` column with the old COUNTIF formula, which must be ignored |
| `expected-keep.json` | Default: no actions taken |
| `expected-replace-batch.json` | After "Replace this batch on all rows" for `PUI-000001495` (`bulkReplaced: ["PUI-000001495"]`) |
| `expected-replace-all.json` | With "Replace all with STK numbers" on (`replaceAll: true`) |

Map the `settings.mode` field in these files as `keep` = default, `batch` = `bulkReplaced: ["PUI-000001495"]`, `all` = `replaceAll: true`. All expected files use these settings: name `STK-25120001`, start 0, no padding, UOM `blank`. Each row lists its batch and its flags.

Expected totals for the 2025 pair:
| Scenario | Rows | Generated | Kept Samooha batch |
|---|---|---|---|
| default | 74 (73 downloaded) | 0 | 73 |
| replace batch `PUI-000001495` | 74 (73 downloaded) | 71 | 2 (`SARD-25090065`, `PUI-000001285`) |
| replace all | 74 (73 downloaded) | 73 | 0 |

Flags in every scenario: found 73, na 1, duplicateBatch 0, zeroQty 1, multiBatch 0. The zero-qty row is OB1-A03 / HMR11066WHT0M, which is also the `na` row: it has no batch and is not in the download.

Expected Compare totals for `manual-STK-25120001.xlsx` against the 2025 pair. `other`, `onlyManual`, `onlyApp` and `zeroQty` are 0 in all three:
| Scenario | `match` | `batch` | `stkNumber` | `quantity` | `toCheck` |
|---|---|---|---|---|---|
| default | 2 | 71 | 0 | 1 | 71 (the quantity row is also a batch row) |
| replace batch `PUI-000001495` | 72 | 0 | 0 | 1 | 1 |
| replace all | 54 | 2 | 16 | 1 | 3 |

Note: replacing batch `PUI-000001495` reproduces the team's hand-made legacy output, which also dropped the zero-quantity row. One deliberate difference remains: the legacy file had a manual quantity change (OB1-A07 / HMM11136WHT0M 4 → 2), which the app doesn't reproduce.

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

1. For each of the three scenarios (default, replace batch, replace all), running core `process()` on the 2025 fixture pair produces output identical to its expected JSON (batch values and flags, row by row).
2. Parsing the 2026 test export gives the correct locator for every product row, finds Document # `STK-26120001`, and uses the first listed batch for keys with 2 batches (OB1-A01 / HMR11106WHT0M → `STK-25120001-6`).
3. The downloaded .xlsx (the default format) reopens with the 9 exact headers, numeric quantities and real dates, contains no zero-quantity rows, and its batches match what the review table showed.
4. Changing the start number, padding, the duplicate fix, Replace all or a bulk replace updates the batch numbers immediately and keeps them contiguous in row order.
5. With DevTools open, a full upload → download run makes **zero** network requests after the initial page load.
6. A 10,000-row Pack file processes in under 3 seconds on an office PC, and the table scrolls smoothly.
7. Every error case in §6 shows its message instead of a blank or crashed screen.
8. The UI works with keyboard only, and every control has a visible focus state.
9. With CSV selected, the 2025 pair downloads `STK-25120001.csv` with 74 lines (header + 73 rows). It has no BOM, its first line is the 9 exact headers joined by commas, and its dates read like `01-Dec-2025`. Its values match the .xlsx from the same run, cell by cell.
10. Switching the format changes only the Download button's file name and whether the CSV formula warning (item 11) can show: batches, flags and filters stay the same. The choice survives going to Settings and back, and Start over resets it to Excel.
11. With CSV selected, a downloaded row with `=1+1` in Remarks shows the formula warning naming that row and column. Download still works, and the CSV contains `=1+1` unchanged. Selecting Excel hides the warning. The 2025 pair shows no warning.
12. Two rows are flagged `duplicateBatch`, shown in the banner and changed by "Give them STK numbers" only when locator, product and batch are all the same. If only two of the three match, there is no flag and both rows keep their batch. The 2025 and 2026 pairs both give 0 duplicateBatch rows and no banner.
13. Comparing `manual-STK-25120001.xlsx` with the 2025 pair gives the §8 Compare totals in all three scenarios. After "Replace this batch on all rows" for `PUI-000001495`, the only row to check is OB1-A07 / HMM11136WHT0M, manual 2 and app 4.
14. The comparison updates after a change in Step 4 or Settings without loading the manual file again.
15. Loading, replacing or removing a manual file changes no batch, flag or downloaded value, and makes no network request.
16. A file downloaded from the app (.xlsx or .csv) and loaded as the manual file gives `toCheck` 0 and every row `match`, including text with accents, commas, quotes and leading zeros.
17. A manual file with `#N/A` in Batch Number shows `#N/A`, never `42`. A wrong file, such as the Samooha export, shows the §4.1 error and the rest of the app keeps working.
18. Comparing 10,000 rows takes under 1 second after parsing, and the table scrolls smoothly.
19. A Pack CSV with product `00123` matches Samooha's `00123` and gets its batch. `00123` is also what the review table and both downloads show.
20. `Café` in a Pack, Samooha or manual CSV reads as `Café` when the file is UTF-8 without a BOM, UTF-8 with a BOM, or Windows-1252.
21. In a Pack CSV, the dates `01-Dec-2025`, `1-Dec-25`, `Dec 1, 2025`, `2025-12-01`, `2025-12-01 0:00:00` and `45992` all read as 1 December 2025, without any question.
22. All rows parsed from the existing fixtures (.xlsx, .xls and .csv) are identical before and after v1.11, and every expected JSON still passes unchanged. None of them shows the date question or a `dateCheck` flag.
23. A Pack file with `31/12/2025` and `05/12/2025` downloads `31-Dec-2025` and `05-Dec-2025`, without a question. With `12/31/2025` and `05/12/2025` it downloads `31-Dec-2025` and `12-May-2025`.
24. A Pack file whose only numeric date is `05/12/2025` can't be processed until the user picks an order. Day first gives `05-Dec-2025`, month first gives `12-May-2025`, and changing the pick updates the download.
25. A Pack file with `31/12/2025`, `12/31/2025` and `05/12/2025` asks the question. Only the `05/12/2025` row is flagged `dateCheck`, and the first two are 31 December whatever the user picks.
26. `45/13/2025`, `Feb 30, 2025` and `Dec-25` are flagged `dateCheck` and downloaded exactly as typed, in both formats. No file ever produces a date that isn't in the input.
27. The manual file's order doesn't depend on the Pack's: a month-first manual file and a day-first Pack file with the same calendar dates show no date differences.
28. In a Pack CSV, product `="00123"` matches Samooha's `00123` and gets its batch, whether or not the CSV quotes the cell. The review table and both downloads show `00123`. Samooha and manual CSV files read it the same way. `=1+1` and `="A"&"B"` in Remarks stay as written.
29. Uploading another Samooha or Pack file, or confirming Start over, while processing runs never leaves the button on "Processing…". Once both files are loaded and the settings are valid, Process works without reloading the page, and the cancelled run's result never appears.

## 11. Open items (defaults apply until decided)

1. **Access protection**: Vercel Deployment Protection (which options depend on the plan) or hosting on the company servers managed by Kollab. The build is static either way.
2. **Raw Samooha export format**: confirm it is always .xlsx with the §3 layout. Re-check the parser if the system exports .xls or .csv differently.
3. **Samooha CSV import**: test one downloaded .csv in Samooha before the team relies on it. Confirm that it accepts the file and reads the dates and any accented characters correctly.
4. **Shared batches**: test one import into Samooha with the same batch on different products in one locator, and on different locators. The app no longer warns about either (§5.5). In 2025 the team replaced 71 such rows by hand; find out whether Samooha required that.
5. **Real manual file**: `manual-STK-25120001.xlsx` is rebuilt, not the original. The owner confirmed on 2026-12-14 that hand-made files use the same layout as the app's output (§7.1). Still test Compare with one real file before the team relies on it.

## 12. Out of scope
User accounts, saving or history of runs, editing quantities in the app, connecting directly to Samooha, mobile layout. In Compare: editing either side, copying manual values into the result, exporting the differences, and comparing two uploaded files with each other.

## 13. Changelog

**v1.12 (2026-12-14): Excel text cells in CSV files, and Process no longer gets stuck**
- A CSV cell written as `="00123"` is read as `00123` (§4.2 rule 8). v1.11 kept the `="…"` as part of the code, so the product didn't match Samooha and got a generated batch.
- Loading a file or starting over while processing runs cancels that run properly (§6 Step 2). In v1.11 the button stayed on "Processing…" until the page was reloaded.
- .xlsx and .xls files, dates, matching, numbering and the output layout are unchanged.

**v1.11 (2026-12-14): CSV values are no longer changed, and no date is guessed**
- CSV files are read as plain text with the right encoding, by one function shared by all three parsers (§4.2). Before, a Pack CSV lost leading zeros (`00123` → `123`), turned `1E5` into `100000`, and garbled accents in UTF-8 files without a BOM (`Café` → `CafÃ©`).
- Rows whose product code was changed this way didn't match Samooha, so they were `na` and got a generated batch. They now match.
- Text dates are read day first or month first, worked out per file (§4.3). When the file doesn't show which, the user picks in Settings, or in Compare for the manual file. Before, every numeric date was read as month first: `05/12/2025` always became 12 May, and `31/12/2025` became 12-Jul-2027 in the download.
- New `dateCheck` flag, "Check date" chip and date warning for texts that aren't real dates and for unclear dates in mixed files (§5.6, §6). Such rows are included in Export exceptions.
- Real Excel dates, matching, numbering and the output layout are unchanged.

**v1.10 (2026-12-14): Compare tab**
- New optional Compare entry between Settings and Review & download. It checks a hand-made count file against the app's current result, row by row (§4.1, §5.10, §6).
- Rows that differ only in their generated number are listed separately, because one extra generated row shifts all the numbers after it.
- New warning flag `noDescription` for rows with a quantity but no description (§5.6), with its own filter chip and included in Export exceptions.
- Review & download shows the total quantity beside the search box (§6).
- Review & download is now Step 4. Matching, numbering and both output files are unchanged.

**v1.9 (2026-12-14): batches match on Locator + Product only**
- Removed the product-only fallback from v1.2. When a product was listed under several locators, a row whose own locator wasn't listed got the batch of the first locator in the file, which was often wrong. Such rows are now `na` and get a generated batch (§5.1, §5.2).
- Removed the `otherLocator` flag, its "Other locator" chip and filter.
- 2026 physical pair: found 24 → 12, N/A 50 → 62, generated 49 → 61, multiBatch 5 → 1. 2025 pair: same batches; the zero-quantity row OB1-A03 / HMR11066WHT0M is now `na` instead of `found` + `otherLocator`.

**v1.8 (2026-12-14): duplicates also need the same product**
- A row is a duplicate only when locator, product **and** batch all match another output row (§5.5). Different products that share a batch in one locator are no longer flagged.
- The banner and status line now say "repeat the same locator, product and batch".
- 2026 physical pair: duplicateBatch 3 → 0. 2025 pair: 71 → 0, so the banner no longer appears for it.
- The 2025 legacy output now comes from replacing batch `PUI-000001495` (§5.7), with the same batch numbers as before. `expected-fix-duplicates.json` is renamed `expected-replace-batch.json`, and `duplicateBatch` is removed from all three expected files.

**v1.7 (2026-12-14): duplicates checked per locator**
- A batch is a duplicate only when it is on 2+ rows of the **same locator** (§5.5). Before, any 2 rows with the same batch counted, which flagged rows whose batch came from another locator through the product-only fallback.
- The banner and status line now say "in the same locator".
- 2026 physical pair: duplicateBatch 13 → 3. 2025 pair: no change, so the expected files stay the same.

**v1.6 (2026-12-14): CSV formula warning**
- With CSV selected, the review screen warns when downloaded rows have text that Excel could run as a formula (§6, §7.4). Nothing is blocked, and both output files are unchanged.

**v1.5 (2026-12-14): download as Excel or CSV**
- New "File format" choice beside the Download button: Excel (.xlsx, default) or CSV (.csv) (§6).
- §7 split into rules for both formats, Excel and CSV. The Excel output is unchanged.
- Export exceptions stays .xlsx only.

**v1.4 (2026-12-07): zero-quantity rows left out of the download**
- Rows with quantity 0 or empty are flagged `zeroQty` ("Zero qty · not exported", warning tone) and left out of the downloaded .xlsx (§5.6, §7). They stay in the review table and Export exceptions.
- They get no batch, use no STK number and are not counted as duplicates. 2025 pair: duplicateBatch 72 → 71, fix duplicates generates 71, numbers from `-22` onward are one lower (now matching the legacy file).

**v1.3 (2026-12-07): automatic batch pick, no conflicts**
- When Samooha has 2+ batches for a row (same locator, or via the product fallback), the first one listed is used automatically (§5.2). Choosing was confusing for users.
- Removed the `conflict` flag, the "Choose batch…" dropdown, the Conflict filter chip and the download gate (§5.9).
- New information-only indicator `multiBatch` ("Multiple batches" chip), included in Export exceptions.

**v1.2 (2026-12-07): product-only fallback matching**
- When Locator + Product has no Samooha batch, match on Product alone across all locators (§5.1). One batch → used; 2+ → conflict for the user to choose.
- New indicator `otherLocator` ("Other locator" chip), also included in Export exceptions.
- 2025 expected outputs: OB1-A03 / HMR11066WHT0M now resolves to `PUI-000001495` (default scenario batch and all flags updated in the three expected files).

**v1.1 (2026-12-03): simplified duplicate handling**
- Removed the 3-option "Batch numbers" mode switch (`keep` / `dup` / `all`).
- Removed the "Duplicate key" setting. A duplicate is always the same batch on 2+ rows.
- Added the duplicate banner with a single "Give them STK numbers" / "Undo" button (§5.5).
- Moved "Replace all with STK numbers" into a More options menu, beside "Replace a batch on all rows" (§5.7).
- Expected outputs are unchanged. Only how the user triggers them changed.
