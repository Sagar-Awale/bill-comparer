/**
 * Layout-based line-item reader for two bills from the same company.
 *
 * Instead of per-company templates, this inspects the shared visual geometry
 * of both bills: it reconstructs rows by Y-coordinate, learns the shared
 * amount column across both bills, extracts (name, amount) line items,
 * identifies totals/subtotals, and surfaces low-confidence rows as unreadable.
 */

const CURRENCY_SYMBOLS = '[$£€₹]';

// Numbers with exactly 2 decimal places, in the common ways of grouping digits
const NUMBER = [
  '\\d{1,3}(?:,\\d{2,3})*,\\d{3}\\.\\d{2}', // 1,234.56 and 1,20,000.00
  '\\d{1,3}(?:[.\\s]\\d{3})+,\\d{2}', // 1.234,56 and 1 234,56
  '\\d+[.,]\\d{2}', // 40.00 and 40,00
].join('|');

// Matches clean money amounts:
//   $45.00, -$15.00, $-15.00, ($15.00), $(15.00), 15.00-, 15.00 CR, 45,00 €
const AMOUNT_RE = new RegExp(
  `^\\s*` +
  `(?<openParen>\\()?` +
  `(?<leadSign>[-+−])?` +
  `(?<curr1>${CURRENCY_SYMBOLS})?\\s*` +
  `(?<midSign>[-+−])?` +
  `(?<num>${NUMBER})` +
  `\\s*(?<trailSign>[-+−])?` +
  `\\s*(?<curr2>${CURRENCY_SYMBOLS})?` +
  `(?<closeParen>\\))?` +
  `(?:\\s*(?<credit>CR|DR))?` +
  `\\s*$`,
  'i'
);

// Matches an amount at the end of a span when label and amount are in one text chunk
const TRAILING_AMOUNT_RE = new RegExp(
  `^(?<label>.+?)(?:\\s{2,}|\\t)(?<amount>\\(?[-+−]?${CURRENCY_SYMBOLS}?\\s*[-+−]?(?:${NUMBER})[-+−]?(?:\\s*${CURRENCY_SYMBOLS})?\\)?(?:\\s*(?:CR|DR))?)$`,
  'i'
);

// Tokens that look like a corrupted or unreadable amount (e.g. "$1?.00", "$XX.99", "$45.0O", "$5", "5 €")
const BROKEN_AMOUNT_RE = new RegExp(
  `(${CURRENCY_SYMBOLS}\\s*(?:\\d|[?X#*OIl.,\\-]{2,})|\\d\\s*${CURRENCY_SYMBOLS}|\\d+[.,]\\d[?X#*OIl]|\\d+[?X#*]+[.,]\\d{2})`,
  'i'
);

const COLUMN_HEADER_RE = /^(amount|charges?|cost|price|total|balance|usd|gbp|eur|inr|subtotal|credit|debit|current\s+charges?)$/i;

// Labels that name a total, from the surest name for the whole bill to the least sure.
const TOTAL_LABELS = [
  /\b(?:total|amount|balance)\s+due\b|\bgrand\s+total\b|\btotal\s+bill\b|\bnew\s+balance\b/i,
  /\btotal\s+(?:new\s+|current\s+)?charges\W*$/i,
  /\btotal\W*$/i,
  /\btotal\s+(?:for|of|this|payable|to\s+pay)\b|\btotal\b.*\b(?:charges?|amount|balance|fees?|tax(?:es)?|vat|gst|hst|incl\w*|excl\w*|credits?|discounts?|savings|adjustments?|payments?|costs?|usage)\b/i,
];

const SUMMARY_IGNORE_RE = /\b(sub-?total|previous\s+balance|prior\s+balance|balance\s+forward|payment(?:s)?\s+(?:received|applied|thank\s+you)|last\s+payment)\b/i;

const GARBLED_LABEL_RE = /^[^a-zA-Z0-9]*$|^(?:[?#*_\-./\\~]+\s*)+$/;

export function parseAmountToken(text) {
  if (typeof text !== 'string') return null;
  const trimmed = text.trim();
  if (!trimmed) return null;

  const match = trimmed.match(AMOUNT_RE);
  if (!match || !match.groups) return null;

  const { openParen, closeParen, leadSign, midSign, trailSign, curr1, curr2, num, credit } = match.groups;
  // Reject mismatched parentheses
  if (Boolean(openParen) !== Boolean(closeParen)) return null;

  // Every accepted number has exactly 2 decimals, so its digits are the cents.
  const digits = Number(num.replace(/\D/g, ''));
  if (!Number.isSafeInteger(digits)) return null;

  const isNegative =
    Boolean(openParen && closeParen) ||
    leadSign === '-' || leadSign === '−' ||
    midSign === '-' || midSign === '−' ||
    trailSign === '-' || trailSign === '−' ||
    (credit && credit.toUpperCase() === 'CR');

  return {
    cents: isNegative ? -digits : digits,
    currency: curr1 || curr2 || null,
    raw: trimmed,
  };
}

export function looksLikeBrokenAmount(text) {
  if (typeof text !== 'string') return false;
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (parseAmountToken(trimmed)) return false;
  return BROKEN_AMOUNT_RE.test(trimmed);
}

/**
 * Group positioned PDF text items into visual rows and column-preserving spans.
 */
export function groupItemsIntoRows(pages, yTolerance = 3.5) {
  const allRows = [];

  for (const page of pages) {
    const sorted = [...page.items].sort((a, b) => {
      if (Math.abs(b.y - a.y) > yTolerance) return b.y - a.y;
      return a.x - b.x;
    });

    const rawRows = [];
    for (const item of sorted) {
      let targetRow = null;
      for (let i = rawRows.length - 1; i >= 0; i--) {
        if (Math.abs(rawRows[i].y - item.y) <= yTolerance) {
          targetRow = rawRows[i];
          break;
        }
        if (rawRows[i].y - item.y > yTolerance * 2) break;
      }
      if (!targetRow) {
        targetRow = { page: page.pageNumber, y: item.y, items: [] };
        rawRows.push(targetRow);
      }
      targetRow.items.push(item);
    }

    for (const rawRow of rawRows) {
      rawRow.items.sort((a, b) => a.x - b.x);

      // Merge horizontally adjacent word items into column spans
      const spans = [];
      for (const item of rawRow.items) {
        const prev = spans[spans.length - 1];
        const gap = prev ? item.x - prev.right : Infinity;
        const mergeThreshold = Math.max(8, (item.height || 10) * 0.9);

        if (prev && gap <= mergeThreshold) {
          const needsSpace = gap > 1.2 && !prev.text.endsWith(' ') && !item.str.startsWith(' ');
          prev.text = `${prev.text}${needsSpace ? ' ' : ''}${item.str}`;
          prev.right = Math.max(prev.right, item.x + item.width);
        } else {
          spans.push({
            text: item.str,
            x: item.x,
            right: item.x + item.width,
            y: item.y,
            height: item.height || 10,
            page: rawRow.page,
          });
        }
      }

      // Split any single span that accidentally merged a label and a trailing amount
      const refinedSpans = [];
      for (const span of spans) {
        const cleaned = span.text.trim();
        if (!cleaned) continue;

        const trailing = cleaned.match(TRAILING_AMOUNT_RE);
        if (trailing && trailing.groups) {
          const label = trailing.groups.label.trim();
          const amount = trailing.groups.amount.trim();
          const ratio = label.length / cleaned.length;
          const splitX = span.x + (span.right - span.x) * ratio;
          refinedSpans.push({
            ...span,
            text: label,
            right: splitX,
          });
          refinedSpans.push({
            ...span,
            text: amount,
            x: splitX,
          });
        } else {
          refinedSpans.push({ ...span, text: cleaned });
        }
      }

      if (refinedSpans.length > 0) {
        allRows.push({
          page: rawRow.page,
          y: rawRow.y,
          spans: refinedSpans,
          fullText: refinedSpans.map((s) => s.text).join('  '),
        });
      }
    }
  }

  return allRows;
}

/**
 * Learn the shared amount column and currency from both bills together.
 */
export function learnSharedLayout(rowsA, rowsB) {
  const tolerance = 18;
  const amountCandidates = [];
  const currencyCounts = new Map();

  const collect = (rows, billId) => {
    for (const row of rows) {
      for (const span of row.spans) {
        const parsed = parseAmountToken(span.text);
        if (parsed) {
          amountCandidates.push({
            billId,
            x: span.x,
            right: span.right,
            parsed,
          });
          if (parsed.currency) {
            currencyCounts.set(parsed.currency, (currencyCounts.get(parsed.currency) || 0) + 1);
          }
        }
      }
    }
  };

  collect(rowsA, 'A');
  collect(rowsB, 'B');

  // Determine dominant currency across both bills
  let currency = '$';
  let maxCurrencyCount = 0;
  for (const [sym, count] of currencyCounts.entries()) {
    if (count > maxCurrencyCount) {
      maxCurrencyCount = count;
      currency = sym;
    }
  }

  if (amountCandidates.length === 0) {
    return { amountColumn: null, currency };
  }

  // Cluster by right-edge (standard right-aligned amount columns)
  // and by left-edge (left-aligned amount columns), then pick the tightest shared cluster.
  const clusterBy = (key) => {
    const sorted = [...amountCandidates].sort((a, b) => a[key] - b[key]);
    const clusters = [];
    for (const c of sorted) {
      const last = clusters[clusters.length - 1];
      if (last && Math.abs(c[key] - last.center) <= tolerance) {
        last.members.push(c);
        last.center = last.members.reduce((sum, m) => sum + m[key], 0) / last.members.length;
      } else {
        clusters.push({ anchor: key, center: c[key], members: [c] });
      }
    }
    return clusters;
  };

  const allClusters = [...clusterBy('right'), ...clusterBy('x')];

  // Score clusters: prefer clusters present in BOTH bills, with more items,
  // and further to the right (so line-total column beats unit-price column).
  allClusters.sort((a, b) => {
    const aHasBoth = hasBothBills(a.members) ? 1 : 0;
    const bHasBoth = hasBothBills(b.members) ? 1 : 0;
    if (bHasBoth !== aHasBoth) return bHasBoth - aHasBoth;

    // Prefer clusters with a clear count of rows; among similarly-sized columns,
    // prefer the rightmost column (line total).
    const countDiff = b.members.length - a.members.length;
    if (Math.abs(countDiff) > 2) return countDiff;

    const aRight = avg(a.members.map((m) => m.right));
    const bRight = avg(b.members.map((m) => m.right));
    return bRight - aRight;
  });

  const best = allClusters[0];
  const minX = Math.min(...best.members.map((m) => m.x));
  const maxRight = Math.max(...best.members.map((m) => m.right));

  return {
    amountColumn: {
      anchor: best.anchor,
      center: best.center,
      tolerance,
      minX: minX - tolerance,
      maxRight: maxRight + tolerance,
    },
    currency,
  };
}

function hasBothBills(members) {
  let hasA = false;
  let hasB = false;
  for (const m of members) {
    if (m.billId === 'A') hasA = true;
    if (m.billId === 'B') hasB = true;
    if (hasA && hasB) return true;
  }
  return false;
}

function avg(nums) {
  return nums.reduce((s, n) => s + n, 0) / nums.length;
}

function isInAmountColumn(span, amountColumn) {
  if (!amountColumn) return false;
  const edge = amountColumn.anchor === 'right' ? span.right : span.x;
  if (Math.abs(edge - amountColumn.center) <= amountColumn.tolerance) {
    return true;
  }
  // Also accept a span whose center falls inside the learned column band
  const spanCenter = (span.x + span.right) / 2;
  return spanCenter >= amountColumn.minX && spanCenter <= amountColumn.maxRight;
}

/**
 * True if `cents` is exactly the sum of two or more items directly above it.
 */
function addsUpItemsAbove(cents, items) {
  let sum = 0;
  for (let i = items.length - 1; i >= 0; i--) {
    sum += items[i].cents;
    if (sum === cents && i < items.length - 1) return true;
  }
  return false;
}

/**
 * Extract line items, total, and unreadable lines from a single bill's rows
 * using the shared layout learned across both bills.
 */
export function extractBillFromRows(rows, layout, billLabel = 'Bill') {
  const items = [];
  const summaryRows = [];
  const unreadable = [];
  let total = null;
  let totalRank = TOTAL_LABELS.length;

  const { amountColumn, currency } = layout;

  for (const row of rows) {
    const amountSpans = amountColumn
      ? row.spans.filter((s) => isInAmountColumn(s, amountColumn))
      : [];

    if (amountSpans.length > 0) {
      // Take the rightmost span inside the amount column
      const amountSpan = amountSpans[amountSpans.length - 1];
      const leftSpans = row.spans.filter((s) => s !== amountSpan && s.x < amountSpan.x);
      const label = leftSpans.map((s) => s.text).join(' ').trim();

      // Skip table header rows (e.g., "Description   Amount")
      if (COLUMN_HEADER_RE.test(amountSpan.text.trim())) {
        continue;
      }

      // If multiple separate spans landed in the amount column, it's ambiguous
      if (amountSpans.length > 1) {
        unreadable.push({
          bill: billLabel,
          page: row.page,
          raw: row.fullText,
          reason: 'Multiple ambiguous values in amount column',
        });
        continue;
      }

      const parsed = parseAmountToken(amountSpan.text);
      if (!parsed) {
        // Non-numeric text in the amount column of a row that has a label or looks like a broken amount
        if (label || looksLikeBrokenAmount(amountSpan.text)) {
          unreadable.push({
            bill: billLabel,
            page: row.page,
            raw: row.fullText,
            reason: 'Could not read amount',
          });
        }
        continue;
      }

      if (!label || GARBLED_LABEL_RE.test(label) || label.replace(/[^a-zA-Z0-9]/g, '').length < 2) {
        unreadable.push({
          bill: billLabel,
          page: row.page,
          raw: row.fullText,
          reason: 'Could not read item description',
        });
        continue;
      }

      if (SUMMARY_IGNORE_RE.test(label)) {
        summaryRows.push({ name: label, cents: parsed.cents, rawAmount: parsed.raw, page: row.page });
        continue;
      }

      const rank = TOTAL_LABELS.findIndex((re) => re.test(label));
      if (rank !== -1) {
        if (rank <= totalRank) {
          total = { name: label, cents: parsed.cents, rawAmount: parsed.raw, page: row.page };
          totalRank = rank;
        }
        continue;
      }

      // Any other "Total ..." is a section total if it adds up the lines above it.
      // If not, it is a charge like any other, such as "Total Protection Plan".
      if (/\btotal\b/i.test(label) && addsUpItemsAbove(parsed.cents, items)) {
        summaryRows.push({ name: label, cents: parsed.cents, rawAmount: parsed.raw, page: row.page });
        continue;
      }

      items.push({
        name: label,
        cents: parsed.cents,
        rawAmount: parsed.raw,
        page: row.page,
        y: row.y,
      });
      continue;
    }

    // Row has no span in the learned amount column, but check if it contains a broken/corrupted amount
    const hasBroken = row.spans.some((s) => looksLikeBrokenAmount(s.text));
    if (hasBroken) {
      unreadable.push({
        bill: billLabel,
        page: row.page,
        raw: row.fullText,
        reason: 'Could not read amount on this line',
      });
    }
  }

  return {
    items,
    total,
    summaryRows,
    unreadable,
    currency,
  };
}

/**
 * Parse two bills together using their shared visual layout.
 */
export function parseBillPair(pagesA, pagesB, labels = ['Older bill', 'Newer bill']) {
  const rowsA = groupItemsIntoRows(pagesA);
  const rowsB = groupItemsIntoRows(pagesB);
  const layout = learnSharedLayout(rowsA, rowsB);

  const billA = extractBillFromRows(rowsA, layout, labels[0]);
  const billB = extractBillFromRows(rowsB, layout, labels[1]);

  return {
    layout,
    older: billA,
    newer: billB,
  };
}
