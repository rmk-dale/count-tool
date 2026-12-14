import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import * as XLSX from 'xlsx';

const FIXTURES_DIR = resolve(process.cwd(), 'fixtures');

test('full upload → settings → review → download flow with zero network requests', async ({
  page,
}) => {
  await page.goto('/');
  await page.waitForLoadState('networkidle');

  // Track any network requests after initial page load (SPEC §10.5)
  const postLoadRequests: string[] = [];
  page.on('request', (req) => {
    const url = req.url();
    // Ignore blob: URLs (local download) and same-origin worker script lazy-load if any
    if (url.startsWith('blob:') || url.startsWith('data:')) return;
    postLoadRequests.push(url);
  });

  // Step 1: Upload both files
  await page
    .locator('#samooha-file-input')
    .setInputFiles(resolve(FIXTURES_DIR, 'samooha-STK-25120001.xlsx'));
  await expect(page.getByText('Document # STK-25120001')).toBeVisible();
  await expect(page.getByText('74 product rows')).toBeVisible();

  await page
    .locator('#pack-file-input')
    .setInputFiles(resolve(FIXTURES_DIR, 'pack-STK-25120001.xlsx'));
  await expect(page.getByText('74 count rows')).toBeVisible();

  // Continue to Step 2: Settings
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByLabel('Stock take name')).toHaveValue('STK-25120001');
  await expect(page.getByText('STK-25120001-0')).toBeVisible();

  // Process -> Step 3: Review & download
  await page.getByRole('button', { name: 'Process' }).click();
  await expect(page.getByRole('heading', { name: /Review & download/i })).toBeVisible();

  // No duplicate banner appears for 2025 pair under v1.8 (§5.5, §10.12)
  await expect(page.getByRole('button', { name: 'Give them STK numbers' })).toHaveCount(0);
  await expect(page.getByText(/repeat the same locator, product and batch/i)).toHaveCount(0);
  await expect(page.getByText(/Ready: 73 rows to download/i)).toBeVisible();
  await expect(page.getByText('0 generated', { exact: true })).toBeVisible();

  // Total quantity beside the search box follows the shown rows (§6)
  const packSheet = XLSX.read(readFileSync(resolve(FIXTURES_DIR, 'pack-STK-25120001.xlsx')), {
    type: 'buffer',
  }).Sheets['Sheet1']!;
  const packRows = XLSX.utils.sheet_to_json<{ Product: string; Quantity?: number }>(packSheet);
  const sumQty = (rows: typeof packRows) => rows.reduce((sum, r) => sum + (r.Quantity ?? 0), 0);
  const totalQty = sumQty(packRows).toLocaleString('en-US');
  const shownQty = sumQty(packRows.filter((r) => r.Product === 'HMH11013BLK28')).toLocaleString('en-US');
  await expect(page.getByText(`Total qty: ${totalQty}`, { exact: true })).toBeVisible();
  await page.getByLabel('Search table').fill('HMH11013BLK28');
  await expect(
    page.getByText(`Total qty: ${shownQty} of ${totalQty}`, { exact: true }),
  ).toBeVisible();
  await page.getByLabel('Search table').fill('');

  // Replace PUI-000001495 on all rows via the batch cell menu (§5.7)
  await page.getByRole('button', { name: 'Batch actions for PUI-000001495' }).first().click();
  await page.getByRole('menuitem', { name: 'Replace this batch on all rows' }).click();
  await expect(page.getByText('Replaced batches:')).toBeVisible();
  await expect(page.getByText('71 generated', { exact: true })).toBeVisible();

  // Undo bulk replace -> reverts back to 0 generated
  await page.getByRole('button', { name: 'Undo replace for batch PUI-000001495' }).click();
  await expect(page.getByText('0 generated', { exact: true })).toBeVisible();

  // Test More options -> Replace all with STK numbers -> shows notice
  await page.getByRole('button', { name: 'More options' }).click();
  await page.getByRole('menuitemcheckbox', { name: /Replace all with STK numbers/i }).click();
  await expect(page.getByText('All batches replaced with STK numbers')).toBeVisible();
  await expect(page.getByText('73 generated', { exact: true })).toBeVisible();

  // Turn off Replace all -> reverts to 0 generated
  await page.getByRole('button', { name: 'Turn off' }).click();
  await expect(page.getByText('0 generated', { exact: true })).toBeVisible();

  // Re-apply "Replace this batch on all rows" for PUI-000001495 before downloading
  await page.getByRole('button', { name: 'Batch actions for PUI-000001495' }).first().click();
  await page.getByRole('menuitem', { name: 'Replace this batch on all rows' }).click();
  await expect(page.getByText('71 generated', { exact: true })).toBeVisible();

  // Excel (.xlsx) is selected by default
  const formatGroup = page.getByRole('group', { name: 'File format' });
  await expect(formatGroup.getByRole('radio', { name: 'Excel (.xlsx)' })).toBeChecked();

  // Download main .xlsx and inspect it
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: /Download STK-25120001\.xlsx/i }).click(),
  ]);

  expect(download.suggestedFilename()).toBe('STK-25120001.xlsx');
  const downloadPath = await download.path();
  expect(downloadPath).toBeTruthy();

  const wb = XLSX.read(readFileSync(downloadPath!), { type: 'buffer' });
  expect(wb.SheetNames).toEqual(['STK-25120001']);
  const sheet = wb.Sheets['STK-25120001']!;
  const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1 });
  expect(rows[0]).toEqual([
    'Locator',
    'Product',
    'Description',
    'UOM',
    'Quantity',
    'Batch Number',
    'Mfg Date',
    'Expiry Date',
    'Remarks',
  ]);
  expect(rows.length).toBe(74); // zero-qty row left out
  expect(sheet['F2']?.v).toBe('STK-25120001-0');

  // Switch format to CSV (.csv) -> button label updates, download produces .csv with 74 lines
  await formatGroup.getByText('CSV (.csv)').click();
  await expect(formatGroup.getByRole('radio', { name: 'CSV (.csv)' })).toBeChecked();
  await expect(page.getByRole('button', { name: /Download STK-25120001\.csv/i })).toBeVisible();
  await expect(page.getByText(/text that Excel could run as a formula/i)).toHaveCount(0);

  const [csvDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: /Download STK-25120001\.csv/i }).click(),
  ]);
  expect(csvDownload.suggestedFilename()).toBe('STK-25120001.csv');
  const csvPath = await csvDownload.path();
  expect(csvPath).toBeTruthy();
  const csvText = readFileSync(csvPath!, 'utf-8');
  const csvLines = csvText.replace(/\n$/, '').split('\n');
  expect(csvLines[0]).toBe(
    'Locator,Product,Description,UOM,Quantity,Batch Number,Mfg Date,Expiry Date,Remarks',
  );
  expect(csvLines.length).toBe(74);

  // Format choice survives navigating to Settings and back
  await page.getByRole('button', { name: /Settings/i }).click();
  await expect(page.getByLabel('Stock take name')).toBeVisible();
  await page.getByRole('button', { name: /Review & download/i }).click();
  await expect(formatGroup.getByRole('radio', { name: 'CSV (.csv)' })).toBeChecked();
  await expect(page.getByRole('button', { name: /Download STK-25120001\.csv/i })).toBeVisible();

  // Start over resets format back to Excel (.xlsx)
  await page.getByRole('button', { name: 'Start over' }).first().click();
  await page.getByRole('button', { name: 'Clear & start over' }).click();
  await page
    .locator('#samooha-file-input')
    .setInputFiles(resolve(FIXTURES_DIR, 'samooha-STK-25120001.xlsx'));
  await page
    .locator('#pack-file-input')
    .setInputFiles(resolve(FIXTURES_DIR, 'pack-STK-25120001.xlsx'));
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Process' }).click();
  await expect(formatGroup.getByRole('radio', { name: 'Excel (.xlsx)' })).toBeChecked();
  await expect(page.getByRole('button', { name: /Download STK-25120001\.xlsx/i })).toBeVisible();

  // Verify zero external network requests after initial load
  // (Only allow the initial local worker script bundle if loaded lazily on first upload)
  const externalOrApiRequests = postLoadRequests.filter(
    (url) => !url.startsWith('http://127.0.0.1:4173/assets/'),
  );
  expect(externalOrApiRequests).toEqual([]);
});

test('shows CSV formula warning for risky text and exports values unchanged', async ({ page }) => {
  await page.goto('/');
  await page.waitForLoadState('networkidle');

  await page
    .locator('#samooha-file-input')
    .setInputFiles(resolve(FIXTURES_DIR, 'samooha-STK-25120001.xlsx'));
  await expect(page.getByText('Document # STK-25120001')).toBeVisible();

  // Build a small Pack .xlsx in memory with =1+1 stored as a string cell in Remarks
  const packWb = XLSX.utils.book_new();
  const packWs = XLSX.utils.aoa_to_sheet([
    ['Locator', 'Product', 'Description', 'UOM', 'Quantity', 'Mfg Date', 'Expiry Date', 'Remarks'],
    ['OB1-A01', 'PROD-FORMULA', 'Test Item', 'Piece', 5, '', '', '=1+1'],
  ]);
  packWs['H2'] = { t: 's', v: '=1+1' };
  XLSX.utils.book_append_sheet(packWb, packWs, 'Count');
  const packBuffer = Buffer.from(
    XLSX.write(packWb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer,
  );

  await page.locator('#pack-file-input').setInputFiles({
    name: 'pack-formula.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: packBuffer,
  });
  await expect(page.getByText('1 count rows')).toBeVisible();

  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Process' }).click();
  await expect(page.getByRole('heading', { name: /Review & download/i })).toBeVisible();

  const formatGroup = page.getByRole('group', { name: 'File format' });
  await expect(formatGroup.getByRole('radio', { name: 'Excel (.xlsx)' })).toBeChecked();

  // Excel selected: no formula warning
  await expect(page.getByText(/text that Excel could run as a formula/i)).toHaveCount(0);

  // Switch to CSV: warning appears naming Locator, Product and Remarks
  await formatGroup.getByText('CSV (.csv)').click();
  await expect(
    page.getByText(
      /1 row has text that Excel could run as a formula \(OB1-A01 \/ PROD-FORMULA: Remarks\)/,
    ),
  ).toBeVisible();

  // Download button remains enabled and CSV contains =1+1 unchanged
  const downloadBtn = page.getByRole('button', { name: /Download STK-25120001\.csv/i });
  await expect(downloadBtn).toBeEnabled();
  const [csvDownload] = await Promise.all([page.waitForEvent('download'), downloadBtn.click()]);
  const csvPath = await csvDownload.path();
  expect(csvPath).toBeTruthy();
  const csvText = readFileSync(csvPath!, 'utf-8');
  expect(csvText).toContain(',=1+1');
  expect(csvText).not.toContain("'=1+1");

  // Switch back to Excel: warning is gone
  await formatGroup.getByText('Excel (.xlsx)').click();
  await expect(page.getByText(/text that Excel could run as a formula/i)).toHaveCount(0);
});

test('flags duplicate banner only when locator, product and batch all match, and fixes/undoes only those rows', async ({
  page,
}) => {
  await page.goto('/');
  await page.waitForLoadState('networkidle');

  await page
    .locator('#samooha-file-input')
    .setInputFiles(resolve(FIXTURES_DIR, 'samooha-STK-25120001.xlsx'));
  await expect(page.getByText('Document # STK-25120001')).toBeVisible();

  // Same Locator + Product twice (OB1-A01 / HMH11013BLK28) + third row with different product
  // in the same locator and same batch (OB1-A01 / HMH11013BLK38 -> PUI-000001495).
  const packWb = XLSX.utils.book_new();
  const packWs = XLSX.utils.aoa_to_sheet([
    ['Locator', 'Product', 'Description', 'UOM', 'Quantity', 'Mfg Date', 'Expiry Date', 'Remarks'],
    ['OB1-A01', 'HMH11013BLK28', 'Item 1', 'Piece', 5, '', '', ''],
    ['OB1-A01', 'HMH11013BLK28', 'Item 1', 'Piece', 3, '', '', ''],
    ['OB1-A01', 'HMH11013BLK38', 'Item 2', 'Piece', 2, '', '', ''],
  ]);
  XLSX.utils.book_append_sheet(packWb, packWs, 'Count');
  const packBuffer = Buffer.from(
    XLSX.write(packWb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer,
  );

  await page.locator('#pack-file-input').setInputFiles({
    name: 'pack-dups.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: packBuffer,
  });
  await expect(page.getByText('3 count rows')).toBeVisible();

  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Process' }).click();
  await expect(page.getByRole('heading', { name: /Review & download/i })).toBeVisible();

  await expect(
    page.getByText(
      /2 rows repeat the same locator, product and batch \(PUI-000001495\)\. Samooha may reject this file\./i,
    ),
  ).toBeVisible();
  await expect(
    page.getByText(/2 rows repeat the same locator, product and batch — Samooha may reject the import/i),
  ).toBeVisible();
  await expect(page.getByText('0 generated', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Give them STK numbers' }).click();
  await expect(page.getByText('2 duplicate rows now have STK numbers.')).toBeVisible();
  await expect(page.getByText('2 generated', { exact: true })).toBeVisible();
  await expect(page.getByText(/1 from Samooha/)).toBeVisible();
  await expect(page.getByText('STK-25120001-0')).toBeVisible();
  await expect(page.getByText('STK-25120001-1')).toBeVisible();
  await expect(page.getByText('PUI-000001495', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByText('0 generated', { exact: true })).toBeVisible();
  await expect(page.getByText(/3 from Samooha/)).toBeVisible();
  await expect(
    page.getByText(
      /2 rows repeat the same locator, product and batch \(PUI-000001495\)\. Samooha may reject this file\./i,
    ),
  ).toBeVisible();

  // Replace all hides the duplicate banner; turning it off brings the banner back (§5.5)
  await page.getByRole('button', { name: 'More options' }).click();
  await page.getByRole('menuitemcheckbox', { name: /Replace all with STK numbers/i }).click();
  await expect(page.getByText('3 generated', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Give them STK numbers' })).toBeHidden();
  await page.getByRole('button', { name: 'Turn off' }).click();
  await expect(page.getByRole('button', { name: 'Give them STK numbers' })).toBeVisible();
});

test('warns about rows with a quantity but no description', async ({ page }) => {
  await page.goto('/');
  await page
    .locator('#samooha-file-input')
    .setInputFiles(resolve(FIXTURES_DIR, 'samooha-STK-25120001.xlsx'));
  await page.locator('#pack-file-input').setInputFiles({
    name: 'pack.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(
      'Locator,Product,Description,UOM,Quantity,Batch Number,Mfg Date,Expiry Date,Remarks\n' +
        'OB1-A01,HMH11013BLK28,,,10,,,,\n' +
        'OB1-A01,HMH11013BLK38,Has a description,,4,,,,\n' +
        'OB1-A01,HMH11013WHT34,,,0,,,,\n',
    ),
  });
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Process' }).click();

  await expect(page.getByText('1 row has a quantity but no description')).toBeVisible();
  // The row without a description (qty 10) is not counted in the total (§6)
  await expect(page.getByText('Total qty: 4', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: /^No description\s*1$/ }).click();
  const rows = page.locator('tbody tr').filter({ hasText: 'OB1-A01' });
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('HMH11013BLK28');
  await expect(rows).toContainText('(blank)');
  await expect(page.getByText('Total qty: 0 of 4', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /Download STK-25120001\.xlsx/ })).toBeEnabled();
});
