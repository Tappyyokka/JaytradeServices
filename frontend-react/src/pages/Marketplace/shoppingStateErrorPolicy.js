const productMessages = {
  SELF_PURCHASE_RESTRICTED: "You can save your own product, but you cannot add it to your cart.",
  PRODUCT_UNAVAILABLE: "This product is no longer available. Your other cart and wishlist items are unchanged.",
  INVALID_VARIANT: "That product option is no longer available. Choose another option.",
  INSUFFICIENT_STOCK: "The requested quantity is no longer in stock. Adjust the quantity and try again.",
  INVALID_QUANTITY: "Choose a whole-number quantity from 0 to 100.",
  CART_LIMIT_REACHED: "Your cart has reached its item limit.",
  WISHLIST_LIMIT_REACHED: "Your wishlist has reached its item limit.",
  CART_VERSION_CONFLICT: "Your cart changed elsewhere. Refresh the cart before trying again.",
  SHOPPING_STATE_STALE: "Your saved shopping state changed elsewhere. Refresh before making another change.",
};

export function shoppingStateErrorPolicy(error, { mutation = false } = {}) {
  const status = Number.isInteger(error?.status) ? error.status : null;
  const code = typeof error?.code === "string" ? error.code : "";
  if (code === "CART_VERSION_CONFLICT" || code === "SHOPPING_STATE_STALE") {
    return { message: productMessages[code], stale: true, reconcile: false };
  }
  if (productMessages[code]) return { message: productMessages[code], stale: false, reconcile: false };
  if (status === 401) return { message: "Your session expired. Sign in again to update your cart or wishlist.", stale: false, reconcile: false };
  if (status === 403) return { message: error?.message || "This shopping action is not allowed for your account.", stale: false, reconcile: false };
  if (status === 404) return { message: "This product or shopping-state endpoint is unavailable.", stale: false, reconcile: false };
  if (status === 422) return { message: error?.message || "Check the product selection and try again.", stale: false, reconcile: false };
  if (status === 409) return { message: error?.message || "Your saved shopping state changed. Refresh before trying again.", stale: true, reconcile: false };
  if (status === 429) return { message: "Too many shopping updates. Wait a moment and try again.", stale: false, reconcile: false };
  if (mutation && (status === null || status >= 500)) {
    return { message: "We could not confirm whether that change saved. Checking your current cart and wishlist…", stale: true, reconcile: true };
  }
  return { message: error?.message || "Shopping lists could not be synchronized. Refresh and try again.", stale: true, reconcile: false };
}
