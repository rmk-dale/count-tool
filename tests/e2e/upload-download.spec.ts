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

  // Default mode 'keep': 71 duplicate batch warning
  await expect(
    page.getByText(/71 rows share a batch — Samooha may reject the import/i),
  ).toBeVisible();

  // Switch to 'Fix duplicates' mode
  await page.getByRole('radio', { name: /Fix duplicates/i }).click();
  await expect(page.getByText(/Ready: 74 rows/i)).toBeVisible();
  await expect(page.getByText('72 generated', { exact: true })).toBeVisible();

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
  expect(rows.length).toBe(75);
  expect(sheet['F2']?.v).toBe('STK-25120001-0');

  // Verify zero external network requests after initial load
  // (Only allow the initial local worker script bundle if loaded lazily on first upload)
  const externalOrApiRequests = postLoadRequests.filter(
    (url) => !url.startsWith('http://127.0.0.1:4173/assets/'),
  );
  expect(externalOrApiRequests).toEqual([]);
});
