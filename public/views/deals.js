import { el, clear, qs } from '../utils/dom.js';
import { createProductCard, createSkeletonCard, createEmptyState, createErrorState, createFreshnessBanner, signalLabel } from '../components/card.js';
import { openDetailDialog } from '../components/detail-dialog.js';

// The API deal shape is nested (product / priceContext / signal / cents);
// cards and the detail dialog read a flat shape (browse.js maps products
// the same way). Without this mapping the deals grid renders blank cards.
function dealToCard(deal) {
  return {
    productId: deal.product.id,
    productName: deal.product.name,
    retailer: deal.priceContext.retailerId,
    storeName: deal.priceContext.storeName || deal.priceContext.retailerName,
    currentCents: deal.cents.current,
    // The struck was-price is the retailer's OWN regular, and `claim` is the
    // typed promotion that justifies it. Both come straight from the API;
    // neither is a computed baseline (#176/#177).
    regularCents: deal.cents.regular,
    claim: deal.claim ?? null,
    baselineCents: deal.signal.baselineCents ?? null,
    imageUrl: deal.product.imageUrl,
    // Freshness is the age of the OBSERVATION, never of the verdict calc
    // (#259): signal.observed.to is the last observed instant the verdict
    // judged. Advertised-only rows carry no stamp and render Unknown.
    observedAt: deal.signal?.observed?.to ?? null,
    signalLabel: signalLabel(deal.signal),
    suspect: deal.signal.suspect === true,
  };
}

export function renderDeals(container, api) {
  clear(container);
  container.appendChild(el('div', { className: 'view-loading' }, ...Array(6).fill(null).map(() => createSkeletonCard())));

  let state = { filter: 'all', retailer: '', auditOnly: false, suspectCount: 0, deals: [], advertised: [], freshness: null, tiers: null };

  async function load() {
    try {
      const data = await api.deals({
        filter: state.filter, limit: 120, retailer: state.retailer || undefined,
        suspect: state.auditOnly ? 'only' : undefined,
      });
      state.deals = data.historyBacked || [];
      state.advertised = data.advertised || [];
      state.freshness = data.archiveFreshness || null;
      state.tiers = data.tiers || null;
      state.suspectCount = data.suspectCount || 0;
      render();
    } catch (e) {
      clear(container);
      container.appendChild(createErrorState('Could not load deals.', () => { clear(container); load(); }));
    }
  }

  function render() {
    clear(container);

    const freshnessBanner = createFreshnessBanner(state.freshness);
    if (freshnessBanner) container.appendChild(freshnessBanner);

    const hero = el('section', { className: 'deals-hero' });
    hero.appendChild(el('div', { className: 'eyebrow' }, 'Your selected stores'));
    hero.appendChild(el('h1', {}, 'Find a deal you can feel good about.'));
    const searchForm = el('form', { className: 'hero-search', onSubmit: e => { e.preventDefault(); const v = qs('[name=q]', searchForm)?.value; if (v) location.hash = `browse?q=${encodeURIComponent(v)}`; } });
    searchForm.appendChild(el('input', { name: 'q', 'aria-label': 'Search products', placeholder: 'Try \u201ccheap butter\u201d or \u201cWeet-Bix\u201d', maxlength: '200' }));
    searchForm.appendChild(el('button', { type: 'submit' }, 'Search'));
    hero.appendChild(searchForm);
    container.appendChild(hero);

    const filterBar = el('div', { className: 'filter-bar' });
    const filters = [
      { value: 'all', label: 'Best deals' },
      { value: 'history-backed', label: 'Price drops' },
      { value: 'advertised', label: 'On special' },
    ];
    for (const f of filters) {
      const btn = el('button', {
        className: `filter ${state.filter === f.value ? 'selected' : ''}`,
        onClick: () => { state.filter = f.value; load(); }
      }, f.label);
      filterBar.appendChild(btn);
    }
    filterBar.appendChild(el('button', {
      className: `filter audit-chip ${state.auditOnly ? 'selected' : ''}`,
      title: 'Deals whose discount looks implausible (e.g. 100% off or cents-level prices) \u2014 flagged for audit, never removed',
      onClick: () => { state.auditOnly = !state.auditOnly; load(); }
    }, `\u26a0 Audit${state.suspectCount > 0 ? ` (${state.suspectCount})` : ''}`));
    container.appendChild(filterBar);

    const total = state.deals.length + state.advertised.length;

    const sectionHead = el('div', { className: 'section-head' });
    sectionHead.appendChild(el('h2', {}, total > 0 ? 'Best deals right now' : 'No current deals'));
    if (total > 0) {
      const quiet = el('span', { className: 'quiet' }, state.deals.length > 0 ? 'History-backed savings at your stores.' : 'Current advertised specials.');
      sectionHead.appendChild(quiet);
    }
    container.appendChild(sectionHead);

    if (total === 0) {
      // Staleness is signalled truthfully by the archiveFreshness banner
      // above — there is no `stale` field on the wire (#58), so no separate
      // "collection in progress" branch exists (#274).
      container.appendChild(createEmptyState('No deals match your filters', 'Try adjusting the filters or check back later.'));
      return;
    }

    if (state.tiers && (state.tiers.watchPreferred > 0 || state.tiers.watchOther > 0)) {
      renderTiered();
      return;
    }

    if (state.deals.length > 0) {
      const subhead = el('div', { className: 'section-subhead' },
        el('span', { className: 'quiet' }, `History-backed deals \u2022 ${state.deals.length}`)
      );
      container.appendChild(subhead);
      const grid = el('div', { className: 'card-grid' });
      for (const deal of state.deals) {
        grid.appendChild(createProductCard(dealToCard(deal), {
          onClick: (d) => openDetailDialog(d, api),
        }));
      }
      container.appendChild(grid);
    }

    if (state.advertised.length > 0) {
      const subhead = el('div', { className: 'section-subhead' },
        el('span', { className: 'quiet' }, `Current specials \u2022 ${state.advertised.length}`)
      );
      container.appendChild(subhead);
      const grid = el('div', { className: 'card-grid' });
      for (const deal of state.advertised) {
        grid.appendChild(createProductCard(dealToCard(deal), {
          onClick: (d) => openDetailDialog(d, api),
        }));
      }
      container.appendChild(grid);
    }
  }

  function renderTiered() {
    const allDeals = [...state.deals, ...state.advertised];
    const tierLabels = {
      'watch-preferred': 'In your watch list \u2022 at your stores',
      'watch-other': 'In your watch list \u2022 other stores',
      'all': 'All deals',
    };
    const tierOrder = ['watch-preferred', 'watch-other', 'all'];
    for (const tier of tierOrder) {
      const tierDeals = allDeals.filter(d => d.tier === tier);
      if (tierDeals.length === 0) continue;
      const subhead = el('div', { className: 'section-subhead' },
        el('span', { className: 'quiet' }, `${tierLabels[tier]} \u2022 ${tierDeals.length}`)
      );
      container.appendChild(subhead);
      const grid = el('div', { className: 'card-grid' });
      for (const deal of tierDeals) {
        grid.appendChild(createProductCard(dealToCard(deal), {
          onClick: (d) => openDetailDialog(d, api),
        }));
      }
      container.appendChild(grid);
    }
  }

  load();
}
