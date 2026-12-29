/**
 * Matches line items between two bills despite shifts in wording, order, or dates,
 * and filters the output to only what was added, removed, or went up.
 */

const MONTH_RE = /\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b/gi;
const NUMERIC_DATE_RE = /\b(?:\d{4}[-/]\d{1,2}(?:[-/]\d{1,2})?|\d{1,2}[-/]\d{1,2}(?:[-/]\d{2,4})?)\b/g;
const STANDALONE_DAY_YEAR_RE = /\b(?:19|20)\d{2}\b|\b\d{1,2}(?:st|nd|rd|th)\b/gi;

/**
 * Normalize an item label by removing dates, billing periods, and formatting noise.
 */
export function normalizeLabel(label) {
  let s = String(label || '');

  // Remove date ranges like "01/01/2026 - 01/31/2026" or "Jan 1 - Jan 31"
  s = s.replace(NUMERIC_DATE_RE, ' ');
  s = s.replace(MONTH_RE, ' ');
  s = s.replace(STANDALONE_DAY_YEAR_RE, ' ');

  // Remove stray day numbers left between month/date separators (e.g. "( - )" or "1 - 31")
  s = s.replace(/\(\s*[\d\s\-–—to/.,]*\)/gi, ' ');
  s = s.replace(/\b\d{1,2}\s*(?:[-–—]|to)\s*\d{1,2}\b/gi, ' ');

  // Separate letter-number boundaries ("500Mbps" -> "500 mbps")
  s = s.replace(/([a-zA-Z])(\d)/g, '$1 $2').replace(/(\d)([a-zA-Z])/g, '$1 $2');

  // Remove hyphenation between words ("Wi-Fi" -> "wifi" vs "WiFi")
  s = s.replace(/([a-zA-Z])[-']([a-zA-Z])/g, '$1$2');

  // Lowercase, drop remaining punctuation, collapse spaces
  s = s.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
  return s;
}

function tokenize(norm) {
  if (!norm) return [];
  return norm.split(' ').filter(Boolean);
}

function bigrams(str) {
  const compact = str.replace(/\s+/g, '');
  if (compact.length < 2) return compact ? [compact] : [];
  const out = [];
  for (let i = 0; i < compact.length - 1; i++) {
    out.push(compact.slice(i, i + 2));
  }
  return out;
}

function diceCoefficient(listA, listB) {
  if (listA.length === 0 || listB.length === 0) return 0;
  const counts = new Map();
  for (const item of listA) {
    counts.set(item, (counts.get(item) || 0) + 1);
  }
  let matches = 0;
  for (const item of listB) {
    const c = counts.get(item) || 0;
    if (c > 0) {
      matches++;
      counts.set(item, c - 1);
    }
  }
  return (2 * matches) / (listA.length + listB.length);
}

/**
 * Score how likely two line items represent the same recurring charge or discount.
 * Returns a number in [0, 1.05].
 */
export function scoreItemPair(itemA, itemB) {
  // Never match a negative discount/credit with a positive charge
  if ((itemA.cents < 0 && itemB.cents > 0) || (itemA.cents > 0 && itemB.cents < 0)) {
    return 0;
  }

  const normA = normalizeLabel(itemA.name);
  const normB = normalizeLabel(itemB.name);

  if (!normA || !normB) return 0;

  if (normA === normB) {
    // Exact normalized match; slightly prefer same-price pairs when duplicate names exist
    return itemA.cents === itemB.cents ? 1.05 : 1.0;
  }

  const tokensA = tokenize(normA);
  const tokensB = tokenize(normB);
  const tokenDice = diceCoefficient(tokensA, tokensB);
  const bigramDice = diceCoefficient(bigrams(normA), bigrams(normB));

  // Containment check: e.g. "Cloud DVR" inside "Cloud DVR Storage"
  let containment = 0;
  const shorter = tokensA.length <= tokensB.length ? tokensA : tokensB;
  const longerSet = new Set(tokensA.length <= tokensB.length ? tokensB : tokensA);
  if (shorter.length >= 2 && shorter.every((t) => longerSet.has(t))) {
    containment = 0.78 + 0.15 * (shorter.length / longerSet.size);
  }

  let textScore = Math.max(0.55 * tokenDice + 0.45 * bigramDice, containment);

  // Small boost when the price is identical and the wording is already reasonably close
  if (textScore >= 0.35 && itemA.cents === itemB.cents) {
    textScore = Math.min(0.98, textScore + 0.10);
  }

  return textScore;
}

/**
 * Match items from olderItems to newerItems and return only:
 * - added items (present only in newer bill)
 * - removed items (present only in older bill, including ended discounts)
 * - increased items (matched items whose amount went up)
 *
 * Unchanged and decreased items are intentionally excluded from `changes`.
 */
export function matchAndDiffItems(olderItems, newerItems, { matchThreshold = 0.45 } = {}) {
  // Score all candidate pairs
  const pairs = [];
  for (let i = 0; i < olderItems.length; i++) {
    for (let j = 0; j < newerItems.length; j++) {
      const score = scoreItemPair(olderItems[i], newerItems[j]);
      if (score >= matchThreshold) {
        pairs.push({ i, j, score });
      }
    }
  }

  // Greedy 1-to-1 matching by highest similarity score
  pairs.sort((a, b) => b.score - a.score);

  const matchedOld = new Set();
  const matchedNew = new Set();
  const matchedPairs = [];

  for (const pair of pairs) {
    if (matchedOld.has(pair.i) || matchedNew.has(pair.j)) continue;
    matchedOld.add(pair.i);
    matchedNew.add(pair.j);
    matchedPairs.push(pair);
  }

  const changes = [];

  // 1. Items that went up (strictly higher amount in newer bill)
  for (const { i, j, score } of matchedPairs) {
    const oldItem = olderItems[i];
    const newItem = newerItems[j];
    const deltaCents = newItem.cents - oldItem.cents;

    if (deltaCents > 0) {
      changes.push({
        type: 'increased',
        name: newItem.name,
        previousName: oldItem.name !== newItem.name ? oldItem.name : null,
        oldCents: oldItem.cents,
        newCents: newItem.cents,
        deltaCents,
        matchScore: Number(Math.min(1, score).toFixed(2)),
      });
    }
  }

  // 2. Added items (only in newer bill)
  for (let j = 0; j < newerItems.length; j++) {
    if (matchedNew.has(j)) continue;
    const newItem = newerItems[j];
    changes.push({
      type: 'added',
      name: newItem.name,
      previousName: null,
      oldCents: null,
      newCents: newItem.cents,
      deltaCents: newItem.cents,
      matchScore: null,
    });
  }

  // 3. Removed items (only in older bill — e.g. a discount that ended)
  for (let i = 0; i < olderItems.length; i++) {
    if (matchedOld.has(i)) continue;
    const oldItem = olderItems[i];
    changes.push({
      type: 'removed',
      name: oldItem.name,
      previousName: null,
      oldCents: oldItem.cents,
      newCents: null,
      // Impact on the bill: removing a -$15.00 discount raises the bill by +$15.00;
      // removing a $10.00 charge lowers the bill by -$10.00.
      deltaCents: -oldItem.cents,
      matchScore: null,
    });
  }

  // Sort changes by largest upward impact on the bill first
  changes.sort((a, b) => b.deltaCents - a.deltaCents);

  return {
    changes,
    matchedCount: matchedPairs.length,
  };
}

/**
 * Format integer cents with currency symbol.
 */
export function formatCents(cents, currency = '$', { signed = false } = {}) {
  const abs = Math.abs(cents);
  const dollars = (abs / 100).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  if (cents < 0) return `-${currency}${dollars}`;
  if (signed && cents > 0) return `+${currency}${dollars}`;
  return `${currency}${dollars}`;
}
