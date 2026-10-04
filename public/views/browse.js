import { el, clear } from '../utils/dom.js';
import { createProductCard, createSkeletonCard, createEmptyState, createErrorState, signalLabel } from '../components/card.js';
import { createLedgerTable } from '../components/ledger-table.js';
import { openDetailDialog } from '../components/detail-dialog.js';
import { orderLedgerRows, productToLedgerRow } from './ledger.js';

// The API listing row carries the three figures the contract defines (#160):
// the pay price (`cents.current`), the retailer's typed claim, and the record
// verdict, plus observations and comparative. The Ledger row model reads all
// of them. Market cards keep the image arrangement of the same records;
// `claim` is always present (null when the retailer stated no promotion) so
// the card's claim-aware branch renders an em-dash instead of inventing a
// was-price. `suspect` is the server's implausible-discount flag (#179).
export function productToCard(product) {
  return {
    productId: product.id,
    productName: product.name,
    retailer: product.retailerId,
    storeName: product.storeName || product.retailerName,
    currentCents: product.cents?.current ?? null,
    regularCents: product.claim ? product.claim.regularCents : null,
    claim: product.claim ?? null,
    baselineCents: product.signal?.baselineCents ?? null,
    imageUrl: product.imageUrl,
    observedAt: product.observedAt || product.updatedAt,
    priceKind: product.priceKind,
    signalLabel: signalLabel(product.signal),
    suspect: product.suspect ?? false,
    sourceLabel: 'Live collection',
  };
}

export function renderBrowse(container, api, params) {
  clear(container);
  container.appendChild(el('div', { className: 'view-loading' }, ...Array(8).fill(null).map(() => createSkeletonCard())));

  let state = {
    query: params?.q || '',
    retailer: params?.retailer || '',
    category: params?.category || '',
    // Ledger is the face. Market is the same records, image cards. Only the
    // non-default is written into the hash (`arrange=market`, `sort=unit`).
    arrange: params?.arrange === 'market' ? 'market' : 'ledger',
    sort: params?.sort === 'unit' ? 'unit' : 'server',
    limit: 42,
    offset: 0,
    data: null,
    loading: false,
    dirty: false,
  };

  // Chrome (toolbar + results sections) is built once and held by closure
  // reference: re-creating it per render would drop the input's focus, its
  // pending debounce, and the keystrokes it holds.
  let header;
  let nameplate;
  let ledgerBtn;
  let marketBtn;
  let resultsInfo;
  let gridWrap;
  let footer;
  let debounceTimer;

  function ensureChrome() {
    if (header) return;
    clear(container);

    header = el('div', { className: 'browse-header' });
    nameplate = el('h1', { className: 'ledger-nameplate' }, 'Ledger');
    header.appendChild(nameplate);
    const searchForm = el('form', { className: 'browse-search' });
    const input = el('input', {
      name: 'q', 'aria-label': 'Search products',
      placeholder: 'Search products\u2026',
      maxlength: '200',
      value: state.query,
    });
    // Bound at toolbar creation, never at view setup: at setup the
    // container still holds skeleton cards and a selector lookup finds
    // nothing, which left the search box permanently unwired (#200).
    input.addEventListener('input', () => {
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        state.query = input.value;
        state.offset = 0;
        load();
      }, 300);
    });
    searchForm.addEventListener('submit', (e) => {
      e.preventDefault();
      // The submit IS the commit; a pending debounce would re-fetch the
      // same query a second time.
      clearTimeout(debounceTimer);
      state.query = input.value;
      state.offset = 0;
      load();
      pushState();
    });
    searchForm.appendChild(input);
    searchForm.appendChild(el('button', { type: 'submit' }, 'Search'));
    header.appendChild(searchForm);

    const retailerSelect = el('select', {
      'aria-label': 'Filter by retailer',
      onChange: e => { state.retailer = e.target.value; state.offset = 0; load(); pushState(); }
    });
    retailerSelect.appendChild(el('option', { value: '' }, 'All retailers'));
    header.appendChild(retailerSelect);

    const arrange = el('div', { className: 'arrange-toggle', role: 'group', 'aria-label': 'Arrangement' });
    ledgerBtn = el('button', {
      type: 'button',
      className: 'filter',
      onClick: () => setArrange('ledger'),
    }, 'Ledger');
    marketBtn = el('button', {
      type: 'button',
      className: 'filter',
      onClick: () => setArrange('market'),
    }, 'Market');
    arrange.appendChild(ledgerBtn);
    arrange.appendChild(marketBtn);
    header.appendChild(arrange);

    resultsInfo = el('div', { className: 'results-info' });
    gridWrap = el('div', { className: 'browse-results' });
    footer = el('div', { className: 'browse-footer' });
    container.appendChild(header);
    container.appendChild(resultsInfo);
    container.appendChild(gridWrap);
    container.appendChild(footer);
  }

  function pushState() {
    const q = new URLSearchParams();
    if (state.query) q.set('q', state.query);
    if (state.retailer) q.set('retailer', state.retailer);
    if (state.category) q.set('category', state.category);
    if (state.arrange === 'market') q.set('arrange', 'market');
    if (state.sort === 'unit') q.set('sort', 'unit');
    const hash = `browse${q.toString() ? '?' + q.toString() : ''}`;
    if (location.hash !== '#' + hash) {
      history.replaceState(null, '', '#' + hash);
    }
  }

  async function load(append = false) {
    if (state.loading) {
      // A non-append load arrived while one was in flight (typed query,
      // filter change): record it so the in-flight load re-runs with the
      // latest state when it settles — dropping the call would show a
      // label for a query the grid never applied. A blocked APPEND is just
      // an early extra click: the settling load already renders fresh rows
      // and the footer stays clickable, and re-driving it as a non-append
      // load at the advanced offset would collapse the grid to one page
      // (7d2e008 review).
      if (!append) state.dirty = true;
      return;
    }
    state.loading = true;
    state.dirty = false;

    try {
      const params = { limit: state.limit, offset: state.offset };
      if (state.query) params.query = state.query;
      if (state.retailer) params.retailer = state.retailer;
      if (state.category) params.category = state.category;

      const data = await api.products(params);

      if (append && state.data) {
        state.data = {
          products: [...state.data.products, ...data.products],
          total: data.total,
          limit: data.limit,
          offset: data.offset,
        };
      } else {
        state.data = data;
      }
      // Clear before render: the footer reads state.loading, and rendering
      // from inside the try means the finally-clear would otherwise strand
      // every non-append page on permanent skeletons (#199).
      state.loading = false;
      render(append);
      if (state.dirty) load();
    } catch (e) {
      if (!append) {
        // The container is replaced by the error state; drop the chrome
        // refs so the next render rebuilds them.
        header = null;
        nameplate = null;
        ledgerBtn = null;
        marketBtn = null;
        resultsInfo = null;
        gridWrap = null;
        footer = null;
        clear(container);
        container.appendChild(createErrorState('Could not load products.', () => { clear(container); load(); }));
      }
    } finally {
      state.loading = false;
    }
  }

  function setArrange(next) {
    if (state.arrange === next) return;
    state.arrange = next;
    render(false);
  }

  function syncArrange() {
    const ledger = state.arrange !== 'market';
    nameplate.textContent = ledger ? 'Ledger' : 'Market';
    ledgerBtn.classList.toggle('selected', ledger);
    marketBtn.classList.toggle('selected', !ledger);
    ledgerBtn.setAttribute('aria-pressed', ledger ? 'true' : 'false');
    marketBtn.setAttribute('aria-pressed', ledger ? 'false' : 'true');
  }

  function render() {
    ensureChrome();
    syncArrange();

    if (state.data) {
      const total = state.data.total || 0;
      const loaded = state.data.products?.length || 0;
      const products = state.data.products || [];
      resultsInfo.innerHTML = '';
      if (state.query) {
        if (total === 0) {
          resultsInfo.appendChild(el('span', { className: 'quiet' }, `No products found for \u201c${state.query}\u201d`));
        } else {
          resultsInfo.appendChild(el('span', {}, `\u201c${state.query}\u201d \u2014 ${total} product${total !== 1 ? 's' : ''}`));
        }
      } else if (total > 0) {
        resultsInfo.appendChild(el('span', { className: 'quiet' }, `${total} products`));
      }

      // Always rebuild. Append merges into state.data first; a table cannot
      // grow by appending cards, and a unit-price sort has to see the whole
      // loaded set.
      gridWrap.innerHTML = '';
      if (total === 0 && !state.query) {
        gridWrap.className = 'browse-results';
        gridWrap.appendChild(createEmptyState('No products yet', 'Products will appear once prices are collected.'));
      } else if (products.length > 0) {
        const rows = orderLedgerRows(products.map(productToLedgerRow), state.sort);
        const byId = new Map(products.map(p => [p.id, p]));
        if (state.arrange === 'market') {
          gridWrap.className = 'browse-results';
          for (const row of rows) {
            const product = byId.get(row.productId);
            if (!product) continue;
            gridWrap.appendChild(createProductCard(productToCard(product), {
              onClick: (d) => openDetailDialog(d, api),
            }));
          }
        } else {
          gridWrap.className = 'ledger-wrap';
          gridWrap.appendChild(createLedgerTable(rows, {
            sort: state.sort,
            onOpen: (row) => {
              const product = byId.get(row.productId);
              if (product) openDetailDialog(productToCard(product), api);
            },
            onSort: (next) => {
              state.sort = next;
              render();
            },
          }));
        }
      }

      footer.innerHTML = '';
      if (loaded < total) {
        const loadMore = el('button', {
          className: 'btn btn-outline load-more',
          onClick: () => { state.offset = loaded; load(true); }
        }, `Show more (${loaded} of ${total})`);
        footer.appendChild(loadMore);
      }
    }

    pushState();
  }

  load();

  return {
    // A pending debounce must not outlive the view: firing after navigation
    // would load() and render() into the shared container, painting browse
    // over the view that replaced it. app.js route() calls this on switch.
    cleanup() {
      clearTimeout(debounceTimer);
    },
  };
}
