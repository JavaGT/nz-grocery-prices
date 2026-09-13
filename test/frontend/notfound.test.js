import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import { installFakeDom, resetFakeDom, findByText } from './fake-dom.js';

installFakeDom();
const { renderNotFound } = await import('../../public/views/notfound.js');

describe('unknown route view (#29)', () => {
  beforeEach(resetFakeDom);

  it('names the missing page and offers a way back to a known view', () => {
    const c = document.createElement('div');
    renderNotFound(c, 'deels');
    assert.ok(findByText(c, 'Page not found'), 'explicit not-found feedback');
    assert.ok(findByText(c, '#deels'), 'echoes the unknown hash');
    const back = findByText(c, 'Go to Deals');
    assert.equal(back.attrs.href, '#deals', 'provides a path back');
  });
});
