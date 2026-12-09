"use strict";

const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const V = require("../src/resale/validation");

const ROOT = path.resolve(__dirname, "..");
const UUID_NAMESPACE = "indipay-s6-1-resale-demo-v1";
const FIXTURE_REASON = "S6.1 synthetic demo catalogue fixture; no real moderation decision.";
const PUBLISHED_AT = new Date("2026-11-30T12:00:00.000Z");

function deterministicUuid(label) {
    const bytes = createHash("sha256").update(`${UUID_NAMESPACE}:${label}`).digest().subarray(0, 16);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = bytes.toString("hex");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

const sellers = [
    ["seller-01", "S6 Demo Seller Aster", "s6-demo-seller-01@example.invalid"],
    ["seller-02", "S6 Demo Seller Banyan", "s6-demo-seller-02@example.invalid"],
    ["seller-03", "S6 Demo Seller Coast", "s6-demo-seller-03@example.invalid"],
    ["seller-04", "S6 Demo Seller Delta", "s6-demo-seller-04@example.invalid"],
    ["seller-05", "S6 Demo Seller Ember", "s6-demo-seller-05@example.invalid"],
].map(([key, name, email]) => ({ key, id: deterministicUuid(key), name, email }));

const products = [
    ["apple-iphone-13", "Apple iPhone 13", "Apple", "Electronics", "Good", 28000, "Kozhikode", "A clean, fully synthetic demonstration listing for an iPhone 13. The sample describes a pre-owned 128 GB handset with normal signs of careful use. Demonstration data only; not an offer to sell.", true],
    ["lenovo-thinkpad-t480", "Lenovo ThinkPad T480", "Lenovo", "Electronics", "Like New", 24500, "Kochi", "A demonstration listing for a ThinkPad T480 with a matte display, comfortable keyboard and a tidy pre-owned finish. Demonstration data only; specifications and availability are illustrative.", false],
    ["sony-wh1000xm4", "Sony WH-1000XM4 Headphones", "Sony", "Electronics", "Good", 12000, "Thrissur", "Synthetic resale example for over-ear noise cancelling headphones, including a charging case and cable in the illustrative description. Demonstration data only; no real product is being offered.", true],
    ["canon-eos-1500d", "Canon EOS 1500D DSLR", "Canon", "Electronics", "Good", 22000, "Kannur", "A clearly marked demo listing for an entry-level DSLR body with a standard zoom lens and strap. The condition and included accessories are fictional sample details.", false],
    ["samsung-43-smart-tv", "Samsung 43-inch Smart TV", "Samsung", "Electronics", "Like New", 15000, "Bengaluru", "Synthetic example of a 43-inch smart television with remote control and tabletop stand. Demonstration data only; model features and availability are illustrative.", true],
    ["sony-playstation-5", "Sony PlayStation 5", "Sony", "Electronics", "Good", 32000, "Kochi", "A demo listing depicting a pre-owned game console with one controller and power cable. Demonstration data only; no account, game library or commercial sale is involved.", false],
    ["mountain-bicycle", "Mountain Bicycle", "Firefox", "Sports", "Good", 6500, "Kozhikode", "A fictional local listing for a 21-speed mountain bicycle with front suspension and recently checked brakes. Demonstration data only; specifications are illustrative.", true],
    ["wooden-study-table", "Wooden Study Table", "Local craft", "Home & Living", "Fair", 3500, "Thrissur", "A sample listing for a sturdy wooden study table with visible cosmetic wear and a compact drawer. Demonstration data only; dimensions and availability are fictional.", true],
    ["jbl-flip-speaker", "JBL Flip Bluetooth Speaker", "JBL", "Electronics", "Good", 2500, "Kannur", "An illustrative demo listing for a portable Bluetooth speaker with a fabric grille and charging port. Demonstration data only; playback and battery claims are not verified.", false],
    ["apple-watch-series-7", "Apple Watch Series 7", "Apple", "Electronics", "Like New", 14000, "Bengaluru", "Synthetic sample of a Series 7 smartwatch with sport band and charger. Demonstration data only; the listed condition and accessories are fictional.", true],
    ["logitech-wireless-keyboard", "Logitech Wireless Keyboard", "Logitech", "Accessories", "Good", 1500, "Kochi", "A demonstration listing for a compact wireless keyboard with receiver. Demonstration data only; no real seller, warranty or stock is represented.", false],
    ["lg-24-monitor", "LG 24-inch Monitor", "LG", "Electronics", "Like New", 6000, "Kozhikode", "Synthetic example of a 24-inch desktop monitor with stand and HDMI cable. Demonstration data only; display specifications are illustrative.", false],
    ["samsung-galaxy-s22", "Samsung Galaxy S22", "Samsung", "Electronics", "Good", 19500, "Thrissur", "A fictional listing for a Galaxy S22 handset with a protective case and charging cable. Demonstration data only; no device or accessories are actually available.", true],
    ["acoustic-guitar", "Acoustic Guitar", "Kadence", "Musical Instruments", "Good", 4500, "Kannur", "Demo listing for a full-size acoustic guitar with a soft case and tuner. Demonstration data only; instrument condition and included items are illustrative.", true],
    ["office-study-chair", "Office Study Chair", "Green Soul", "Home & Living", "Fair", 3000, "Bengaluru", "Synthetic example of an adjustable study chair with cosmetic wear and a stable base. Demonstration data only; features and availability are fictional.", true],
].map(([key, name, brand, category, condition, price, location, description, negotiable], index) => ({
    key,
    id: deterministicUuid(`listing:${key}`),
    sellerId: sellers[index % sellers.length].id,
    name,
    brand,
    category,
    condition,
    price,
    location,
    description,
    negotiable,
    publishedAt: new Date(PUBLISHED_AT.getTime() + index * 60_000),
}));

function assetPath(product, position) {
    return path.join(ROOT, "scripts", "assets", "resale-demo", `${product.key}-${position + 1}.png`);
}

function loadProduct(product) {
    const images = [0, 1, 2].map(position => {
        const filename = assetPath(product, position);
        if (!fs.existsSync(filename)) return { filename, missing: true };
        try {
            const content = fs.readFileSync(filename);
            const checked = V.listing({
                id: product.id, name: product.name, brand: product.brand,
                category: product.category, condition: product.condition,
                price: product.price, location: product.location,
                description: product.description, negotiable: product.negotiable,
                images: [`data:image/png;base64,${content.toString("base64")}`],
            }).images[0];
            return { ...checked, filename, missing: false };
        } catch (error) {
            return { filename, missing: false, error: error.message };
        }
    });
    return { ...product, images };
}

function expectedListingData(product) {
    return {
        name: product.name,
        brand: product.brand,
        category: product.category,
        condition: product.condition,
        pricePaise: BigInt(product.price) * 100n,
        location: product.location,
        description: product.description,
        negotiable: product.negotiable,
        status: "PUBLISHED",
        version: 3,
        publishedAt: product.publishedAt,
    };
}

function fixtureEvents(product, moderatorId) {
    const base = product.publishedAt.getTime();
    return [
        { version: 1, actorId: product.sellerId, action: "CREATE", reason: FIXTURE_REASON, createdAt: new Date(base - 120_000) },
        { version: 2, actorId: product.sellerId, action: "SUBMIT", reason: FIXTURE_REASON, createdAt: new Date(base - 60_000) },
        { version: 3, actorId: moderatorId, action: "APPROVE", reason: FIXTURE_REASON, createdAt: product.publishedAt },
    ];
}

function catalogue() { return products.map(loadProduct); }

module.exports = {
    ROOT, sellers, products, catalogue, loadProduct, deterministicUuid, assetPath,
    FIXTURE_REASON, expectedListingData, fixtureEvents,
};
