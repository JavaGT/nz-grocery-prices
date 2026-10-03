import assert from "node:assert/strict";
import { test } from "node:test";
import { createClient } from "../../retailers/pbtech/index.js";
import { parseObservation } from "../../src/domain/observation.js";

// Pagination is client-side: every ?p=N beyond 1 returns identical tiles,
// so a walk past page 1 only buys duplicate requests.
const PAGE_1 = `<html><body>
<div class="product-title-holder" data-product-code="ABC1"><h2 class="np_title">Widget One</h2>
<span class="ginc"><span class="full-price">$10.00</span></span></div>
</body></html>`;

test("pbtech walks exactly one page per category — pagination is client-side (#222)", async () => {
  const requested = [];
  const fetchStub = async (url) => {
    const target = String(url);
    requested.push(target);
    return { ok: true, status: 200, headers: { get: () => "text/html" }, text: async () => PAGE_1 };
  };
  const client = createClient({ fetch: fetchStub });
  const observations = await client.collectProducts({ observedAt: "2026-09-06T00:00:00.000Z" });
  assert.ok(observations.length >= 1);
  parseObservation(observations[0]);
  assert.equal(requested.length, 6, "one request per category, no ?p=2 duplicate");
  assert.ok(requested.every((url) => !/[?&]p=2/.test(url)));
});
