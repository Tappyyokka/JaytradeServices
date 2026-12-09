"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const C = require("../scripts/resale-demo-catalogue");
const V = require("../src/resale/validation");
const { sameSeller, sameListing } = require("../scripts/seed-resale-demo");
function listingInput(product, images) {
    return { id: product.id, name: product.name, category: product.category, brand: product.brand,
        condition: product.condition, price: product.price, location: product.location,
        description: product.description, negotiable: product.negotiable, images };
}

function rowFor(product, moderatorId) {
    const publishedAt = product.publishedAt;
    return {
        id: product.id, sellerId: product.sellerId, ...C.expectedListingData(product),
        createdAt: new Date(publishedAt.getTime() - 120_000), updatedAt: publishedAt,
        images: product.images.map((image, position) => ({
            id: C.deterministicUuid(`image:${product.key}:${position + 1}`), listingId: product.id,
            position, mimeType: image.mimeType, content: image.content, size: image.size,
            sha256: createHash("sha256").update(image.content).digest("hex"),
        })),
        moderation: C.fixtureEvents(product, moderatorId).map(event => ({
            id: C.deterministicUuid(`event:${product.key}:${event.version}`), listingId: product.id, ...event,
        })),
    };
}

test("S6.1 catalogue contains the exact 15 published demo products and stable prices", () => {
    const expected = [
        ["Apple iPhone 13",28000,"Good"],["Lenovo ThinkPad T480",24500,"Like New"],
        ["Sony WH-1000XM4 Headphones",12000,"Good"],["Canon EOS 1500D DSLR",22000,"Good"],
        ["Samsung 43-inch Smart TV",15000,"Like New"],["Sony PlayStation 5",32000,"Good"],
        ["Mountain Bicycle",6500,"Good"],["Wooden Study Table",3500,"Fair"],
        ["JBL Flip Bluetooth Speaker",2500,"Good"],["Apple Watch Series 7",14000,"Like New"],
        ["Logitech Wireless Keyboard",1500,"Good"],["LG 24-inch Monitor",6000,"Like New"],
        ["Samsung Galaxy S22",19500,"Good"],["Acoustic Guitar",4500,"Good"],["Office Study Chair",3000,"Fair"],
    ];
    assert.deepEqual(C.products.map(p => [p.name,p.price,p.condition]), expected);
    assert.equal(new Set(C.products.map(p => p.id)).size, 15);
    assert.equal(new Set(C.sellers.map(s => s.id)).size, 5);
    assert(C.sellers.every(s => s.email.endsWith("@example.invalid")));
    assert(C.products.every(p => /demonstration data|demo listing/i.test(p.description)));
    assert.deepEqual(new Set(C.products.map(p => p.location)), new Set(["Kozhikode","Kochi","Thrissur","Kannur","Bengaluru"]));
});

test("45 local product images pass the existing PNG/MIME/structure/size/SHA-256 validation", () => {
    const products = C.catalogue();
    assert.equal(products.length, 15);
    assert(products.every(product => product.images.length === 3));
    for (const product of products) for (const image of product.images) {
        assert.equal(image.missing, false, image.filename);
        assert.equal(image.error, undefined, image.filename);
        assert.equal(image.mimeType, "image/png");
        assert(image.size > 0 && image.size <= V.MAX_IMAGE);
        assert.equal(image.sha256, createHash("sha256").update(image.content).digest("hex"));
    }
});

test("missing, malformed and oversized product images are reported or rejected", () => {
    const missing = C.loadProduct({ ...C.products[0], key: "not-present" });
    assert(missing.images.every(image => image.missing));
    const product = C.products[0];
    const validImage = `data:image/png;base64,${fs.readFileSync(C.assetPath(C.products[0], 0)).toString("base64")}`;
    for (const image of ["data:image/png;base64,AAAA", validImage.replace("image/png", "image/jpeg"), "data:image/svg+xml;base64,PHN2Zz4="]) {
        assert.throws(() => V.listing(listingInput(product, [image])));
    }
    assert.throws(() => V.listing(listingInput(product, [`data:image/png;base64,${"A".repeat(4_200_000)}`])));
});

test("seller and listing preflight comparisons reject identity, amount, ownership and history changes", () => {
    const seller = C.sellers[0];
    const sellerRow = { ...seller, role: "CUSTOMER", adminRole: null, isActive: true, phone: null, accountId: null, referralCode: null, referredById: null };
    assert.equal(sameSeller(sellerRow, seller), true);
    assert.equal(sameSeller({ ...sellerRow, email: "someone@example.invalid" }, seller), false);
    const product = C.catalogue()[0], moderatorId = C.deterministicUuid("synthetic-moderator");
    const row = rowFor(product, moderatorId);
    assert.equal(sameListing(row, product, moderatorId, product.images), true);
    assert.equal(sameListing({ ...row, pricePaise: row.pricePaise + 100n }, product, moderatorId, product.images), false);
    assert.equal(sameListing({ ...row, sellerId: C.sellers[1].id }, product, moderatorId, product.images), false);
    assert.equal(sameListing({ ...row, images: row.images.slice(1) }, product, moderatorId, product.images), false);
    assert.equal(sameListing({ ...row, moderation: row.moderation.map(e => e.version === 3 ? { ...e, action: "REJECT" } : e) }, product, moderatorId, product.images), false);
});

test("only deterministic version-4 UUIDs are produced and listings use valid supported values", () => {
    for (const id of [...C.sellers.map(s => s.id), ...C.products.map(p => p.id)]) {
        assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    }
    for (const product of C.catalogue()) {
        const value = V.listing(listingInput(product, product.images.map(image => `data:image/png;base64,${image.content.toString("base64")}`)));
        assert.equal(value.data.pricePaise, BigInt(product.price) * 100n);
        assert.equal(value.images.length, 3);
        assert(/demonstration|demo/i.test(value.data.description));
    }
});
