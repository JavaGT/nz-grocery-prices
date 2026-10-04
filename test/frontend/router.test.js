import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import {
  installFakeDom, installFakeWindow, resetFakeDom, fireWindow, docListeners,
  findById, findByText, walk,
} from './fake-dom.js';

installFakeDom();
installFakeWindow();
// View loads must hang silently — the router and nav DOM are what's under test.
globalThis.fetch = () => new Promise(() => {});

await import('../../public/app.js');
// init is registered once at module load; resetFakeDom clears the registry,
// so keep our own copy to re-boot per test.
const initListeners = [...(docListeners.get('DOMContentLoaded') || [])];

function boot(initialHash = '#deals') {
  location.hash = initialHash;
  for (const id of ['sidebar', 'bottom-nav', 'main-content']) {
    const n = document.createElement('div');
    n.setAttribute('id', id);
    document.body.appendChild(n);
  }
  for (const fn of initListeners) fn();
}

const countAriaCurrent = () => {
  let n = 0;
  walk(document.body, node => { if (node.attrs['aria-current'] === 'page') n += 1; });
  return n;
};
const navLinks = () => findById(document.body, 'sidebar').children.filter(c => c.classList.contains('nav-link'));
const currentIn = (root) => root.children.filter(c => c.attrs['aria-current'] === 'page').length;

describe('router nav semantics (#27)', () => {
  beforeEach(() => {
    document.body.children.length = 0;
    winListenersCleanup();
  });

  function winListenersCleanup() {
    // resetFakeDom clears doc listeners too, which would drop init; clear
    // only window listeners via a fresh install.
    installFakeWindow(location?.hash || '#deals');
  }

  it('bottom nav renders real links, not buttons', () => {
    boot();
    const bnav = findById(document.body, 'bottom-nav');
    assert.equal(bnav.children.length, 5);
    for (const child of bnav.children) {
      assert.equal(child.tagName, 'A', 'bottom-nav items must be links (new-tab/middle-click)');
      assert.match(child.attrs.href, /^#/);
    }
  });

  it('exactly one element per nav carries aria-current="page", tracking the view', () => {
    boot('#deals');
    // Sidebar and bottom nav are separate <nav> landmarks; each announces
    // exactly one current page.
    assert.equal(countAriaCurrent(), 2);
    assert.equal(navLinks()[1].attrs['aria-current'], 'page', 'deals is current');

    location.hash = '#watchlist';
    fireWindow('hashchange');
    assert.equal(countAriaCurrent(), 2, 'still exactly one per nav');
    assert.equal(navLinks()[2].attrs['aria-current'], 'page', 'watchlist became current');
    assert.equal(navLinks()[1].attrs['aria-current'], undefined, 'deals is no longer current');
  });

  it('an unknown hash leaves nothing marked current and renders not-found (#29)', () => {
    boot('#deals');
    location.hash = '#bogus';
    fireWindow('hashchange');
    assert.equal(countAriaCurrent(), 0, 'no nav item matches an unknown view');
    const main = findById(document.body, 'main-content');
    assert.ok(findByText(main, 'Page not found'));
  });

  it('an empty hash opens the Ledger listing; #deals still deep-links', () => {
    boot('');
    assert.equal(navLinks()[0].dataset.view, 'browse');
    assert.equal(navLinks()[0].attrs['aria-current'], 'page');
    // Nav labels are set via innerHTML. The fake DOM keeps that string and
    // does not parse it into text nodes.
    assert.match(navLinks()[0].innerHTML, /Ledger/);
    assert.equal(navLinks()[1].attrs['aria-current'], undefined, 'deals is not the default');

    location.hash = '#deals';
    fireWindow('hashchange');
    assert.equal(navLinks()[1].dataset.view, 'deals');
    assert.equal(navLinks()[1].attrs['aria-current'], 'page');
  });
});
