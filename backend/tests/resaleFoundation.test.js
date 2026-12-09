"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const V = require("../src/resale/validation");
const { configuredTarget, identityMatches } = require("../src/resale/localGate");
const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGOUcMtkYGBgYmBgYGBgAAAJLQDLcyddEwAAAABJRU5ErkJggg==";
const jpg = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAACAAIDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDzuiiivWPIP//Z";
const valid = () => ({ id: "12345678-abcd-4abc-8abc-123456789abc", name: "  Test camera  ", category: "Electronics", brand: "", condition: "Good", price: 10000000, location: "Test city", description: "Synthetic fixture", negotiable: false, images: [png, jpg] });
const local = { RESALE_LOCAL_ENABLED: "1", NODE_ENV: "development", DATABASE_URL: "postgresql://postgres:dummy@localhost:5432/indipay?schema=public" };
test("valid create maps whole rupees to exact paise and hashes structurally checked photos", () => {
    const result = V.listing(valid());
    assert.equal(result.data.pricePaise, 1000000000n); assert.equal(result.data.name, "Test camera"); assert.equal(result.images.length, 2);
    assert.equal(result.images[0].position, 0); assert.equal(result.images[1].mimeType, "image/jpeg"); assert.equal(result.images[0].sha256.length, 64);
    assert.equal(V.dataUrl(result.images[0]), png); assert.equal(V.dataUrl(result.images[1]), jpg);
});
test("rejects mass assignment, unrecognized categories and spoofed owner/status", () => {
    for (const extra of [{ sellerId: "other" }, { status: "PUBLISHED" }, { pricePaise: "1" }, { role: "ADMIN" }, { category: "Unknown" }, { condition: "New" }, { negotiable: "false" }]) assert.throws(() => V.listing({ ...valid(), ...extra }));
});
test("rejects noninteger, negative, overflow and string prices", () => {
    for (const price of [0, -1, 1.5, "100", NaN, Infinity, 10000001, Number.MAX_SAFE_INTEGER]) assert.throws(() => V.listing({ ...valid(), price }));
});
test("rejects invalid UUID, versions and blank or oversized text", () => {
    for (const data of [{ id: "bad" }, { name: "  " }, { brand: "x".repeat(61) }, { description: "x".repeat(1501) }, { location: "x\u0000y" }]) assert.throws(() => V.listing({ ...valid(), ...data }));
    const { id, ...edit } = valid(); assert.equal(V.listing({ ...edit, version: 2 }, true).version, 2);
    for (const version of [0, "1", 1.5, 2147483647]) assert.throws(() => V.listing({ ...edit, version }, true));
    assert.throws(() => V.listing({ ...edit, version: 1, id }, true));
});
test("rejects SVG, WebP, invalid bytes, mismatched MIME, malformed base64 and excess images", () => {
    const invalid = [[], Array(6).fill(png), ["data:image/svg+xml;base64,PHN2Zz4="], ["data:image/webp;base64,AAAA"], ["data:image/png;base64,AAAA"], [jpg.replace("image/jpeg", "image/png")], [png + "="], ["https://example.invalid/a.png"], ["data:image/png;base64," + "A".repeat(4*1024*1024+50)]];
    for (const images of invalid) assert.throws(() => V.listing({ ...valid(), images }));
});
test("only allowed state transitions are accepted; rejected needs resubmission", () => {
    assert.equal(V.transition("DRAFT", "submit"), "PENDING_APPROVAL"); assert.equal(V.transition("REJECTED", "submit"), "PENDING_APPROVAL"); assert.equal(V.transition("PENDING_APPROVAL", "approve"), "PUBLISHED"); assert.equal(V.transition("PENDING_APPROVAL", "reject"), "REJECTED"); assert.equal(V.transition("PUBLISHED", "sold"), "SOLD"); assert.equal(V.transition("SOLD", "archive"), "ARCHIVED");
    for (const [status, action] of [["DRAFT","approve"],["PUBLISHED","approve"],["REJECTED","approve"],["PENDING_APPROVAL","sold"],["ARCHIVED","submit"],["SOLD","submit"],["PUBLISHED","submit"]]) assert.throws(() => V.transition(status, action));
});
test("moderation is exact explicit marketplace or super admin, no null-role fallback", () => {
    assert.equal(V.moderationAllowed({role:"ADMIN",adminRole:"MARKETPLACE"}),true); assert.equal(V.moderationAllowed({role:"ADMIN",adminRole:"SUPER"}),true);
    for (const user of [{role:"ADMIN",adminRole:null},{role:"ADMIN",adminRole:"FINANCE"},{role:"CUSTOMER",adminRole:"SUPER"},null]) assert.equal(V.moderationAllowed(user),false);
});
test("feature gate rejects production, remote, unsupported DB and role even with explicit flag", () => {
    assert.deepEqual(configuredTarget(local),{db:"indipay",role:"postgres"});
    assert.deepEqual(configuredTarget({...local,DATABASE_URL:"postgresql://indipay_phase2_app:dummy@[::1]:5432/indipay_registration_phase2"}),{db:"indipay_registration_phase2",role:"indipay_phase2_app"});
    for (const override of [{NODE_ENV:"production"},{NODE_ENV:undefined},{RENDER:"1"},{RESALE_LOCAL_ENABLED:"0"},{DATABASE_URL:"postgresql://postgres:dummy@remote.invalid:5432/indipay"},{DATABASE_URL:"postgresql://postgres:dummy@localhost:5432/other"},{DATABASE_URL:"postgresql://postgres:dummy@localhost:5432/indipay_registration_phase2"},{DATABASE_URL:"postgresql://postgres:dummy@localhost:5432/indipay?schema=other"},{DATABASE_URL:"postgresql://postgres:dummy@localhost:5432/indipay?options=-c"}]) assert.equal(configuredTarget({...local,...override}),null);
});
test("connected database must match role, session role, port and actual loopback", () => {
    const target = configuredTarget(local), row = {db:"indipay",role:"postgres",session_role:"postgres",address:"::1",port:5432};
    assert.equal(identityMatches(target,row),true);
    for (const override of [{db:"other"},{role:"other"},{session_role:"other"},{address:"1.1.1.1"},{port:5433}]) assert.equal(identityMatches(target,{...row,...override}),false);
});
