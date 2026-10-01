import { el, clear } from '../utils/dom.js';
import { createProductCard, createSkeletonCard, createEmptyState, createErrorState, signalLabel } from '../components/card.js';
import { openDetailDialog } from '../components/detail-dialog.js';

// The API listing row now carries the three figures the contract defines
// (#160): the pay price (`cents.current`, chosen by the server's canonical
// selectEffectivePrice), the retailer's typed claim, and the record verdict.
// Card props read the same flat shape the deals grid uses. `claim` is always
// present (null when the retailer stated no promotion) so the card's
// claim-aware branch renders an em-dash instead of inventing a was-price.
// `suspect` is the server's implausible-discount flag (#179): the same offer
// must carry the audit badge here that it carries on the deals grid.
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
    limit: 42,
    offset: 0,
    data: null,
    loading: false,
  };

  // Section elements are held by closure reference instead of re-queried:
  // render() builds them, and the append path reuses the same nodes.
  let resultsInfo;
  let gridWrap;
  let footer;
  let debounceTimer;

  function pushState() {
    const q = new URLSearchParams();
    if (state.query) q.set('q', state.query);
    if (state.retailer) q.set('retailer', state.retailer);
    if (state.category) q.set('category', state.category);
    const hash = `browse${q.toString() ? '?' + q.toString() : ''}`;
    if (location.hash !== '#' + hash) {
      history.replaceState(null, '', '#' + hash);
    }
  }

  async function load(append = false) {
    if (state.loading) return;
    state.loading = true;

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
    } catch (e) {
      if (!append) {
        clear(container);
        container.appendChild(createErrorState('Could not load products.', () => { clear(container); load(); }));
      }
    } finally {
      state.loading = false;
    }
  }

  function render(append = false) {
    if (!append) {
      clear(container);

      const header = el('div', { className: 'browse-header' });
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
      clearTimeout(debounceTimer);
      input.addEventListener('input', () => {
        clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => {
          state.query = input.value;
          state.offset = 0;
          load();
          pushState();
        }, 300);
      });
      searchForm.addEventListener('submit', (e) => {
        e.preventDefault();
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
      container.appendChild(header);

      resultsInfo = el('div', { className: 'results-info' });
      container.appendChild(resultsInfo);

      gridWrap = el('div', { className: 'browse-results' });
      container.appendChild(gridWrap);
      footer = el('div', { className: 'browse-footer' });
      container.appendChild(footer);
    }

    if (state.data) {
      const total = state.data.total || 0;
      const loaded = state.data.products?.length || 0;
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

      if (!append) gridWrap.innerHTML = '';
      for (const product of state.data.products || []) {
        gridWrap.appendChild(createProductCard(productToCard(product), {
          onClick: (d) => openDetailDialog(d, api),
        }));
      }

      if (total === 0 && !state.query) {
        gridWrap.innerHTML = '';
        gridWrap.appendChild(createEmptyState('No products yet', 'Products will appear once prices are collected.'));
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
    updateParams(newParams) {
      state.query = newParams.q || '';
      state.retailer = newParams.retailer || '';
      state.category = newParams.category || '';
      state.offset = 0;
      load();
    }
  };
}
