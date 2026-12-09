import { test } from "node:test";
import assert from "node:assert/strict";
import { shoppingStateErrorPolicy } from "./shoppingStateErrorPolicy.js";

test("product-level rejections preserve the known cart and wishlist state", () => {
  for (const code of ["SELF_PURCHASE_RESTRICTED", "PRODUCT_UNAVAILABLE", "INVALID_VARIANT", "INSUFFICIENT_STOCK", "INVALID_QUANTITY"]) {
    const result = shoppingStateErrorPolicy({ status: code === "SELF_PURCHASE_RESTRICTED" ? 403 : code === "PRODUCT_UNAVAILABLE" ? 404 : code === "INVALID_QUANTITY" ? 422 : 409, code }, { mutation: true });
    assert.equal(result.stale, false, code);
    assert.equal(result.reconcile, false, code);
    assert.ok(result.message);
  }
});

test("a genuine cart version conflict requires a deliberate refresh", () => {
  assert.deepEqual(shoppingStateErrorPolicy({ status: 409, code: "CART_VERSION_CONFLICT" }, { mutation: true }), {
    message: "Your cart changed elsewhere. Refresh the cart before trying again.", stale: true, reconcile: false,
  });
});

test("expired sessions and network uncertainty have different recovery paths", () => {
  assert.equal(shoppingStateErrorPolicy({ status: 401 }, { mutation: true }).stale, false);
  assert.equal(shoppingStateErrorPolicy({ status: 401 }, { mutation: true }).reconcile, false);
  assert.equal(shoppingStateErrorPolicy(new TypeError("Failed to fetch"), { mutation: true }).reconcile, true);
  assert.equal(shoppingStateErrorPolicy({ status: 503 }, { mutation: true }).reconcile, true);
});
