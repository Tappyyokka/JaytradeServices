"use strict";
const fail = require("./fail");
const { publishedStore } = require("./merchantSubscription");
const MAX_CART = 100, MAX_SAVED = 250, MAX_RESALE = 250;

function strict(body, keys) {
    if (!body || typeof body !== "object" || Array.isArray(body) ||
        Object.keys(body).length !== keys.length || keys.some(k => !Object.hasOwn(body,k))) {
        fail(422, "Invalid shopping-state fields.");
    }
}
function id(value) {
    if (typeof value !== "string" || !value || value.length > 140 || value.trim() !== value || /[\x00-\x1f\x7f]/.test(value)) fail(422, "Invalid product identifier.");
    return value;
}
function quantity(value) {
    if (!Number.isSafeInteger(value) || value < 0 || value > 100) fail(422, "Quantity must be a whole number from 0 to 100.");
    return value;
}
function flag(value) {
    if (typeof value !== "boolean") fail(422, "Invalid shopping preference.");
    return value;
}
function cartInput(body, move = false) {
    strict(body, move ? ["productId", "variantId", "expectedQuantity"] : ["productId", "variantId", "quantity", "expectedQuantity"]);
    return { productId: id(body.productId), variantKey: body.variantId === null ? "" : id(body.variantId),
        quantity: move ? 0 : quantity(body.quantity), expectedQuantity: quantity(body.expectedQuantity) };
}
function flagInput(body, key) {
    strict(body, [key, "value"]);
    return { [key]: id(body[key]), value: flag(body.value) };
}
const liveProduct = () => ({ active: true, deletedAt: null, store: publishedStore() });
const publicResale = userId => ({ status: "PUBLISHED", sellerId: { not: userId }, seller: { isActive: true, role: "CUSTOMER" } });
const resaleFields = { id: true, name: true, category: true, brand: true, condition: true, pricePaise: true, location: true, description: true, negotiable: true, status: true, version: true, createdAt: true, updatedAt: true, publishedAt: true, _count: { select: { images: true } } };
function resaleView(row) {
    const { pricePaise, _count, ...rest } = row;
    return { ...rest, price: Number(pricePaise)/100, original: Number(pricePaise)/100,
        photoCount: _count.images, listingType: "RESALE", seller: "Individual seller", available: false, stock: 0 };
}
async function availableProduct(db, userId, productId) {
    const product = await db.marketplaceProduct.findFirst({ where: { ...liveProduct(), id: productId, sellerId: { not: userId } },
        select: { id: true, stock: true, variants: { select: { id: true, active: true, stock: true } } } });
    if (!product) fail(404, "Product unavailable.");
    return product;
}
function stockFor(product, variantKey) {
    if (product.variants.length) {
        const variant = product.variants.find(v => v.id === variantKey && v.active);
        if (!variant) fail(409, "Choose an available variant.");
        return variant.stock;
    }
    if (variantKey) fail(409, "Variant unavailable.");
    return product.stock;
}
function cartKey(userId, input) { return { userId, productId: input.productId, variantKey: input.variantKey }; }
function checkExpected(current, input) {
    if (current !== input.expectedQuantity && current !== input.quantity) fail(409, "Cart changed. Refresh and retry.");
}
async function updateCart(tx, userId, input) {
    const key = cartKey(userId, input), where = { userId_productId_variantKey: key };
    const row = await tx.marketplaceCartItem.findUnique({ where, select: { quantity: true } });
    const current = row?.quantity ?? 0;
    checkExpected(current, input);
    if (!input.quantity) {
        if (current) await tx.marketplaceCartItem.deleteMany({ where: key });
        return { quantity: 0 };
    }
    const product = await availableProduct(tx, userId, input.productId);
    if (input.quantity > Math.min(100, stockFor(product, input.variantKey))) fail(409, "Requested quantity is no longer available.");
    if (current === input.quantity) return { quantity: current };
    if (!current && await tx.marketplaceCartItem.count({ where: { userId } }) >= MAX_CART) fail(409, "Cart limit reached.");
    await tx.marketplaceCartItem.upsert({ where, create: { ...key, quantity: input.quantity }, update: { quantity: input.quantity } });
    return { quantity: input.quantity };
}
async function updateWishlist(tx, userId, input) {
    const key = { userId, productKey: input.productId }, where = { userId_productKey: key };
    if (!input.value) {
        await tx.marketplaceProductState.updateMany({ where: key, data: { saved: false } });
        return { saved: false };
    }
    await availableProduct(tx, userId, input.productId);
    const row = await tx.marketplaceProductState.findUnique({ where, select: { saved: true } });
    if (row?.saved) return { saved: true };
    if (await tx.marketplaceProductState.count({ where: { userId, saved: true } }) >= MAX_SAVED) fail(409, "Wishlist limit reached.");
    await tx.marketplaceProductState.upsert({ where, create: { ...key, saved: true }, update: { saved: true } });
    return { saved: true };
}
async function moveToWishlist(tx, userId, input) {
    const key = cartKey(userId, input);
    const row = await tx.marketplaceCartItem.findUnique({ where: { userId_productId_variantKey: key }, select: { quantity: true } });
    if (!row) {
        const saved = await tx.marketplaceProductState.findUnique({ where: { userId_productKey: { userId, productKey: input.productId } }, select: { saved: true } });
        if (saved?.saved) return { saved: true, quantity: 0 };
        fail(409, "Cart item unavailable. Refresh and retry.");
    }
    if (!input.expectedQuantity || row.quantity !== input.expectedQuantity) fail(409, "Cart changed. Refresh and retry.");
    await updateWishlist(tx, userId, { productId: input.productId, value: true });
    await tx.marketplaceCartItem.deleteMany({ where: key });
    return { saved: true, quantity: 0 };
}
async function updateResale(tx, userId, input, field) {
    if (!["saved", "inCart"].includes(field)) throw new Error("Unsupported internal field");
    const key = { userId, listingId: input.listingId }, where = { userId_listingId: key };
    if (input.value) {
        const listing = await tx.resaleListing.findFirst({ where: { ...publicResale(userId), id: input.listingId }, select: { id: true } });
        if (!listing) fail(404, "Listing unavailable.");
    }
    const previous = await tx.resaleShoppingState.findUnique({ where, select: { saved: true, inCart: true } });
    const data = { saved: previous?.saved ?? false, inCart: previous?.inCart ?? false, [field]: input.value };
    if (!data.saved && !data.inCart) {
        if (previous) await tx.resaleShoppingState.deleteMany({ where: key });
    } else {
        if (!previous && await tx.resaleShoppingState.count({ where: { userId } }) >= MAX_RESALE) fail(409, "Resale saved-item limit reached.");
        await tx.resaleShoppingState.upsert({ where, create: { ...key, ...data }, update: data });
    }
    return data;
}
async function readState(db, userId) {
    const cart = await db.marketplaceCartItem.findMany({ where: { userId }, select: { productId: true, variantKey: true, quantity: true }, orderBy: [{ productId: "asc" }, { variantKey: "asc" }] });
    const saved = await db.marketplaceProductState.findMany({ where: { userId, saved: true }, select: { productKey: true }, orderBy: { productKey: "asc" } });
    const resale = await db.resaleShoppingState.findMany({ where: { userId }, select: { listingId: true, saved: true, inCart: true }, orderBy: { listingId: "asc" } });
    const listings = resale.length ? await db.resaleListing.findMany({ where: { ...publicResale(userId), id: { in: resale.map(row => row.listingId) } }, select: resaleFields }) : [];
    return { superstore: { cart: cart.map(({ variantKey, ...row }) => ({ ...row, variantId: variantKey || null })), savedProductIds: saved.map(row => row.productKey) },
        resale: { items: resale, listings: listings.map(resaleView) } };
}
module.exports = { cartInput, flagInput, stockFor, updateCart, updateWishlist, moveToWishlist, updateResale, readState };
