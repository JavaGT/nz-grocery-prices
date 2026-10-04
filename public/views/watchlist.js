import { el, clear } from '../utils/dom.js';
import { createSkeletonCard, createEmptyState, createErrorState, showRowError } from '../components/card.js';
import { createLedgerTable } from '../components/ledger-table.js';
import { openDetailDialog } from '../components/detail-dialog.js';
import { orderLedgerRows, productToLedgerRow } from './ledger.js';

const EM_DASH = '\u2014';
const MISSING_GLYPH = '\u2205';
const MISSING_WORDS = 'Missing from record';

export function renderWatchlist(container, api) {
  clear(container);
  container.appendChild(el('div', { className: 'view-loading' }, ...Array(4).fill(null).map(() => createSkeletonCard())));

  let entries = [];
  let sort = 'server';

  async function load() {
    try {
      const data = await api.watchlist();
      entries = data || [];
      render();
    } catch (e) {
      if (e.isAuthError) {
        clear(container);
        container.appendChild(createAuthPrompt());
        return;
      }
      clear(container);
      container.appendChild(createErrorState('Could not load watch list.', () => { clear(container); load(); }));
    }
  }

  function render() {
    clear(container);
    container.appendChild(el('h2', { className: 'view-title' }, 'Watch List'));

    if (!entries.length) {
      container.appendChild(createEmptyState('Your watch list is empty', 'Search and add products to keep track of their prices.'));
      return;
    }

    const pairs = entries.map(entry => ({
      entry,
      row: entry.evidence ? productToLedgerRow(entry.evidence) : missingRow(entry),
    }));
    const orderedRows = orderLedgerRows(pairs.map(pair => pair.row), sort);
    const byRow = new Map(pairs.map(pair => [pair.row, pair]));
    const ordered = orderedRows.map(row => byRow.get(row));
    const evidenceById = new Map();
    for (const pair of ordered) {
      if (pair.entry.evidence) evidenceById.set(pair.entry.evidence.id, pair.entry.evidence);
    }

    const table = createLedgerTable(ordered.map(pair => pair.row), {
      sort,
      onSort: (next) => { sort = next; render(); },
      onOpen: (row) => {
        if (row.missing) return;
        const product = evidenceById.get(row.productId);
        if (!product) return;
        openDetailDialog(dialogOffer(product), api);
      },
    });
    appendRemove(table, ordered, api, (id) => {
      entries = entries.filter(entry => entry.id !== id);
      render();
    });
    container.appendChild(table);
  }

  load();
}

// A product that is not in the projection is not "insufficient data" — that
// verdict means we observed it and cannot judge the sale. Missing stays in
// the same table, with words and a glyph, so colour is not the only signal.
function missingRow(entry) {
  const name = entry.label || entry.target_id || entry.targetId || 'Watched item';
  return {
    productId: entry.target_id || entry.targetId || null,
    name,
    store: '',
    payCents: null,
    claimLabel: EM_DASH,
    wasStruck: false,
    verdict: 'missing',
    verdictLabel: MISSING_WORDS,
    verdictGlyph: MISSING_GLYPH,
    evidence: { label: 'Not in the current projection' },
    unit: { label: EM_DASH, rankable: false, reason: 'missing' },
    suspect: false,
    freshness: 'none',
    missing: true,
  };
}

function dialogOffer(product) {
  return {
    productId: product.id,
    productName: product.name,
    retailer: product.retailerId,
    storeName: product.storeName || product.retailerName,
    currentCents: product.cents?.current ?? null,
    regularCents: product.claim ? product.claim.regularCents : null,
    claim: product.claim ?? null,
    baselineCents: product.signal?.baselineCents ?? null,
    observedAt: product.observedAt,
    priceKind: product.priceKind,
    suspect: product.suspect === true,
    sourceLabel: 'Live collection',
  };
}

function childByTag(node, tag) {
  return node.children.find(child => child.tagName === tag);
}

function appendRemove(table, pairs, api, onRemoved) {
  const head = childByTag(childByTag(table, 'THEAD'), 'TR');
  head.appendChild(el('th', { scope: 'col' }, 'Remove'));
  const body = childByTag(table, 'TBODY');
  body.children.forEach((tr, i) => {
    const entry = pairs[i].entry;
    const actions = el('td', { className: 'watchlist-actions' });
    const delBtn = el('button', {
      type: 'button',
      className: 'btn btn-sm btn-danger',
      onClick: async () => {
        try {
          await api.removeWatch(entry.id);
          onRemoved(entry.id);
        } catch (err) {
          if (err.isAuthError) return;
          showRowError(actions, 'Couldn\u2019t remove \u2014 try again');
        }
      },
    }, 'Remove');
    actions.appendChild(delBtn);
    tr.appendChild(actions);
  });
}

function createAuthPrompt() {
  const wrap = el('div', { className: 'auth-prompt' });
  wrap.appendChild(el('h2', { className: 'view-title' }, 'Watch List'));
  wrap.appendChild(el('p', {}, 'Sign in or create an account to save products to your watch list.'));
  wrap.appendChild(el('a', { className: 'btn btn-primary', href: '#settings' }, 'Go to Settings'));
  return wrap;
}
