import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import { installFakeDom, resetFakeDom, findById, findByText } from './fake-dom.js';

installFakeDom();
const { renderSettings } = await import('../../public/views/settings.js');

function build() {
  const container = document.createElement('div');
  // No cookie in the fake document -> signed-out -> the auth form paints.
  renderSettings(container, {});
  return container;
}

describe('settings view (#34: view must not render empty)', () => {
  beforeEach(resetFakeDom);

  it('paints content immediately, including the title', () => {
    const c = build();
    assert.ok(c.children.length > 0, 'renderSettings left the container empty');
    assert.ok(findByText(c, 'Settings'), 'view title present');
  });

  it('shows the sign-in form when there is no session cookie', () => {
    const c = build();
    assert.ok(findById(c, 'auth-username'), 'username input present');
    assert.ok(findById(c, 'auth-password'), 'password input present');
  });
});

describe('settings view (#26: form rules mirror the server)', () => {
  beforeEach(resetFakeDom);

  it('username constraints match the server rule (3-30, letter-first charset)', () => {
    const user = findById(build(), 'auth-username');
    assert.equal(user.attrs.minlength, '3');
    assert.equal(user.attrs.maxlength, '30');
    assert.equal(user.attrs.pattern, '[a-zA-Z][a-zA-Z0-9_-]{2,29}');
  });

  it('password constraints match the server rule (8-256)', () => {
    const pass = findById(build(), 'auth-password');
    assert.equal(pass.attrs.minlength, '8');
    assert.equal(pass.attrs.maxlength, '256');
  });

  it('surfaces the rules as hints before submit', () => {
    const c = build();
    assert.ok(findByText(c, 'At least 8 characters'), 'password hint present');
    assert.ok(findByText(c, 'starting with a letter'), 'username hint present');
  });
});
