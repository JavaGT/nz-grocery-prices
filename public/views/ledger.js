// Pure Ledger row model (#230). No DOM — node tests import this directly.
// The listing wire already carries pay price, the retailer's typed claim,
// the record verdict, observations, and comparative. This maps those into
// the columns a ruled row shows. It does not invent a was-price, a trend,
// or a sortable unit price the archive did not earn.

import { formatCents, formatRelativeTime, formatShortDate, freshnessLevel } from '../utils/format.js';

const EM_DASH = '\u2014';
const ARROW = /[↓▼▾↘↑▲]/;

function claimLabel(claim) {
  if (!claim || claim.type == null || claim.type === '') return EM_DASH;
  if (claim.savePercent == null) return String(claim.type);
  // Quote savePercent as stated. Rounding it is a second, unofficial claim.
  return `${claim.type} \u00b7 ${claim.savePercent}%`;
}

function wasPrice(claim, payCents) {
  if (!claim || claim.regularCents == null) return { text: EM_DASH, struck: false };
  if (payCents != null && claim.regularCents === payCents) return { text: EM_DASH, struck: false };
  return { text: formatCents(claim.regularCents), struck: true };
}

// A comparative is rankable only when it names a measure, its display is not
// the scrape's "$0.00 / null" garbage, and its cents are a real positive
// price. Anything else must not sort as zero.
function classifyUnit(comparative) {
  if (comparative == null) {
    return { rankable: false, cents: null, display: null, label: EM_DASH, reason: 'missing' };
  }
  const display = comparative.display == null ? '' : String(comparative.display);
  const cents = comparative.cents;
  const rankable = comparative.measure != null
    && display.length > 0
    && !display.includes('null')
    && typeof cents === 'number'
    && cents > 0;
  if (!rankable) {
    return { rankable: false, cents: null, display: null, label: 'Unrankable', reason: 'garbage' };
  }
  return { rankable: true, cents, display, label: display, reason: null };
}

function evidenceSpan(observations) {
  // One observation is not a span. An em-dash, not a repeated date.
  if (observations.count < 2 || !observations.from) return EM_DASH;
  const from = formatShortDate(observations.from);
  const to = observations.to ? formatShortDate(observations.to) : null;
  if (!from) return EM_DASH;
  if (!to || to === from) return from;
  return `${from}\u2013${to}`;
}

function recordLowLabel(signal) {
  const observed = signal?.observed;
  if (!observed?.from) return 'Lowest observed';
  const from = formatShortDate(observed.from);
  const to = observed.to ? formatShortDate(observed.to) : null;
  const range = to && to !== from ? `${from}\u2013${to}` : from;
  return range ? `Lowest observed \u00b7 ${range}` : 'Lowest observed';
}

function verdictPresentation(verdict, signal, count) {
  const multi = count >= 2;
  if (verdict === 'insufficient_data') {
    return { label: 'Insufficient data', glyph: '\u25cb', trendArrow: null };
  }
  if (verdict === 'no_discount') {
    return { label: 'No discount', glyph: '\u2013', trendArrow: null };
  }
  if (verdict === 'advertised_only') {
    return { label: 'On special', glyph: '\u203b', trendArrow: null };
  }
  if (verdict === 'observed_record_low') {
    return {
      label: recordLowLabel(signal),
      glyph: '\u25c6',
      trendArrow: multi ? 'down' : null,
    };
  }
  if (verdict === 'history_drop') {
    return {
      label: 'Price drop',
      glyph: multi ? '\u25bc' : '\u25cb',
      trendArrow: multi ? 'down' : null,
    };
  }
  const label = verdict == null || verdict === '' ? 'Insufficient data' : String(verdict);
  return { label, glyph: '\u00b7', trendArrow: null };
}

function observedAge(observedAt) {
  if (!observedAt) return EM_DASH;
  const ms = new Date(observedAt).getTime();
  if (!Number.isFinite(ms)) return EM_DASH;
  return formatRelativeTime(ms) || EM_DASH;
}

export function productToLedgerRow(product) {
  const observations = {
    count: product.observations?.count ?? 0,
    from: product.observations?.from ?? null,
    to: product.observations?.to ?? null,
  };
  const comparative = product.comparative ?? null;
  const claim = product.claim ?? null;
  const payCents = product.cents?.current ?? null;
  const verdict = product.verdict
    || (observations.count < 2 ? 'insufficient_data' : 'no_discount');
  const presentation = verdictPresentation(verdict, product.signal, observations.count);
  // A single observation never earns an arrow, even if a caller forged a
  // drop verdict onto a one-point row.
  if (observations.count < 2) {
    presentation.trendArrow = null;
    if (ARROW.test(presentation.glyph)) presentation.glyph = '\u25cb';
  }
  const was = wasPrice(claim, payCents);
  const observedAt = product.observedAt || null;
  const span = evidenceSpan(observations);

  return {
    productId: product.id,
    name: product.name || '',
    store: product.storeName || product.retailerName || '',
    payCents,
    claim,
    claimLabel: claimLabel(claim),
    wasPrice: was.text,
    wasStruck: was.struck,
    verdict,
    verdictLabel: presentation.label,
    verdictGlyph: presentation.glyph,
    observations,
    evidence: {
      count: observations.count,
      from: observations.from,
      to: observations.to,
      span,
      observedAt,
      label: `${observations.count} obs \u00b7 ${span} \u00b7 ${observedAge(observedAt)}`,
    },
    trendArrow: presentation.trendArrow,
    comparative,
    unit: classifyUnit(comparative),
    suspect: product.suspect === true,
    freshness: freshnessLevel(observedAt),
    signal: product.signal ?? null,
  };
}

// Explicit unit-price order of an already-loaded set. Rankable rows come
// first (cheapest unit first); unrankable rows keep their relative order
// underneath. Any other key — including the default — preserves input
// order, because the server owns the listing order.
export function orderLedgerRows(rows, by = 'server') {
  const copy = rows.slice();
  if (by !== 'unit') return copy;
  return copy
    .map((row, index) => ({ row, index }))
    .sort((a, b) => {
      const ar = a.row.unit?.rankable ? 0 : 1;
      const br = b.row.unit?.rankable ? 0 : 1;
      if (ar !== br) return ar - br;
      if (a.row.unit?.rankable && b.row.unit?.rankable) {
        const diff = a.row.unit.cents - b.row.unit.cents;
        if (diff !== 0) return diff;
      }
      return a.index - b.index;
    })
    .map(item => item.row);
}
