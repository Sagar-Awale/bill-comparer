import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import { comparePdfBills } from '../src/compare.mjs';
import { looksLikeBrokenAmount, parseAmountToken } from '../src/parser.mjs';
import { buildBillPdf } from './pdf-fixtures.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

async function comparePdfs(olderPdf, newerPdf) {
  return comparePdfBills(olderPdf, newerPdf, { pdfjsLib });
}

test('detects a new fee added on the newer bill', async () => {
  const older = buildBillPdf({
    statementPeriod: 'Jan 1, 2026 - Jan 31, 2026',
    rows: [
      { label: 'Unlimited Mobile Plan', amount: '$50.00' },
      { label: 'State Taxes', amount: '$4.00' },
    ],
    totalAmount: '$54.00',
  });

  const newer = buildBillPdf({
    statementPeriod: 'Feb 1, 2026 - Feb 28, 2026',
    rows: [
      { label: 'Unlimited Mobile Plan', amount: '$50.00' },
      { label: 'Administrative Recovery Fee', amount: '$3.50' },
      { label: 'State Taxes', amount: '$4.00' },
    ],
    totalAmount: '$57.50',
  });

  const result = await comparePdfs(older, newer);

  assert.equal(result.changes.length, 1);
  assert.equal(result.changes[0].type, 'added');
  assert.equal(result.changes[0].name, 'Administrative Recovery Fee');
  assert.equal(result.changes[0].oldCents, null);
  assert.equal(result.changes[0].newCents, 350);
  assert.equal(result.changes[0].deltaCents, 350);
  assert.equal(result.totals.olderCents, 5400);
  assert.equal(result.totals.newerCents, 5750);
  assert.equal(result.totals.deltaCents, 350);
  assert.equal(result.unreadable.length, 0);
});

test('detects a discount that ended as removed with positive bill impact', async () => {
  const older = buildBillPdf({
    statementPeriod: 'Jan 1, 2026 - Jan 31, 2026',
    rows: [
      { label: 'Home Internet 1Gbps', amount: '$80.00' },
      { label: 'AutoPay Promo Discount', amount: '-$15.00' },
    ],
    totalAmount: '$65.00',
  });

  const newer = buildBillPdf({
    statementPeriod: 'Feb 1, 2026 - Feb 28, 2026',
    rows: [
      { label: 'Home Internet 1Gbps', amount: '$80.00' },
    ],
    totalAmount: '$80.00',
  });

  const result = await comparePdfs(older, newer);

  assert.equal(result.changes.length, 1);
  assert.equal(result.changes[0].type, 'removed');
  assert.equal(result.changes[0].name, 'AutoPay Promo Discount');
  assert.equal(result.changes[0].oldCents, -1500);
  assert.equal(result.changes[0].newCents, null);
  assert.equal(result.changes[0].deltaCents, 1500);
  assert.equal(result.totals.deltaCents, 1500);
});

test('matches a renamed item with shifted dates and order without false add/remove', async () => {
  const older = buildBillPdf({
    statementPeriod: 'Jan 1, 2026 - Jan 31, 2026',
    rows: [
      { label: 'Fiber Internet 500Mbps (01/01 - 01/31)', amount: '$65.00' },
      { label: 'Wi-Fi Router Rental (Jan 2026)', amount: '$10.00' },
      { label: 'Cloud DVR Storage', amount: '$12.00' },
    ],
    totalAmount: '$87.00',
  });

  const newer = buildBillPdf({
    statementPeriod: 'Feb 1, 2026 - Feb 28, 2026',
    rows: [
      { label: 'Cloud DVR Storage', amount: '$12.00' },
      { label: 'WiFi Router Equipment Rental (Feb 2026)', amount: '$10.00' },
      { label: 'Fiber Internet 500 Mbps Plan (02/01 - 02/28)', amount: '$65.00' },
    ],
    totalAmount: '$87.00',
  });

  const result = await comparePdfs(older, newer);

  assert.equal(result.changes.length, 0);
  assert.equal(result.counts.matchedItems, 3);
  assert.equal(result.totals.deltaCents, 0);
});

test('detects a price rise (including on a slightly renamed item) and hides decreased/unchanged items', async () => {
  const older = buildBillPdf({
    statementPeriod: 'Jan 1, 2026 - Jan 31, 2026',
    rows: [
      { label: 'Electricity Delivery Charge (01/01 - 01/31)', amount: '$42.00' },
      { label: 'Natural Gas Supply', amount: '$55.00' },
      { label: 'Meter Service Fee', amount: '$8.00' },
    ],
    totalAmount: '$105.00',
  });

  const newer = buildBillPdf({
    statementPeriod: 'Feb 1, 2026 - Feb 28, 2026',
    rows: [
      { label: 'Meter Service Fee', amount: '$8.00' },
      { label: 'Electricity Delivery Charge (02/01 - 02/28)', amount: '$49.50' },
      { label: 'Natural Gas Supply', amount: '$50.00' }, // went down -> should not appear in changes
    ],
    totalAmount: '$107.50',
  });

  const result = await comparePdfs(older, newer);

  assert.equal(result.changes.length, 1);
  assert.equal(result.changes[0].type, 'increased');
  assert.equal(result.changes[0].oldCents, 4200);
  assert.equal(result.changes[0].newCents, 4950);
  assert.equal(result.changes[0].deltaCents, 750);
  assert.equal(result.totals.olderCents, 10500);
  assert.equal(result.totals.newerCents, 10750);
  assert.equal(result.totals.deltaCents, 250);
});

test('reports no changes for two identical bills', async () => {
  const bill = buildBillPdf({
    statementPeriod: 'Jan 1, 2026 - Jan 31, 2026',
    rows: [
      { label: 'Mobile Family Plan', amount: '$90.00' },
      { label: 'Device Protection', amount: '$14.00' },
      { label: 'Paperless Discount', amount: '-$5.00' },
    ],
    totalAmount: '$99.00',
  });

  const result = await comparePdfs(bill, bill);

  assert.equal(result.changes.length, 0);
  assert.equal(result.totals.deltaCents, 0);
  assert.equal(result.unreadable.length, 0);
});

test('surfaces low-confidence lines as unreadable instead of hiding them', async () => {
  const older = buildBillPdf({
    rows: [
      { label: 'Base Broadband', amount: '$60.00' },
      { label: 'Regional Sports Fee', amount: '$8.00' },
    ],
    totalAmount: '$68.00',
  });

  const newer = buildBillPdf({
    rows: [
      { label: 'Base Broadband', amount: '$60.00' },
      { label: 'Regional Sports Fee', amount: '$8.00' },
      { label: 'Regulatory Surcharge', amount: '$4.??' },
    ],
    totalAmount: '$72.50',
  });

  const result = await comparePdfs(older, newer);

  assert.equal(result.unreadable.length, 1);
  assert.match(result.unreadable[0].raw, /Regulatory Surcharge/);
  assert.match(result.unreadable[0].raw, /\$4\.\?\?/);
});

test('learns a different company layout (left-aligned pound amounts) without company-specific rules', async () => {
  const older = buildBillPdf({
    company: 'Thames Energy Ltd',
    labelX: 40,
    amountX: 380,
    rightAlignAmount: false,
    rows: [
      { label: 'Standing Charge (Jan)', amount: '£18.50' },
      { label: 'Unit Rate Usage (Jan)', amount: '£72.00' },
    ],
    totalLabel: 'Balance Due',
    totalAmount: '£90.50',
  });

  const newer = buildBillPdf({
    company: 'Thames Energy Ltd',
    labelX: 40,
    amountX: 380,
    rightAlignAmount: false,
    rows: [
      { label: 'Standing Charge (Feb)', amount: '£20.00' },
      { label: 'Unit Rate Usage (Feb)', amount: '£72.00' },
    ],
    totalLabel: 'Balance Due',
    totalAmount: '£92.00',
  });

  const result = await comparePdfs(older, newer);

  assert.equal(result.currency, '£');
  assert.equal(result.changes.length, 1);
  assert.equal(result.changes[0].type, 'increased');
  assert.equal(result.changes[0].deltaCents, 150);
  assert.equal(result.totals.deltaCents, 150);
});

test('reads decimal commas, a currency sign after the number, and Indian digit groups', async () => {
  const euroBill = (price) =>
    buildBillPdf({
      rows: [
        { label: 'Internet 250', amount: price },
        { label: 'Router', amount: '1.005,00 €' },
        { label: 'Welcome credit', amount: '-15,00 €' },
      ],
    });
  const result = await comparePdfs(euroBill('40,00 €'), euroBill('45,00 €'));

  assert.equal(result.currency, '€');
  assert.equal(result.unreadable.length, 0);
  assert.equal(result.changes.length, 1);
  assert.equal(result.changes[0].oldCents, 4000);
  assert.equal(result.changes[0].newCents, 4500);
  assert.equal(result.totals.olderCents, 4000 + 100500 - 1500);

  const cents = (text) => parseAmountToken(text)?.cents ?? null;
  assert.equal(cents('₹1,20,000.00'), 12000000);
  assert.equal(cents('$1,234.56'), 123456);
  assert.equal(cents('1 234,56 €'), 123456);
  assert.equal(cents('(15,00 €)'), -1500);
  for (const text of ['1,234', '12.5', '1.2.3', '01.02.2026', '$5']) assert.equal(cents(text), null, text);
  assert.ok(looksLikeBrokenAmount('$5'));
  assert.ok(looksLikeBrokenAmount('5 €'));
});

test('compares a charge named "Total ..." but not a section total or a lesser total', async () => {
  const bill = (protection, internet) =>
    buildBillPdf({
      rows: [
        { label: 'Amount Due', amount: `$${70 + protection + internet}.00` },
        { label: 'Unlimited Plan', amount: '$50.00' },
        { label: 'Total Protection Plan', amount: `$${protection}.00` },
        { label: 'Home Internet', amount: `$${internet}.00` },
        { label: 'Streaming', amount: '$20.00' },
        { label: 'Total Home Bundle', amount: `$${20 + internet}.00` },
      ],
      totalLabel: 'Total usage charges',
      totalAmount: '$1.00',
    });
  const result = await comparePdfs(bill(10, 30), bill(15, 33));

  assert.deepEqual(
    result.changes.map((c) => [c.type, c.name, c.deltaCents]),
    [
      ['increased', 'Total Protection Plan', 500],
      ['increased', 'Home Internet', 300],
    ]
  );
  assert.equal(result.totals.olderCents, 11000);
  assert.equal(result.totals.deltaCents, 800);
  assert.equal(result.totals.unexplainedCents, 0);
});

test('names a bill without any readable charge instead of comparing it', async () => {
  const readable = buildBillPdf({
    rows: [{ label: 'Home Internet', amount: '$60.00' }],
    totalAmount: '$60.00',
  });
  const noAmounts = buildBillPdf({ rows: [{ rawOnly: 'Thank you for being a customer.' }] });

  assert.deepEqual((await comparePdfs(readable, noAmounts)).billsWithoutItems, ['Newer bill']);
  assert.deepEqual((await comparePdfs(noAmounts, noAmounts)).billsWithoutItems, [
    'Older bill',
    'Newer bill',
  ]);
  assert.deepEqual((await comparePdfs(readable, readable)).billsWithoutItems, []);
});

test('tells how much of a higher total the readable lines do not explain', async () => {
  const bill = (extraRows, totalAmount) =>
    buildBillPdf({ rows: [{ label: 'Base Broadband', amount: '$60.00' }, ...extraRows], totalAmount });
  const older = bill([], '$60.00');

  const unread = await comparePdfs(older, bill([{ label: 'Surcharge', amount: '$4.??' }], '$64.50'));
  assert.equal(unread.totals.unexplainedCents, 450);

  const explained = await comparePdfs(older, bill([{ label: 'Surcharge', amount: '$4.50' }], '$64.50'));
  assert.equal(explained.totals.unexplainedCents, 0);

  // A printed total is never compared with a sum of lines.
  const noTotal = await comparePdfs(bill([], '$75.00'), bill([], null));
  assert.equal(noTotal.totals.source, 'sum-of-items');
  assert.equal(noTotal.totals.deltaCents, 0);
});

test('compares the generated sample PDFs end-to-end (new fee, ended discount, price rise, renamed unchanged item hidden)', async () => {
  const [jan, feb] = await Promise.all([
    readFile(resolve(root, 'samples/bill-january.pdf')),
    readFile(resolve(root, 'samples/bill-february.pdf')),
  ]);

  const result = await comparePdfs(jan, feb);

  assert.equal(result.totals.olderCents, 7850);
  assert.equal(result.totals.newerCents, 10345);
  assert.equal(result.totals.deltaCents, 2495);
  assert.equal(result.unreadable.length, 0);

  // Only 3 changes should appear: ended discount (+$15), price rise (+$5), new fee (+$4.95).
  // Unchanged items (including renamed Wi-Fi Router Rental and reordered Cloud DVR Storage) are hidden.
  assert.equal(result.changes.length, 3);

  const byType = new Map(result.changes.map((c) => [c.type, c]));
  assert.equal(byType.get('removed')?.name, '12-Month Promo Discount');
  assert.equal(byType.get('removed')?.deltaCents, 1500);

  assert.equal(byType.get('increased')?.oldCents, 6500);
  assert.equal(byType.get('increased')?.newCents, 7000);
  assert.equal(byType.get('increased')?.deltaCents, 500);

  assert.equal(byType.get('added')?.name, 'Network Enhancement Fee');
  assert.equal(byType.get('added')?.deltaCents, 495);
});

test('bundles PDF.js locally and enforces offline CSP with no network calls', async () => {
  const [html, pdfLib, pdfWorker] = await Promise.all([
    readFile(resolve(root, 'public/index.html'), 'utf8'),
    readFile(resolve(root, 'public/vendor/pdf.min.mjs')),
    readFile(resolve(root, 'public/vendor/pdf.worker.min.mjs')),
  ]);

  assert.match(html, /connect-src 'none'/);
  assert.ok(!/https?:\/\//i.test(html), 'index.html should not reference external URLs');
  assert.ok(pdfLib.byteLength > 100_000, 'bundled pdf.min.mjs should exist');
  assert.ok(pdfWorker.byteLength > 100_000, 'bundled pdf.worker.min.mjs should exist');
});
