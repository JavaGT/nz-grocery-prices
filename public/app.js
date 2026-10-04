import { api } from './api.js';
import { el } from './utils/dom.js';
import { renderDeals } from './views/deals.js';
import { renderBrowse } from './views/browse.js';
import { renderWatchlist } from './views/watchlist.js';
import { renderSaved } from './views/saved.js';
import { renderSettings } from './views/settings.js';
import { renderNotFound } from './views/notfound.js';

let currentCleanup = null;

const NAV_ITEMS = [
  { id: 'browse', label: 'Ledger', icon: '\u2261' },
  { id: 'deals', label: 'Deals', icon: '\u2605' },
  { id: 'watchlist', label: 'Watch', icon: '\u25C9' },
  { id: 'saved', label: 'Saved', icon: '\u2606' },
  { id: 'settings', label: 'Settings', icon: '\u2699' },
];

function init() {
  const sidebar = document.getElementById('sidebar');
  const bottomNav = document.getElementById('bottom-nav');
  const main = document.getElementById('main-content');

  const logo = document.createElement('div');
  logo.className = 'sidebar-logo';
  logo.innerHTML = 'price<span class="logo-dot"></span>minder';
  sidebar.appendChild(logo);

  for (const item of NAV_ITEMS) {
    const a = el('a', {
      className: 'nav-link',
      href: `#${item.id}`,
      dataset: { view: item.id },
    });
    a.innerHTML = `<span class="nav-icon">${item.icon}</span><span class="nav-label">${item.label}</span>`;
    sidebar.appendChild(a);

    // Real links, not buttons: middle-click/new-tab must work, and screen
    // readers should hear navigation, not an action.
    const b = el('a', {
      className: 'bnav-btn',
      href: `#${item.id}`,
      dataset: { view: item.id },
      'aria-label': item.label,
    });
    b.innerHTML = `<span class="bnav-icon">${item.icon}</span><span class="bnav-label">${item.label}</span>`;
    bottomNav.appendChild(b);
  }

  window.addEventListener('hashchange', () => route(main));
  window.addEventListener('auth:required', () => {
    if (location.hash !== '#settings') {
      location.hash = 'settings';
    }
  });

  route(main);
}

function route(main) {
  // The Ledger (browse) is the face. An empty hash opens it. #deals and
  // #browse?… stay deep-linkable; arrangement lives in the browse query.
  const hash = location.hash.slice(1) || 'browse';
  const [viewName, hashRest] = hash.split('?');
  const params = Object.fromEntries(new URLSearchParams(hashRest || ''));

  if (currentCleanup && typeof currentCleanup === 'function') {
    currentCleanup();
    currentCleanup = null;
  }

  // aria-current must track the active view — all five links claiming
  // "current page" tells screen-reader users nothing.
  const setActive = (selector) => {
    document.querySelectorAll(selector).forEach(node => {
      const active = node.dataset.view === viewName;
      node.classList.toggle('active', active);
      if (active) node.setAttribute('aria-current', 'page');
      else node.removeAttribute('aria-current');
    });
  };
  setActive('.nav-link');
  setActive('.bnav-btn');

  switch (viewName) {
    case 'deals':
      renderDeals(main, api);
      break;
    case 'browse': {
      const view = renderBrowse(main, api, params);
      currentCleanup = typeof view?.cleanup === 'function' ? view.cleanup : null;
      break;
    }
    case 'watchlist':
      renderWatchlist(main, api);
      break;
    case 'saved':
      renderSaved(main, api);
      break;
    case 'settings':
      renderSettings(main, api);
      break;
    default:
      renderNotFound(main, viewName);
  }
}

document.addEventListener('DOMContentLoaded', init);
