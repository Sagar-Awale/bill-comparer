/**
 * End-to-end orchestration for comparing two bills from the same company.
 */

import { extractPagesFromPdf } from './pdf-reader.mjs';
import { parseBillPair } from './parser.mjs';
import { matchAndDiffItems } from './matcher.mjs';

function sumItemCents(items) {
  return items.reduce((sum, item) => sum + item.cents, 0);
}

/**
 * Compare two already-extracted page sets (useful for testing and browser/Node reuse).
 */
export function compareExtractedBills(pagesOlder, pagesNewer, labels = ['Older bill', 'Newer bill']) {
  const parsed = parseBillPair(pagesOlder, pagesNewer, labels);
  const diff = matchAndDiffItems(parsed.older.items, parsed.newer.items);

  const olderSumCents = sumItemCents(parsed.older.items);
  const newerSumCents = sumItemCents(parsed.newer.items);

  // Compare the printed totals only if both bills have one, never one with a sum.
  const totalSource =
    parsed.older.total && parsed.newer.total ? 'bill-total' : 'sum-of-items';
  const printed = totalSource === 'bill-total';
  const olderTotalCents = printed ? parsed.older.total.cents : olderSumCents;
  const newerTotalCents = printed ? parsed.newer.total.cents : newerSumCents;
  const deltaCents = newerTotalCents - olderTotalCents;

  // How much more the printed totals rose than the lines that could be read.
  const unexplainedCents = Math.max(0, deltaCents - (newerSumCents - olderSumCents));

  // Without any readable charge on one side there is nothing to compare.
  const billsWithoutItems = [parsed.older, parsed.newer]
    .map((bill, index) => (bill.items.length === 0 ? labels[index] : null))
    .filter((label) => label !== null);

  const unreadable = [
    ...parsed.older.unreadable,
    ...parsed.newer.unreadable,
  ];

  return {
    currency: parsed.layout.currency,
    changes: diff.changes,
    unreadable,
    totals: {
      olderCents: olderTotalCents,
      newerCents: newerTotalCents,
      deltaCents,
      unexplainedCents,
      source: totalSource,
    },
    billsWithoutItems,
    counts: {
      olderItems: parsed.older.items.length,
      newerItems: parsed.newer.items.length,
      matchedItems: diff.matchedCount,
      unreadableLines: unreadable.length,
    },
  };
}

/**
 * Compare two raw PDF buffers (Uint8Array or ArrayBuffer) completely locally.
 */
export async function comparePdfBills(olderPdfBytes, newerPdfBytes, options = {}) {
  const { pdfjsLib, workerSrc, labels = ['Older bill', 'Newer bill'] } = options;

  const [olderDoc, newerDoc] = await Promise.all([
    extractPagesFromPdf(olderPdfBytes, { pdfjsLib, workerSrc }),
    extractPagesFromPdf(newerPdfBytes, { pdfjsLib, workerSrc }),
  ]);

  return compareExtractedBills(olderDoc.pages, newerDoc.pages, labels);
}
