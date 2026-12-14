import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';

const FIXTURES_DIR = resolve(process.cwd(), 'fixtures');

test('Compare tab flow: disabled before process, 71 -> 1 row to check, error handling, start over, zero network requests', async ({
  page,
}) => {
  await page.goto('/');
  await page.waitForLoadState('networkidle');

  const postLoadRequests: string[] = [];
  page.on('request', (req) => {
    const url = req.url();
    if (url.startsWith('blob:') || url.startsWith('data:')) return;
    postLoadRequests.push(url);
  });

  // 1. Compare is disabled before Process
  const compareNavButton = page.getByRole('button', { name: /Compare/i });
  await expect(compareNavButton).toBeDisabled();

  // Upload 2025 pair and process
  await page
    .locator('#samooha-file-input')
    .setInputFiles(resolve(FIXTURES_DIR, 'samooha-STK-25120001.xlsx'));
  await expect(page.getByText('Document # STK-25120001')).toBeVisible();

  await page
    .locator('#pack-file-input')
    .setInputFiles(resolve(FIXTURES_DIR, 'pack-STK-25120001.xlsx'));
  await expect(page.getByText('74 count rows')).toBeVisible();

  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(compareNavButton).toBeDisabled();

  await page.getByRole('button', { name: 'Process' }).click();
  await expect(page.getByRole('heading', { name: /Review & download/i })).toBeVisible();
  await expect(compareNavButton).toBeEnabled();

  // Open Compare and load manual-STK-25120001.xlsx -> 71 rows to check
  await compareNavButton.click();
  await expect(page.getByRole('heading', { name: 'Compare with manual file' })).toBeVisible();

  await page
    .locator('#manual-file-input')
    .setInputFiles(resolve(FIXTURES_DIR, 'manual-STK-25120001.xlsx'));

  await expect(page.getByText('71 rows to check')).toBeVisible();
  await expect(page.getByText(/2 rows match · Manual file: 73 rows · This app: 73 rows/)).toBeVisible();

  // 2. In Review, replace PUI-000001495 on all rows and return to Compare without loading again
  await page.getByRole('button', { name: 'Continue to review & download' }).click();
  await page.getByRole('button', { name: 'Batch actions for PUI-000001495' }).first().click();
  await page.getByRole('menuitem', { name: 'Replace this batch on all rows' }).click();
  await expect(page.getByText('71 generated', { exact: true })).toBeVisible();

  await compareNavButton.click();
  await expect(page.getByText('1 row to check')).toBeVisible();
  await expect(page.getByText(/72 rows match · Manual file: 73 rows · This app: 73 rows/)).toBeVisible();

  const row = page.locator('tbody tr').filter({ hasText: 'HMM11136WHT0M' });
  await expect(row).toContainText('OB1-A07');
  await expect(row).toContainText('HMM11136WHT0M');
  await expect(row).toContainText('2');
  await expect(row).toContainText('4');

  // 3. Load the Samooha fixture as the manual file: §4.1 error shows and the app still works
  await page
    .locator('#manual-file-input')
    .setInputFiles(resolve(FIXTURES_DIR, 'samooha-STK-25120001.xlsx'));
  await expect(
    page.getByText(
      'No header row with "Locator", "Product" and "Batch Number" found — is this the finished manual file?',
    ),
  ).toBeVisible();

  // App still works: can continue to Review & download
  await page.getByRole('button', { name: /Continue to review & download/i }).click();
  await expect(page.getByRole('heading', { name: /Review & download/i })).toBeVisible();
  await expect(page.getByText('71 generated', { exact: true })).toBeVisible();

  // 4. Start over clears the manual file
  await page.getByRole('button', { name: 'Start over' }).first().click();
  await page.getByRole('button', { name: 'Clear & start over' }).click();
  await expect(page.getByRole('heading', { name: 'Upload count files' })).toBeVisible();

  await page
    .locator('#samooha-file-input')
    .setInputFiles(resolve(FIXTURES_DIR, 'samooha-STK-25120001.xlsx'));
  await page
    .locator('#pack-file-input')
    .setInputFiles(resolve(FIXTURES_DIR, 'pack-STK-25120001.xlsx'));
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Process' }).click();
  await compareNavButton.click();
  await expect(page.getByText('Click to choose or drag & drop')).toBeVisible();
  await expect(page.getByText(/rows to check/i)).toHaveCount(0);

  // Zero network requests after page load
  const externalOrApiRequests = postLoadRequests.filter(
    (url) => !url.startsWith('http://127.0.0.1:4173/assets/'),
  );
  expect(externalOrApiRequests).toEqual([]);
});
