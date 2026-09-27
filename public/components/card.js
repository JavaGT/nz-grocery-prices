import { el } from '../utils/dom.js';
import { formatCents, formatDropPercent, formatRelativeTime, formatShortDate, freshnessLevel, retailerColor as rc, retailerLabel } from '../utils/format.js';

// The record verdict is record-scoped, never "all-time": show the ACTUAL
// observed bounds the verdict rests on ("Aug 27–Sep 26"), taken from the
// signal's own evidence (#178). Returns null when the evidence is absent.
function observedRangeLabel(observed) {
  if (!observed || !observed.from) return null;
  const from = formatShortDate(observed.from);
  const to = observed.to ? formatShortDate(observed.to) : null;
  return to && to !== from ? `${from}\u2013${to}` : from;
}

// Badge text for a materialised record verdict (#178/#160). Shared by the
// deals grid and the browse Ledger so the two surfaces label one verdict the
// same way. Returns null when there is no signal to label.
export function signalLabel(signal) {
  if (!signal) return null;
  if (signal.kind === 'advertised_only') return 'On special';
  if (signal.kind === 'observed_record_low') {
    const range = observedRangeLabel(signal.observed);
    return range ? `Lowest observed \u00b7 ${range}` : 'Lowest observed';
  }
  return 'Price drop';
}

export function createProductCard(offer, opts = {}) {
  const { onClick, onWatch } = opts;
  // Deals cards always pass `claim` (null when the retailer stated no
  // promotion); browse/watchlist cards do not and keep the legacy rendering.
  const claimAware = offer.claim !== undefined;
  const claim = offer.claim || null;
  const dropPct = formatDropPercent(offer.currentCents, offer.regularCents);
  const freshness = freshnessLevel(offer.observedAt);

  const freshnessColors = { fresh: '#075f3b', stale: '#d68a00', old: '#c0392b', none: '#999' };
  const freshnessLabels = { fresh: 'Fresh', stale: '7-14d old', old: '>14d old', none: 'Unknown' };

  const card = el('article', { className: 'product-card', role: 'button', tabindex: '0' });

  const imgWrap = el('div', { className: 'pc-image' });
  const img = el('img', {
    alt: offer.productName || '',
    loading: 'lazy',
  });
  img.addEventListener('error', () => { img.style.display = 'none'; });
  if (offer.imageUrl) img.src = offer.imageUrl;
  else img.style.display = 'none';
  imgWrap.appendChild(img);

  if (!offer.imageUrl) {
    const placeholder = el('div', { className: 'pc-placeholder' },
      el('span', {}, (offer.productName || '?')[0].toUpperCase())
    );
    placeholder.style.setProperty('--brand-color', rc(offer.retailer));
    imgWrap.appendChild(placeholder);
  }

  if (offer.signalLabel) {
    imgWrap.appendChild(el('span', { className: 'pc-signal' }, offer.signalLabel));
  }

  const brandEl = el('span', { className: 'pc-brandmark' });
  brandEl.style.setProperty('--brand-color', rc(offer.retailer));
  brandEl.textContent = retailerLabel(offer.retailer);
  imgWrap.appendChild(brandEl);

  card.appendChild(imgWrap);

  const body = el('div', { className: 'pc-body' });

  const storeLine = el('div', { className: 'pc-storeline' });
  const freshnessDot = el('span', {
    className: 'pc-freshness-dot',
    style: `background:${freshnessColors[freshness]}`,
    title: freshnessLabels[freshness],
  }, '\u00a0');
  storeLine.appendChild(freshnessDot);
  storeLine.appendChild(document.createTextNode(` ${offer.storeName || ''}`));
  body.appendChild(storeLine);

  const title = el('h3', { className: 'pc-title' }, offer.productName || '');
  body.appendChild(title);

  const priceBox = el('div', { className: 'pc-pricebox' });
  priceBox.appendChild(el('span', { className: 'pc-now' }, formatCents(offer.currentCents)));

  if (claimAware) {
    const claimWas = claim && offer.regularCents != null && offer.regularCents !== offer.currentCents;
    if (claimWas) {
      priceBox.appendChild(el('span', {
        className: 'pc-was',
        title: "The retailer's own regular price for this observation",
      }, formatCents(offer.regularCents)));
      // Quote the retailer's own savePercent verbatim; never re-derive it.
      const claimSavePct = claim.savePercent != null ? Math.round(claim.savePercent) : null;
      if (claimSavePct != null && claimSavePct > 0) {
        priceBox.appendChild(el('span', { className: 'pc-save' }, `\u2212${claimSavePct}%`));
      }
    } else {
      // No typed promotion => no was-price and no discount. An em-dash, never
      // a fabricated number (AGENTS.md honesty rules; #176/#177).
      priceBox.appendChild(el('span', { className: 'pc-was pc-was--none' }, '\u2014'));
    }
  } else if (offer.regularCents != null && offer.regularCents !== offer.currentCents) {
    // Legacy surfaces (browse/watchlist) carry a plain regularCents.
    priceBox.appendChild(el('span', { className: 'pc-was' }, formatCents(offer.regularCents)));
    if (dropPct != null && dropPct > 0) {
      priceBox.appendChild(el('span', { className: 'pc-save' }, `\u2212${dropPct}%`));
    }
  }
  if (offer.suspect) {
    priceBox.appendChild(el('span', {
      className: 'pc-audit',
      title: 'Flagged for audit \u2014 this discount looks implausible',
    }, '\u26a0 Audit'));
  }
  body.appendChild(priceBox);

  // The record verdict: our own 90-day average, labelled as a baseline. It is
  // never a struck-through was-price and never presented as the retailer's.
  if (claimAware && offer.baselineCents != null && offer.baselineCents !== offer.currentCents) {
    body.appendChild(el('span', {
      className: 'pc-baseline',
      title: 'Our 90-day average of observed prices \u2014 not a retailer price',
    }, `90-day avg ${formatCents(offer.baselineCents)}`));
  }

  if (offer.priceKind) {
    const kindLabels = { regular: 'Shelf price', promo: 'Special', member: 'Member price' };
    body.appendChild(el('span', { className: 'pc-kind' }, kindLabels[offer.priceKind] || offer.priceKind));
  }

  card.appendChild(body);

  card.addEventListener('click', () => onClick?.(offer));
  card.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick?.(offer); } });

  return card;
}

export function createSkeletonCard() {
  const card = el('div', { className: 'product-card skeleton', 'aria-hidden': 'true' });
  const imgWrap = el('div', { className: 'pc-image sk-img' });
  card.appendChild(imgWrap);
  const body = el('div', { className: 'pc-body' });
  body.appendChild(el('div', { className: 'sk-line sk-w40' }));
  body.appendChild(el('div', { className: 'sk-line sk-w80', style: 'height:18px;margin:8px 0 12px' }));
  body.appendChild(el('div', { className: 'sk-line sk-w30' }));
  card.appendChild(body);
  return card;
}

export function createEmptyState(message, subMessage) {
  const wrap = el('div', { className: 'empty-state' });
  wrap.appendChild(el('p', {}, message));
  if (subMessage) wrap.appendChild(el('p', { className: 'empty-sub' }, subMessage));
  return wrap;
}

export function createErrorState(message, onRetry) {
  const wrap = el('div', { className: 'error-state' });
  wrap.appendChild(el('p', {}, message));
  if (onRetry) {
    wrap.appendChild(el('button', { className: 'btn btn-outline', onClick: onRetry }, 'Try again'));
  }
  return wrap;
}

// Inline failure feedback for a failed destructive row action (remove/delete):
// keep the row, replace any previous message, and say the action did not land.
export function showRowError(item, message) {
  for (const child of [...item.children]) {
    if (child.classList && child.classList.contains('row-error')) child.remove();
  }
  item.appendChild(el('span', {
    className: 'row-error',
    style: 'color:var(--orange);font-size:13px',
    role: 'status',
  }, message));
}

export function createFreshnessBanner(freshness) {
  if (!freshness) return null;
  const { latestCollection, totalStores, storesWithData } = freshness;
  const isStale = !latestCollection || (Date.now() - new Date(latestCollection).getTime()) > 86400000;
  if (!latestCollection && !totalStores) {
    return el('div', { className: 'freshness-banner pending' },
      'Awaiting first price collection \u2014 this can take a few minutes'
    );
  }
  const banner = el('div', { className: `freshness-banner ${isStale ? 'stale' : 'ok'}` });
  if (latestCollection) {
    banner.appendChild(document.createTextNode(`Prices collected ${formatRelativeTime(new Date(latestCollection).getTime())}`));
  }
  if (totalStores != null && storesWithData != null) {
    const pct = totalStores > 0 ? Math.round(storesWithData / totalStores * 100) : 0;
    banner.appendChild(document.createTextNode(` \u00b7 ${storesWithData}/${totalStores} stores with data`));
  }
  return banner;
}
