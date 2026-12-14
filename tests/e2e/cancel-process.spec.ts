import { resolve } from 'node:path';
import { expect, Page, test } from '@playwright/test';

const FIXTURES_DIR = resolve(process.cwd(), 'fixtures');

async function installProcessDelayHook(page: Page) {
  await page.addInitScript(`(() => {
    const OrigWorker = globalThis.Worker;
    const protoDesc = Object.getOwnPropertyDescriptor(OrigWorker.prototype, 'onmessage');
    let heldDeliver = null;

    globalThis.__holdNextProcess = true;
    globalThis.__processReplyHeld = false;
    globalThis.__releaseProcessReply = () => {
      if (heldDeliver) {
        const fn = heldDeliver;
        heldDeliver = null;
        globalThis.__processReplyHeld = false;
        fn();
      }
    };

    class DelayedWorker extends OrigWorker {
      constructor(scriptURL, options) {
        super(scriptURL, options);
        this._heldId = null;
        this._userOnMessage = null;
        Object.defineProperty(this, 'onmessage', {
          get: () => this._userOnMessage,
          set: (fn) => {
            this._userOnMessage = fn;
            protoDesc?.set?.call(this, (ev) => {
              const data = ev.data;
              if (this._heldId !== null && data && data.id === this._heldId) {
                this._heldId = null;
                heldDeliver = () => {
                  if (this._userOnMessage) this._userOnMessage.call(this, ev);
                };
                globalThis.__processReplyHeld = true;
                return;
              }
              if (this._userOnMessage) this._userOnMessage.call(this, ev);
            });
          },
          configurable: true,
        });
      }

      postMessage(message, transfer) {
        if (message && message.type === 'process' && globalThis.__holdNextProcess) {
          globalThis.__holdNextProcess = false;
          this._heldId = message.id ?? null;
        }
        if (transfer) {
          super.postMessage(message, transfer);
        } else {
          super.postMessage(message);
        }
      }
    }

    globalThis.Worker = DelayedWorker;
  })()`);
}

async function releaseHeldProcessReply(page: Page) {
  await page.waitForFunction(
    () => (globalThis as unknown as { __processReplyHeld: boolean }).__processReplyHeld === true,
  );
  await page.evaluate(() => {
    (globalThis as unknown as { __releaseProcessReply: () => void }).__releaseProcessReply();
  });
}

test.describe('Cancelling an in-progress Process run (§6 Step 2, §10.29)', () => {
  test('uploading a different Pack file while processing runs cancels it and re-enables Process', async ({
    page,
  }) => {
    await installProcessDelayHook(page);
    await page.goto('/');
    await page.waitForLoadState('networkidle');

    await page
      .locator('#samooha-file-input')
      .setInputFiles(resolve(FIXTURES_DIR, 'samooha-STK-25120001.xlsx'));
    await expect(page.getByText('74 product rows')).toBeVisible();

    await page
      .locator('#pack-file-input')
      .setInputFiles(resolve(FIXTURES_DIR, 'pack-STK-25120001.xlsx'));
    await expect(page.getByText('74 count rows')).toBeVisible();

    await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByRole('button', { name: 'Process' }).click();
    await expect(page.getByRole('button', { name: 'Processing…' })).toBeDisabled();

    // Go back to Upload and upload a different Pack CSV while processing is in flight
    await page.getByRole('button', { name: /Upload/i }).click();
    const newPackCsv = [
      'Locator,Product,Description,UOM,Quantity,Batch Number,Mfg Date,Expiry Date,Remarks',
      'OB9-Z01,NEW-PROD-1,New Item 1,Piece,3,,01-Dec-2025,01-Dec-2026,',
      'OB9-Z02,NEW-PROD-2,New Item 2,Piece,4,,01-Dec-2025,01-Dec-2026,',
    ].join('\n');
    await page.locator('#pack-file-input').setInputFiles({
      name: 'new-pack.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(newPackCsv, 'utf-8'),
    });
    await expect(page.getByText('2 count rows')).toBeVisible();

    // Let the cancelled worker reply arrive; it must be ignored
    await releaseHeldProcessReply(page);
    await expect(page.getByRole('heading', { name: /Review & download/i })).toHaveCount(0);

    // Go to Settings: Process must be enabled (not stuck on Processing…) and work without reload
    await page.getByRole('button', { name: 'Continue' }).click();
    const processBtn = page.getByRole('button', { name: 'Process', exact: true });
    await expect(processBtn).toBeEnabled();
    await processBtn.click();

    await expect(page.getByRole('heading', { name: /Review & download/i })).toBeVisible();
    await expect(page.getByText(/Ready: 2 rows to download/i)).toBeVisible();
    await expect(page.getByText('NEW-PROD-1')).toBeVisible();
    await expect(page.getByText('NEW-PROD-2')).toBeVisible();
    await expect(page.getByText('HMH11013BLK28')).toHaveCount(0);
  });

  test('confirming Start over while processing runs cancels it and allows reprocessing', async ({
    page,
  }) => {
    await installProcessDelayHook(page);
    await page.goto('/');
    await page.waitForLoadState('networkidle');

    await page
      .locator('#samooha-file-input')
      .setInputFiles(resolve(FIXTURES_DIR, 'samooha-STK-25120001.xlsx'));
    await page
      .locator('#pack-file-input')
      .setInputFiles(resolve(FIXTURES_DIR, 'pack-STK-25120001.xlsx'));
    await expect(page.getByText('74 count rows')).toBeVisible();

    await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByRole('button', { name: 'Process' }).click();
    await expect(page.getByRole('button', { name: 'Processing…' })).toBeDisabled();

    // Confirm Start over while processing is running
    await page.getByRole('button', { name: 'Start over' }).first().click();
    await page.getByRole('button', { name: 'Clear & start over' }).click();

    // Let the cancelled worker reply arrive; it must be ignored
    await releaseHeldProcessReply(page);
    await expect(page.getByRole('heading', { name: /Review & download/i })).toHaveCount(0);

    // Load both files again and process them
    await page
      .locator('#samooha-file-input')
      .setInputFiles(resolve(FIXTURES_DIR, 'samooha-STK-25120001.xlsx'));
    const newPackCsv = [
      'Locator,Product,Description,UOM,Quantity,Batch Number,Mfg Date,Expiry Date,Remarks',
      'OB9-Z01,RESTART-1,Restart Item,Piece,2,,01-Dec-2025,01-Dec-2026,',
    ].join('\n');
    await page.locator('#pack-file-input').setInputFiles({
      name: 'restart-pack.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(newPackCsv, 'utf-8'),
    });
    await expect(page.getByText('1 count row')).toBeVisible();

    await page.getByRole('button', { name: 'Continue' }).click();
    const processBtn = page.getByRole('button', { name: 'Process', exact: true });
    await expect(processBtn).toBeEnabled();
    await processBtn.click();

    await expect(page.getByRole('heading', { name: /Review & download/i })).toBeVisible();
    await expect(page.getByText(/Ready: 1 rows to download/i)).toBeVisible();
    await expect(page.getByText('RESTART-1')).toBeVisible();
  });

  test('a rejected file (wrong type) during a run cancels it and does not move to Review', async ({
    page,
  }) => {
    await installProcessDelayHook(page);
    await page.goto('/');
    await page.waitForLoadState('networkidle');

    await page
      .locator('#samooha-file-input')
      .setInputFiles(resolve(FIXTURES_DIR, 'samooha-STK-25120001.xlsx'));
    await page
      .locator('#pack-file-input')
      .setInputFiles(resolve(FIXTURES_DIR, 'pack-STK-25120001.xlsx'));
    await expect(page.getByText('74 count rows')).toBeVisible();

    await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByRole('button', { name: 'Process' }).click();
    await expect(page.getByRole('button', { name: 'Processing…' })).toBeDisabled();

    // Go back to Upload and drop/select a wrong file type
    await page.getByRole('button', { name: /Upload/i }).click();
    await page.locator('#pack-file-input').setInputFiles({
      name: 'notes.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('not a spreadsheet', 'utf-8'),
    });
    await expect(page.getByText(/Unsupported file type|Please upload an \.xlsx, \.xls, or \.csv/i)).toBeVisible();

    // Let the cancelled worker reply arrive; user must NOT move to Review
    await releaseHeldProcessReply(page);
    await expect(page.getByRole('heading', { name: /Review & download/i })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: /Upload/i })).toBeVisible();
  });
});
