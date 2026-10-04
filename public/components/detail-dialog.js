import { el, clear } from '../utils/dom.js';
import { formatCents, formatDate, formatShortDate, retailerLabel, retailerColor as rc } from '../utils/format.js';
import { showRowError, clearRowError } from './card.js';

export function openDetailDialog(offer, api) {
  // Retire any dialog still in the DOM. close() (not bare remove()) so the
  // close handler below tears down that dialog's document keydown listener —
  // remove() alone would fire no close event and leak it.
  const existing = document.getElementById('detail-dialog');
  if (existing) {
    if (existing.open) existing.close();
    existing.remove();
  }

  const dialog = el('dialog', { id: 'detail-dialog', className: 'detail-dialog' });
  const overlay = el('div', { className: 'dialog-overlay', onClick: () => dialog.close() });
  dialog.appendChild(overlay);

  const panel = el('div', { className: 'dialog-panel', role: 'document' });

  const closeBtn = el('button', {
    className: 'dialog-close', 'aria-label': 'Close detail',
    onClick: () => dialog.close()
  }, '\u2715');
  panel.appendChild(closeBtn);

  panel.appendChild(el('h2', { className: 'dialog-title' }, offer.productName || 'Product'));

  const meta = el('div', { className: 'dialog-meta' });
  const brandLabel = el('span', { className: 'pc-brandmark', style: `--brand-color:${rc(offer.retailer)}` }, retailerLabel(offer.retailer));
  meta.appendChild(brandLabel);
  meta.appendChild(el('span', { className: 'dialog-store' }, offer.storeName || ''));
  if (offer.priceKind) {
    const kindLabels = { regular: 'Regular', promo: 'Special', member: 'Member price' };
    meta.appendChild(el('span', { className: 'pc-kind' }, kindLabels[offer.priceKind] || offer.priceKind));
  }
  panel.appendChild(meta);

  // Every surface (deals, browse, watchlist) passes `claim` — null when the
  // retailer stated no promotion. There is no claim-less rendering (#251).
  const claim = offer.claim || null;
  const priceRow = el('div', { className: 'dialog-price-row' });
  priceRow.appendChild(el('span', { className: 'dialog-price' }, formatCents(offer.currentCents)));
  const claimWas = claim && offer.regularCents != null && offer.regularCents !== offer.currentCents;
  if (claimWas) {
    priceRow.appendChild(el('span', { className: 'dialog-was' }, formatCents(offer.regularCents)));
    const savePct = claim.savePercent;
    if (savePct != null && savePct > 0) {
      priceRow.appendChild(el('span', { className: 'dialog-save' }, `Save ${savePct}%`));
    }
  } else {
    // No typed promotion: no was-price, no discount — an em-dash.
    priceRow.appendChild(el('span', { className: 'dialog-was dialog-was--none' }, '\u2014'));
  }
  panel.appendChild(priceRow);

  // The record verdict: our own 90-day average, labelled as such. Never a
  // struck was-price, never the retailer's claim (#176).
  if (offer.baselineCents != null && offer.baselineCents !== offer.currentCents) {
    panel.appendChild(el('div', { className: 'dialog-baseline' },
      `Our 90-day average: ${formatCents(offer.baselineCents)} (computed from observed prices, not a retailer price)`));
  }

  if (offer.signalLabel) {
    panel.appendChild(el('div', { className: 'dialog-signal' }, offer.signalLabel));
  }

  if (offer.suspect) {
    panel.appendChild(el('div', { className: 'dialog-signal dialog-audit' },
      '\u26a0 Flagged for audit \u2014 this discount looks implausible'));
  }

  if (claim) {
    // Quote the retailer's typed promotion verbatim, including a MULTIBUY's
    // description/threshold (#177).
    const bits = [claim.type || 'Promotion'];
    if (claim.threshold != null && claim.description) bits.push(claim.description);
    else if (claim.savePercent != null) bits.push(`save ${claim.savePercent}%`);
    panel.appendChild(el('div', { className: 'dialog-promo' }, bits.join(' \u2014 ')));
  }

  const source = el('div', { className: 'dialog-source' });
  source.appendChild(el('strong', {}, 'Price source'));
  source.appendChild(el('span', {}, offer.sourceLabel || 'Live collection'));
  if (offer.observedAt) {
    source.appendChild(el('span', {}, `Observed ${formatRelativeTime(offer.observedAt)}`));
  }
  panel.appendChild(source);

  if (offer.productId) {
    // The only UI path that creates a watch entry (#248): every surface
    // (deals, browse, watchlist) opens this dialog with `api` in hand, so
    // one button here wires the whole Watchtower tier feature.
    const actions = el('div', {
      className: 'dialog-actions',
      // wrap so the failure status takes its own line under the buttons
      style: 'display:flex;flex-wrap:wrap;gap:8px;margin-top:16px',
    });
    // idle -> pending -> watched. The closure flag (not the disabled
    // attribute) is the re-fire guard: it works in every DOM, including
    // test harnesses without attribute->property reflection.
    let watchState = 'idle';
    const watchBtn = el('button', {
      className: 'btn btn-primary',
      style: 'flex:1',
      onClick: async () => {
        if (watchState !== 'idle') return;
        watchState = 'pending';
        try {
          await api.addWatch({
            targetKind: 'product',
            targetId: offer.productId,
            // The server rejects an empty label; a nameless product is
            // labelled by its id rather than 400ing.
            label: offer.productName || offer.productId,
          });
          watchState = 'watched';
          watchBtn.disabled = true;
          watchBtn.textContent = '\u2713 In your watch list';
          // A success after a failed retry takes the failure text with it.
          clearRowError(actions);
        } catch (err) {
          watchState = 'idle';
          // 401 is already surfaced globally (auth:required); anything else
          // says so inline — one message, replaced on repeat failures.
          if (err?.isAuthError) return;
          showRowError(actions, 'Couldn\u2019t add \u2014 try again');
        }
      },
    }, 'Watch price');
    actions.appendChild(watchBtn);
    actions.appendChild(el('button', {
      className: 'btn btn-outline',
      style: 'flex:1',
      onClick: () => { dialog.close(); loadHistory(offer.productId, api); }
    }, 'View price history'));
    panel.appendChild(actions);
  }

  dialog.appendChild(panel);
  document.body.appendChild(dialog);

  dialog.showModal();
  // Escape-to-close on top of <dialog>'s native Esc handling. Torn down on
  // close by any path; previously it removed itself only when it fired, so
  // button/overlay closes leaked one keydown listener + dialog DOM per open.
  const onKeydown = e => {
    if (e.key === 'Escape' && document.getElementById('detail-dialog')) {
      dialog.close();
    }
  };
  dialog.addEventListener('close', () => {
    dialog.remove();
    document.removeEventListener('keydown', onKeydown);
  });
  document.addEventListener('keydown', onKeydown);
  dialog.addEventListener('click', e => { if (e.target === dialog) dialog.close(); });
}

let historyDialog = null;

async function loadHistory(productId, api) {
  if (historyDialog) historyDialog.close();

  const outer = el('dialog', { id: 'history-dialog', className: 'detail-dialog' });
  const overlay = el('div', { className: 'dialog-overlay', onClick: () => outer.close() });
  outer.appendChild(overlay);

  const panel = el('div', { className: 'dialog-panel dialog-panel--wide' });

  const closeBtn = el('button', { className: 'dialog-close', 'aria-label': 'Close history', onClick: () => outer.close() }, '\u2715');
  panel.appendChild(closeBtn);

  const loading = el('div', { className: 'skeleton-block sk-w80', style: 'height:24px;margin-bottom:16px' });
  panel.appendChild(loading);
  outer.appendChild(panel);
  document.body.appendChild(outer);
  outer.showModal();
  historyDialog = outer;

  // Remove the closed dialog from the DOM; a <dialog> only hides on close,
  // so without this every history view left its whole subtree (sparkline SVG
  // + up-to-200-row table) attached to <body> for the rest of the session.
  // The guard keeps an older dialog's late close event from dropping the
  // dialog that replaced it.
  outer.addEventListener('close', () => {
    outer.remove();
    if (historyDialog === outer) historyDialog = null;
  });

  try {
    const data = await api.productHistory(productId);
    clear(panel);
    panel.appendChild(closeBtn);

    // The API returns `series` — one series per store context, each point
    // carrying a scalar effective price. This view used to read `data.points`,
    // a field the API has never returned, so the guard below was always true
    // and every product rendered "no history" (#151).
    const series = (Array.isArray(data.series) ? data.series : [])
      .filter(s => Array.isArray(s.points) && s.points.length > 0);

    if (data.error || series.length === 0) {
      panel.appendChild(el('h2', { className: 'dialog-title' }, 'Price History'));
      panel.appendChild(el('p', { className: 'empty-sub' }, 'No price history available yet.'));
      return;
    }

    panel.appendChild(el('h2', { className: 'dialog-title' }, 'Price History'));

    // One series per store: 0 products span more than one context today, but
    // plotting two stores as a single polyline would invent a trend, so each
    // series gets its own label and its own chart.
    const multi = series.length > 1;
    for (const s of series) {
      if (multi) {
        const label = [retailerLabel(s.retailerId), s.storeName].filter(Boolean).join(' \u2014 ');
        panel.appendChild(el('div', { className: 'history-series-label' }, label));
      }

      if (s.points.length < 2) {
        // One observation is not a trend: say so, never draw a broken line.
        const only = s.points[0];
        panel.appendChild(el('p', { className: 'empty-sub' },
          `One observation on ${formatDate(only.at)} at ${formatCents(only.cents)} \u2014 no trend yet.`));
      } else {
        const chartContainer = el('div', { className: 'chart-container' });
        renderSparkline(chartContainer, s.points);
        panel.appendChild(chartContainer);
      }

      panel.appendChild(buildHistoryTable(s.points));
    }
  } catch (e) {
    clear(panel);
    panel.appendChild(closeBtn);
    panel.appendChild(el('p', { className: 'error-state' }, 'Could not load price history.'));
  }
}

// The retailer's typed promotion, quoted verbatim — never a was-price and
// never a discount re-derived by subtraction (#176/#177).
function claimText(promotion) {
  if (!promotion) return '\u2014';
  const bits = [promotion.type || 'Promotion'];
  if (promotion.threshold != null && promotion.description) bits.push(promotion.description);
  else if (promotion.savePercent != null) bits.push(`save ${promotion.savePercent}%`);
  return bits.join(' \u2014 ');
}

// Unit price is Woolworths-only and some projected display values are garbage
// ("$0.00 / null"): a malformed figure is an em-dash, not a number.
function unitText(comparative) {
  const display = comparative && comparative.display;
  if (!display || String(display).includes('null')) return '\u2014';
  return display;
}

function buildHistoryTable(points) {
  const table = el('table', { className: 'history-table' });
  table.innerHTML = '<thead><tr><th>Date</th><th>Price</th><th>Retailer claim</th><th>Unit price</th></tr></thead>';
  const tbody = el('tbody');
  for (const pt of points) {
    tbody.appendChild(el('tr', {},
      el('td', {}, formatDate(pt.at)),
      el('td', { className: 'td-price' }, formatCents(pt.cents)),
      el('td', { className: 'td-claim' }, claimText(pt.promotion)),
      el('td', { className: 'td-unit' }, unitText(pt.comparative))
    ));
  }
  table.appendChild(tbody);
  return table;
}

function renderSparkline(container, points) {
  if (!points?.length) return false;
  const sorted = [...points].sort((a, b) => new Date(a.at) - new Date(b.at));
  const times = sorted.map(p => new Date(p.at).getTime());
  const vals = sorted.map(p => p.cents);
  // A single observation (or any degenerate span) has no trend: dividing by
  // tMax - tMin = 0 emits `points="NaN,96"` geometry that silently vanishes.
  // Refuse to draw rather than emit a broken or invented line (#151).
  if (sorted.length < 2
    || !times.every(Number.isFinite)
    || !vals.every(Number.isFinite)
    || times[0] === times[times.length - 1]) {
    return false;
  }

  const w = Math.min(container.clientWidth || 600, 600);
  const h = 200;
  const pad = { top: 20, right: 16, bottom: 28, left: 56 };
  const iw = w - pad.left - pad.right;
  const ih = h - pad.top - pad.bottom;

  const tMin = times[0], tMax = times[times.length - 1];
  const yMin = Math.min(...vals), yMax = Math.max(...vals);
  const padY = (yMax - yMin) * 0.1 || 50;
  const yLo = yMin - padY, yHi = yMax + padY;

  const sx = t => pad.left + ((t - tMin) / (tMax - tMin)) * iw;
  const sy = v => pad.top + ih - ((v - yLo) / (yHi - yLo)) * ih;

  let svg = `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" style="max-width:100%;display:block">`;

  const nY = 4;
  for (let i = 0; i <= nY; i++) {
    const v = yLo + (i / nY) * (yHi - yLo);
    const yy = sy(v);
    svg += `<line x1="${pad.left}" y1="${yy}" x2="${pad.left+iw}" y2="${yy}" style="stroke:var(--line)" stroke-dasharray="3,3"/>`;
    svg += `<text x="${pad.left-6}" y="${yy+4}" text-anchor="end" font-size="11" style="fill:var(--muted)">${formatCents(Math.round(v))}</text>`;
  }

  const nX = Math.min(sorted.length - 1, 5);
  for (let i = 0; i <= nX; i++) {
    const idx = Math.round((i / nX) * (sorted.length - 1));
    const xx = sx(times[idx]);
    svg += `<text x="${xx}" y="${pad.top+ih+18}" text-anchor="middle" font-size="10" style="fill:var(--muted)">${formatShortDate(sorted[idx].at)}</text>`;
  }

  const pts = sorted.map(p => `${sx(new Date(p.at).getTime())},${sy(p.cents)}`).join(' ');
  svg += `<polygon points="${pad.left},${pad.top+ih} ${pts} ${pad.left+iw},${pad.top+ih}" style="fill:color-mix(in srgb, var(--verified) 10%, transparent)"/>`;
  svg += `<polyline points="${pts}" fill="none" style="stroke:var(--verified)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;

  const step = Math.max(1, Math.floor(sorted.length / 15));
  sorted.forEach((p, i) => {
    if (i % step !== 0 && i !== sorted.length - 1) return;
    const cx = sx(new Date(p.at).getTime());
    const cy = sy(p.cents);
    svg += `<circle cx="${cx}" cy="${cy}" r="3" style="fill:var(--verified); stroke:var(--card)" stroke-width="1.5"/>`;
  });

  svg += '</svg>';
  container.innerHTML = svg;
  return true;
}

function formatRelativeTime(observedAt) {
  const diff = Date.now() - (typeof observedAt === 'number' ? observedAt : new Date(observedAt).getTime());
  const h = Math.floor(diff / 3600000);
  if (h < 1) return 'just now';
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  return `${d}d ago`;
}
