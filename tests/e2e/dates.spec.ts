import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';

const FIXTURES_DIR = resolve(process.cwd(), 'fixtures');

function csvFile(name: string, content: string) {
  return {
    name,
    mimeType: 'text/csv',
    buffer: Buffer.from(content, 'utf-8'),
  };
}

async function readDownloadText(download: import('@playwright/test').Download): Promise<string> {
  const path = await download.path();
  if (!path) throw new Error('Download path missing');
  return readFileSync(path, 'utf-8');
}

test.describe('Date order and dateCheck UI flows (§6, §10)', () => {
  test('unclear Pack CSV asks date order, disables Process until picked, and updates CSV download live', async ({
    page,
  }) => {
    await page.goto('/');

    await page
      .locator('#samooha-file-input')
      .setInputFiles(resolve(FIXTURES_DIR, 'samooha-STK-25120001.xlsx'));
    await expect(page.getByText('Document # STK-25120001')).toBeVisible();

    await page.locator('#pack-file-input').setInputFiles(
      csvFile(
        'unclear-pack.csv',
        [
          'Locator,Product,Description,UOM,Quantity,Batch Number,Mfg Date,Expiry Date,Remarks',
          'OB1-A01,HMH11013WHB34,Item,Piece,5,,05/12/2025,,',
        ].join('\n'),
      ),
    );
    await expect(page.getByText('1 count rows')).toBeVisible();

    await page.getByRole('button', { name: 'Continue' }).click();

    await expect(
      page.getByRole('heading', { name: 'How are dates written in The Pack file?' }),
    ).toBeVisible();
    const dmyRadio = page.getByRole('radio', { name: 'Day first: 05-Dec-2025' });
    const mdyRadio = page.getByRole('radio', { name: 'Month first: 12-May-2025' });
    await expect(dmyRadio).not.toBeChecked();
    await expect(mdyRadio).not.toBeChecked();
    await expect(page.getByRole('button', { name: 'Process' })).toBeDisabled();

    await dmyRadio.click();
    await expect(dmyRadio).toBeChecked();
    await expect(page.getByRole('button', { name: 'Process' })).toBeEnabled();
    await page.getByRole('button', { name: 'Process' }).click();

    await expect(page.getByRole('heading', { name: /Review & download/i })).toBeVisible();
    await page.getByRole('group', { name: 'File format' }).getByText('CSV (.csv)').click();

    const [csvDownload1] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /Download STK-25120001\.csv/i }).click(),
    ]);
    const csvText1 = await readDownloadText(csvDownload1);
    expect(csvText1).toContain('05-Dec-2025');

    // Return to Settings, pick Month first, return to Review and download again
    await page.getByRole('button', { name: /Settings/i }).click();
    await mdyRadio.click();
    await expect(mdyRadio).toBeChecked();
    await page.getByRole('button', { name: /Review & download/i }).click();

    const [csvDownload2] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /Download STK-25120001\.csv/i }).click(),
    ]);
    const csvText2 = await readDownloadText(csvDownload2);
    expect(csvText2).toContain('12-May-2025');
  });

  test('Pack CSV with 31/12/2025 and 05/12/2025 shows day-first on card and no question in Settings', async ({
    page,
  }) => {
    await page.goto('/');

    await page
      .locator('#samooha-file-input')
      .setInputFiles(resolve(FIXTURES_DIR, 'samooha-STK-25120001.xlsx'));
    await page.locator('#pack-file-input').setInputFiles(
      csvFile(
        'clear-dmy-pack.csv',
        [
          'Locator,Product,Description,UOM,Quantity,Batch Number,Mfg Date,Expiry Date,Remarks',
          'OB1-A01,HMH11013WHB34,Item,Piece,5,,31/12/2025,05/12/2025,',
        ].join('\n'),
      ),
    );

    await expect(page.getByText('Dates read as day first (from 31/12/2025)')).toBeVisible();
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(
      page.getByRole('heading', { name: 'How are dates written in The Pack file?' }),
    ).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Process' })).toBeEnabled();
  });

  test('mixed Pack CSV shows Check date chip and date warning in Review', async ({ page }) => {
    await page.goto('/');

    await page
      .locator('#samooha-file-input')
      .setInputFiles(resolve(FIXTURES_DIR, 'samooha-STK-25120001.xlsx'));
    await page.locator('#pack-file-input').setInputFiles(
      csvFile(
        'mixed-pack.csv',
        [
          'Locator,Product,Description,UOM,Quantity,Batch Number,Mfg Date,Expiry Date,Remarks',
          'OB1-A01,HMH11013WHB34,Item 1,Piece,5,,31/12/2025,12/31/2025,',
          'OB1-A01,HMH11013BLK28,Item 2,Piece,5,,05/12/2025,,',
        ].join('\n'),
      ),
    );

    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByText(/This file mixes day-first and month-first dates/i)).toBeVisible();
    await page.getByRole('radio', { name: 'Day first: 05-Dec-2025' }).click();
    await page.getByRole('button', { name: 'Process' }).click();

    await expect(page.getByText(/1 row has a date to check/i)).toBeVisible();
    await expect(page.getByRole('button', { name: /Check date/i })).toBeVisible();
  });

  test('manual CSV with only 05/12/2025 in Compare shows comparison only after a pick', async ({
    page,
  }) => {
    await page.goto('/');

    await page
      .locator('#samooha-file-input')
      .setInputFiles(resolve(FIXTURES_DIR, 'samooha-STK-25120001.xlsx'));
    await page.locator('#pack-file-input').setInputFiles(
      csvFile(
        'pack-dmy.csv',
        [
          'Locator,Product,Description,UOM,Quantity,Batch Number,Mfg Date,Expiry Date,Remarks',
          'OB1-A01,HMH11013WHB34,Item 1,Piece,5,,31/12/2025,05/12/2025,',
        ].join('\n'),
      ),
    );

    await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByRole('button', { name: 'Process' }).click();

    await page.getByRole('button', { name: /Compare/i }).click();
    await page.locator('#manual-file-input').setInputFiles(
      csvFile(
        'manual-unclear.csv',
        [
          'Locator,Product,Description,UOM,Quantity,Batch Number,Mfg Date,Expiry Date,Remarks',
          'OB1-A01,HMH11013WHB34,Item 1,Piece,5,STK-25120001-0,2025-12-31,05/12/2025,',
        ].join('\n'),
      ),
    );

    await expect(
      page.getByRole('heading', { name: 'How are dates written in the manual file?' }),
    ).toBeVisible();
    await expect(page.getByText(/rows match/i)).toHaveCount(0);

    await page.getByRole('radio', { name: 'Day first: 05-Dec-2025' }).click();
    await expect(page.getByText(/rows match/i)).toBeVisible();
  });

  test('2025 fixtures never show the date order question', async ({ page }) => {
    await page.goto('/');

    await page
      .locator('#samooha-file-input')
      .setInputFiles(resolve(FIXTURES_DIR, 'samooha-STK-25120001.xlsx'));
    await page
      .locator('#pack-file-input')
      .setInputFiles(resolve(FIXTURES_DIR, 'pack-STK-25120001.xlsx'));

    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(
      page.getByRole('heading', { name: 'How are dates written in The Pack file?' }),
    ).toHaveCount(0);
    await page.getByRole('button', { name: 'Process' }).click();

    await page.getByRole('button', { name: /Compare/i }).click();
    await page
      .locator('#manual-file-input')
      .setInputFiles(resolve(FIXTURES_DIR, 'manual-STK-25120001.xlsx'));
    await expect(page.getByText(/71 rows to check/i)).toBeVisible();
    await expect(
      page.getByRole('heading', { name: 'How are dates written in the manual file?' }),
    ).toHaveCount(0);
  });
});
