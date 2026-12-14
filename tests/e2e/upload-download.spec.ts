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

  // Duplicate banner appears by default (§5.5)
  await expect(
    page.getByText(/71 rows share a batch number with another row in the same locator \(PUI-000001495\)\. Samooha may reject this file\./i),
  ).toBeVisible();
  await expect(
    page.getByText(/71 rows share a batch in the same locator — Samooha may reject the import/i),
  ).toBeVisible();

  // Click "Give them STK numbers" on the duplicate banner
  await page.getByRole('button', { name: 'Give them STK numbers' }).click();
  await expect(page.getByText('71 duplicate rows now have STK numbers.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Undo' })).toBeVisible();
  await expect(page.getByText(/Ready: 73 rows to download/i)).toBeVisible();
  await expect(page.getByText('71 generated', { exact: true })).toBeVisible();

  // Test Undo -> reverts back to 0 generated (every row has a Samooha batch,
  // OB1-A03 / HMR11066WHT0M via the product-only fallback)
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByText('0 generated', { exact: true })).toBeVisible();

  // Test More options -> Replace all with STK numbers -> hides duplicate banner, shows notice
  await page.getByRole('button', { name: 'More options' }).click();
  await page.getByRole('menuitemcheckbox', { name: /Replace all with STK numbers/i }).click();
  await expect(page.getByText('All batches replaced with STK numbers')).toBeVisible();
  await expect(page.getByText('73 generated', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Give them STK numbers' })).toBeHidden();

  // Turn off Replace all -> duplicate banner returns
  await page.getByRole('button', { name: 'Turn off' }).click();
  await expect(page.getByRole('button', { name: 'Give them STK numbers' })).toBeVisible();

  // Re-apply duplicate fix before downloading
  await page.getByRole('button', { name: 'Give them STK numbers' }).click();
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
