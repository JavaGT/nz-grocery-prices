import assert from "node:assert/strict";
import { test } from "node:test";
import { mapHit } from "../../retailers/super-liquor/index.js";

// Kept separate from jsonld-superliquor.test.js (foreign WIP lane) so this
// guard stays independently owned (#218).
const BASE = { Id: "7", Name: "Test Beer 6pk", ProductPrice: { PriceValue: 20 } };

test("Sku promotes to gtin only at GTIN length 8–14 (#218)", () => {
  assert.equal(mapHit({ ...BASE, Sku: "12345678" }).gtin, "12345678");
  // 6-digit stock codes are not barcodes; accepting them feeds false
  // auto_gtin confirmations downstream.
  assert.equal(mapHit({ ...BASE, Sku: "123456" }).gtin, undefined);
  assert.equal(mapHit({ ...BASE, Sku: "ABC-12345678-X" }).gtin, "12345678");
  assert.equal(mapHit({ ...BASE }).gtin, undefined);
});
