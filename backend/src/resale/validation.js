"use strict";
const { validateDocument } = require("../applicationDocuments");
const MAX_IMAGE = 3 * 1024 * 1024;
const MAX_TOTAL = 6 * 1024 * 1024;
const CATEGORIES = new Set(["Electronics", "Fashion", "Home & Living", "Accessories", "Sports", "Musical Instruments", "Books", "Other"]);
const CONDITIONS = new Set(["Like New", "Excellent", "Good", "Fair", "Needs Repair"]);
const EDITABLE = ["DRAFT", "REJECTED", "PUBLISHED"];
const TRANSITIONS = { submit: { DRAFT: "PENDING_APPROVAL", REJECTED: "PENDING_APPROVAL" }, approve: { PENDING_APPROVAL: "PUBLISHED" }, reject: { PENDING_APPROVAL: "REJECTED" }, archive: { DRAFT: "ARCHIVED", REJECTED: "ARCHIVED", PENDING_APPROVAL: "ARCHIVED", PUBLISHED: "ARCHIVED", SOLD: "ARCHIVED" }, sold: { PUBLISHED: "SOLD" } };
function fail(status, message) { throw Object.assign(new Error(message), { status }); }
function text(value, max, required = true) {
    if (typeof value !== "string" || value.length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)) fail(422, "Invalid listing text.");
    const trimmed = value.trim();
    if (required && !trimmed) fail(422, "Complete all required fields.");
    return trimmed;
}
function strict(body, fields) {
    if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).some(k => !fields.includes(k))) fail(422, "Unexpected listing fields.");
}
function uuid(value) { if (typeof value !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value)) fail(422, "Invalid listing ID."); return value; }
function version(value) { if (!Number.isSafeInteger(value) || value < 1 || value >= 2147483647) fail(422, "Invalid listing version."); return value; }
function photo(value, position) {
    if (typeof value !== "string" || value.length > Math.ceil(MAX_IMAGE / 3) * 4 + 32) fail(413, "Photo exceeds 3 MB.");
    const match = /^data:(image\/(?:jpeg|png));base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
    if (!match) fail(422, "Use JPEG or PNG photos.");
    const content = Buffer.from(match[2], "base64");
    if (!content.length || content.length > MAX_IMAGE || content.toString("base64") !== match[2]) fail(422, "Invalid photo encoding or size.");
    const checked = validateDocument({ originalFilename: match[1] === "image/png" ? "photo.png" : "photo.jpg", declaredMimeType: match[1], content });
    return { position, mimeType: checked.verifiedMimeType, content, size: checked.fileSize, sha256: checked.sha256 };
}
function listing(body, editing = false) {
    strict(body, ["name", "category", "brand", "condition", "price", "location", "description", "negotiable", "images", editing ? "version" : "id"]);
    if (!CATEGORIES.has(body.category) || !CONDITIONS.has(body.condition) || typeof body.negotiable !== "boolean") fail(422, "Invalid category, condition or negotiation preference.");
    if (!Number.isSafeInteger(body.price) || body.price < 1 || body.price > 10000000) fail(422, "Price must be whole rupees between 1 and 10000000.");
    if (!Array.isArray(body.images) || body.images.length < 1 || body.images.length > 5) fail(422, "Add 1 to 5 photos.");
    const images = body.images.map(photo);
    if (images.reduce((n, image) => n + image.size, 0) > MAX_TOTAL) fail(413, "Total photo size must not exceed 6 MB.");
    const data = { name: text(body.name, 100), category: body.category, brand: text(body.brand, 60, false), condition: body.condition, pricePaise: BigInt(body.price) * 100n, location: text(body.location, 100), description: text(body.description, 1500), negotiable: body.negotiable };
    return { data, images, ...(editing ? { version: version(body.version) } : { id: uuid(body.id) }) };
}
function transition(status, action) { const next = TRANSITIONS[action]?.[status]; if (!next) fail(409, "Listing state changed or action is unavailable."); return next; }
function moderationAllowed(user) { return user?.role === "ADMIN" && ["SUPER", "MARKETPLACE"].includes(user.adminRole); }
function dataUrl(photo) { return `data:${photo.mimeType};base64,${Buffer.from(photo.content).toString("base64")}`; }
module.exports = { fail, strict, uuid, version, text, listing, transition, moderationAllowed, dataUrl, EDITABLE, MAX_IMAGE, MAX_TOTAL };
