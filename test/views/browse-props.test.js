// productToCard is the seam that maps an API listing row onto the shared
// card props; #179's finding was that the implausible-discount flag was
// computed by /api/deals but dropped here, so browse rendered flagged
// offers plain. The mapping is exported and pinned directly — the DOM
// itself has no node:test seam (public/ renders in the browser only).

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { productToCard } from '../../public/views/browse.js';

describe('productToCard prop mapping (#179)', () => {
  it('passes the server suspect flag through', () => {
    const flagged = productToCard({
      id: 'p:1', name: 'Suspicious', suspect: true,
      claim: null, cents: { current: 5 },
    });
    assert.equal(flagged.suspect, true);
  });

  it('defaults the suspect flag to false, never undefined', () => {
    const plain = productToCard({
      id: 'p:2', name: 'Plain',
      claim: null, cents: { current: 500 },
    });
    assert.equal(plain.suspect, false);
  });
});
