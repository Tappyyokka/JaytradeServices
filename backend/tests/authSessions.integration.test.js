const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { fork } = require("node:child_process");
const { randomUUID, randomInt } = require("node:crypto");
const jwt = require("jsonwebtoken");
const bcrypt = require("bcryptjs");
const { parse } = require("dotenv");

const env = parse(fs.readFileSync(path.join(__dirname, "../.env.phase2.local")));
const target = new URL(env.INDIPAY_DEMO_DATABASE_URL);
if (!["localhost", "127.0.0.1", "[::1]"].includes(target.hostname) ||
    target.pathname !== "/indipay_registration_phase2" || target.username !== "indipay_phase2_app" ||
    process.env.NODE_ENV === "production" || process.env.RENDER) throw new Error("Unsafe integration test target.");
Object.assign(process.env, { NODE_ENV: "development", DATABASE_URL: target.href,
    JWT_SECRET: env.JWT_SECRET, INDIPAY_REGISTRATION_DEMO_ISOLATION: env.INDIPAY_REGISTRATION_DEMO_ISOLATION,
    INDIPAY_REGISTRATION_DEMO: "0", INDIPAY_DURABLE_DELIVERY: "1" });

if (process.argv[2] === "second-server") {
    if (process.env.AUTH_TEST_INVALID_DB === "1") {
        process.env.DATABASE_URL = "postgresql://test:test@127.0.0.1:1/indipay_registration_phase2";
    }
    const app = require("../server");
    const server = app.listen(0, "127.0.0.1", () => process.send({ port: server.address().port }));
    process.on("disconnect", () => server.close(() => process.exit(0)));
} else {
    const db = require("../src/config/prisma");
    const { registrationDemoIsolationMatches } = require("../src/registrationDemoIsolation");
    const app = require("../server");

    test("PostgreSQL-backed Indipay sessions", async (t) => {
        assert.equal(await registrationDemoIsolationMatches(db), true);
        const server = app.listen(0, "127.0.0.1");
        await new Promise((resolve) => server.once("listening", resolve));
        const base = `http://127.0.0.1:${server.address().port}`;
        const child = fork(__filename, ["second-server"], { env: process.env, stdio: ["ignore", "ignore", "pipe", "ipc"] });
        const childPort = await new Promise((resolve, reject) => {
            child.once("message", ({ port }) => resolve(port));
            child.once("error", reject);
            child.once("exit", (code) => reject(new Error(`Second server exited: ${code}`)));
        });
        const base2 = `http://127.0.0.1:${childPort}`;
        const identifiers = [];
        const applicationIds = [];
        const walletUsers = [];
        const request = async (url, route, cookie, body) => {
            const headers = { Origin: "http://localhost:5173", ...(cookie ? { cookie } : {}),
                ...(body ? { "content-type": "application/json" } : {}) };
            if (body && (route === "login" || route === "logout")) {
                if (route === "logout" && cookie) {
                    const csrf = await fetch(url + "/api/auth/csrf", { headers: { Origin: "http://localhost:5173", cookie } }).then((r) => r.json());
                    headers["x-csrf-token"] = csrf.csrfToken;
                } else {
                    const csrf = await fetch(url + "/api/auth/csrf-preauth", { headers: { Origin: "http://localhost:5173" } }).then((r) => r.json());
                    headers["x-csrf-token"] = csrf.csrfToken;
                }
            }
            const response = await fetch(url + "/api/auth/" + route, {
                method: body ? "POST" : "GET", headers,
                ...(body ? { body: JSON.stringify(body) } : {}),
            });
            return { status: response.status, cookie: response.headers.get("set-cookie")?.split(";")[0],
                data: await response.json() };
        };
        const register = async () => {
            const marker = randomUUID().slice(0, 8);
            const email = `auth-${marker}@example.invalid`;
            identifiers.push(email);
            const password = `Safe-${randomUUID()}`;
            const csrf = await fetch(base + "/api/auth/csrf-preauth", { headers: { Origin: "http://localhost:5173" } }).then((r) => r.json());
            const result = await fetch(base + "/api/auth/register", { method: "POST", headers: { Origin: "http://localhost:5173", "x-csrf-token": csrf.csrfToken, "content-type": "application/json" }, body: JSON.stringify({ fullName: "Session Test", mobile: `9${randomInt(100000000, 1000000000)}`, email, password }) }).then(async (r) => ({ status: r.status, cookie: r.headers.get("set-cookie")?.split(";")[0], data: await r.json() }));
            assert.equal(result.status, 201, result.data.message);
            return { email, password, cookie: result.cookie, id: result.data.user.id };
        };
        try {
            const a = await register();
            const b = await register();
            const applicationA = `AUTH-${randomUUID()}`;
            const applicationB = `AUTH-${randomUUID()}`;
            applicationIds.push(applicationA, applicationB);
            await db.application.createMany({ data: [a, b].map((user, index) => ({
                applicationId: index ? applicationB : applicationA, userId: user.id,
                fullName: "Synthetic Security Test", mobile: "9876543210", email: user.email,
                service: "Synthetic service", address: "Test address", district: "Test district",
                state: "Test state", pincode: "123456",
            })) });
            await db.marketplaceWallet.createMany({ data: [
                { userId: a.id, balancePaise: 12345 }, { userId: b.id, balancePaise: 67890 },
            ] });
            walletUsers.push(a.id, b.id);
            const adminEmail = `auth-admin-${randomUUID().slice(0, 8)}@example.invalid`;
            identifiers.push(adminEmail);
            const adminPassword = `Safe-${randomUUID()}`;
            const admin = await db.user.create({ data: { name: "Session Test Admin", email: adminEmail,
                password: await bcrypt.hash(adminPassword, 12), role: "ADMIN", adminRole: "SUPER" } });
            const adminLogin = await request(base, "login", null, { email: adminEmail, password: adminPassword, mode: "admin" });
            assert.equal(adminLogin.status, 200);
            const financeEmail = `auth-finance-${randomUUID().slice(0, 8)}@example.invalid`;
            identifiers.push(financeEmail);
            const financePassword = `Safe-${randomUUID()}`;
            await db.user.create({ data: { name: "Session Test Finance", email: financeEmail,
                password: await bcrypt.hash(financePassword, 12), role: "ADMIN", adminRole: "FINANCE" } });
            const financeLogin = await request(base, "login", null, { email: financeEmail, password: financePassword, mode: "admin" });
            const adminCsrf = (await fetch(base + "/api/auth/csrf", { headers: { Origin: "http://localhost:5173", cookie: adminLogin.cookie } }).then((r) => r.json())).csrfToken;
            await t.test("registration and cross-process authenticated read", async () => {
                assert.equal((await request(base2, "me", a.cookie)).status, 200);
                assert.equal((await request(base, "me", b.cookie)).status, 200);
            });
            await t.test("application, wallet, referral and store reads retain authentication", async () => {
                for (const route of ["/api/my-applications", "/api/customer-money", "/api/auth/referrals", "/api/marketplace/account"]) {
                    assert.equal((await fetch(base + route, { headers: { cookie: a.cookie } })).status, 200, route);
                    assert.equal((await fetch(base + route)).status, 401, route);
                }
            });
            await t.test("customer application and wallet records remain isolated", async () => {
                const own = await fetch(base + "/api/my-applications", { headers: { cookie: a.cookie } }).then((r) => r.json());
                assert.deepEqual(own.applications.map((row) => row.applicationId), [applicationA]);
                const status = async (cookie, id) => fetch(base + `/api/applications/${id}/jaytrade-status`, { headers: { Origin: "http://localhost:5173", cookie } });
                assert.equal((await status(a.cookie, applicationA)).status, 200);
                assert.equal((await status(a.cookie, applicationB)).status, 403);
                assert.equal((await status(b.cookie, applicationA)).status, 403);
                const walletA = await fetch(base + "/api/customer-money", { headers: { cookie: a.cookie } }).then((r) => r.json());
                const walletB = await fetch(base + "/api/customer-money", { headers: { cookie: b.cookie } }).then((r) => r.json());
                assert.equal(walletA.wallet.balancePaise, 12345);
                assert.equal(walletB.wallet.balancePaise, 67890);
                assert.equal(JSON.stringify(walletA).includes("67890"), false);
                assert.equal(JSON.stringify(walletB).includes("12345"), false);
            });
            await t.test("ordinary customers cannot modify application status or financial records", async () => {
                const csrf = (await fetch(base + "/api/auth/csrf", { headers: { Origin: "http://localhost:5173", cookie: a.cookie } }).then((r) => r.json())).csrfToken;
                const status = await fetch(base + `/api/applications/${applicationB}/status`, { method: "PATCH", headers: {
                    Origin: "http://localhost:5173", cookie: a.cookie, "X-CSRF-Token": csrf, "content-type": "application/json",
                }, body: JSON.stringify({ status: "Completed", userId: a.id, amountPaise: 1 }) });
                assert.equal(status.status, 403);
                assert.equal((await db.application.findUnique({ where: { applicationId: applicationB } })).status, "Pending");
                assert.equal((await db.marketplaceWallet.findUnique({ where: { userId: a.id } })).balancePaise, 12345);
                assert.equal((await db.marketplaceWallet.findUnique({ where: { userId: b.id } })).balancePaise, 67890);
            });
            await t.test("application creation ignores protected client fields", async () => {
                const csrf = (await fetch(base + "/api/auth/csrf", { headers: { Origin: "http://localhost:5173", cookie: a.cookie } }).then((r) => r.json())).csrfToken;
                const response = await fetch(base + "/api/applications", { method: "POST", headers: {
                    Origin: "http://localhost:5173", cookie: a.cookie, "X-CSRF-Token": csrf, "content-type": "application/json",
                }, body: JSON.stringify({ fullName: "Safe Application", mobile: "9876543210", email: a.email,
                    service: "Synthetic service", address: "Test address", district: "Test district", state: "Test state", pincode: "123456",
                    userId: b.id, status: "Completed", leadSyncStatus: "SYNCED", leadId: "attacker", amountPaise: 1, assignedEmployee: "attacker" }) });
                assert.equal(response.status, 201);
                const result = await response.json();
                applicationIds.push(result.applicationId);
                const saved = await db.application.findUnique({ where: { applicationId: result.applicationId } });
                assert.equal(saved.userId, a.id);
                assert.equal(saved.status, "Pending");
                assert.equal(saved.leadSyncStatus, "PENDING");
                assert.equal(saved.leadId, null);
            });
            await t.test("missing, malformed, legacy, bad signature and expired tokens", async () => {
                assert.equal((await request(base, "me")).status, 401);
                assert.equal((await request(base, "me", "indipay_token=garbage")).status, 401);
                const legacy = jwt.sign({ userId: a.id }, env.JWT_SECRET, { expiresIn: "7d" });
                const bad = jwt.sign({ userId: a.id, sid: randomUUID() }, "wrong-secret", { expiresIn: "7d" });
                const expired = jwt.sign({ userId: a.id, sid: randomUUID() }, env.JWT_SECRET, { expiresIn: -1 });
                const malformedSid = jwt.sign({ userId: a.id, sid: "not-a-session" }, env.JWT_SECRET, { expiresIn: "7d" });
                const missingSession = jwt.sign({ userId: a.id, sid: randomUUID() }, env.JWT_SECRET, { expiresIn: "7d" });
                for (const token of [legacy, bad, expired, malformedSid, missingSession]) {
                    assert.equal((await request(base, "me", `indipay_token=${token}`)).status, 401);
                }
            });
            const token = a.cookie.split("=")[1];
            const claims = jwt.verify(token, env.JWT_SECRET);
            await t.test("mismatched and expired server sessions", async () => {
                const mismatched = jwt.sign({ userId: b.id, sid: claims.sid }, env.JWT_SECRET, { expiresIn: "7d" });
                assert.equal((await request(base, "me", `indipay_token=${mismatched}`)).status, 401);
                await db.authSession.update({ where: { id: claims.sid }, data: { expiresAt: new Date(Date.now() - 1000) } });
                assert.equal((await request(base, "me", a.cookie)).status, 401);
            });
            const login = () => request(base, "login", null, { email: a.email, password: a.password, mode: "customer" });
            const [device1, device2] = await Promise.all([login(), login()]);
            assert.equal(device1.status, 200);
            assert.equal(device2.status, 200);
            assert.notEqual(device1.cookie, device2.cookie);
            await t.test("customer cannot access admin routes or use admin sign-in", async () => {
                assert.equal((await fetch(base + "/api/admin-centre/dashboard", { headers: { Origin: "http://localhost:5173", cookie: device2.cookie } })).status, 403);
                assert.equal((await request(base, "login", null, { email: a.email, password: a.password, mode: "admin" })).status, 403);
                assert.equal((await request(base, "login", null, { email: adminEmail, password: adminPassword, mode: "customer" })).status, 403);
                assert.equal((await fetch(base + "/api/admin-centre/session", { headers: { cookie: adminLogin.cookie } })).status, 200);
            });
            await t.test("admin area permissions remain scoped", async () => {
                const walletRecords = await fetch(base + "/api/admin-centre/records/wallets", { headers: { cookie: financeLogin.cookie } });
                const customerRecords = await fetch(base + "/api/admin-centre/records/customers", { headers: { cookie: financeLogin.cookie } });
                assert.equal(walletRecords.status, 200);
                assert.equal(customerRecords.status, 403);
            });
            await t.test("logout revokes only one device across processes", async () => {
                assert.equal((await request(base2, "me", device1.cookie)).status, 200);
                const device1Csrf = (await fetch(base + "/api/auth/csrf", { headers: { Origin: "http://localhost:5173", cookie: device1.cookie } }).then((r) => r.json())).csrfToken;
                assert.equal((await fetch(base + "/api/auth/logout", { method: "POST", headers: { Origin: "http://localhost:5173", cookie: device1.cookie } })).status, 403);
                assert.equal((await fetch(base + "/api/auth/logout", { method: "POST", headers: { Origin: "http://localhost:5173", "x-csrf-token": "bad", cookie: device1.cookie } })).status, 403);
                assert.equal((await request(base, "logout", device1.cookie, {})).status, 200);
                assert.equal((await request(base2, "me", device1.cookie)).status, 401);
                assert.equal((await request(base2, "me", device2.cookie)).status, 200);
                const repeated = await fetch(base + "/api/auth/logout", { method: "POST", headers: { Origin: "http://localhost:5173", cookie: device1.cookie, "x-csrf-token": device1Csrf } });
                assert.equal(repeated.status, 200);
            });
            await t.test("database outage fails closed", async () => {
                const unavailable = fork(__filename, ["second-server"], {
                    env: { ...process.env, AUTH_TEST_INVALID_DB: "1" }, stdio: ["ignore", "ignore", "pipe", "ipc"],
                });
                try {
                    const port = await new Promise((resolve, reject) => {
                        unavailable.once("message", ({ port }) => resolve(port));
                        unavailable.once("error", reject);
                        unavailable.once("exit", (code) => reject(new Error(`Outage test server exited: ${code}`)));
                    });
                    assert.equal((await request(`http://127.0.0.1:${port}`, "me", device2.cookie)).status, 503);
                } finally {
                    unavailable.disconnect();
                }
            });
            await t.test("deactivation permanently revokes earlier sessions", async () => {
                const update = (isActive) => fetch(base + `/api/admin-centre/manage/customers/${a.id}`, {
                    method: "PUT", headers: { Origin: "http://localhost:5173", cookie: adminLogin.cookie, "content-type": "application/json", "X-Indipay-Admin": "1", "X-CSRF-Token": adminCsrf },
                    body: JSON.stringify({ isActive, confirmed: true, remarks: "Synthetic session test" }),
                });
                assert.equal((await update(false)).status, 200);
                assert.equal((await request(base, "me", device2.cookie)).status, 401);
                assert.equal((await login()).status, 403);
                assert.equal((await update(true)).status, 200);
                assert.equal((await request(base2, "me", device2.cookie)).status, 401);
            });
        } finally {
            child.disconnect();
            await new Promise((resolve) => server.close(resolve));
            const syntheticUsers = (await db.user.findMany({ where: { email: { in: identifiers } }, select: { id: true } })).map((row) => row.id);
            await db.adminAudit.deleteMany({ where: { actorId: { in: syntheticUsers } } });
            await db.applicationDelivery.deleteMany({ where: { applicationId: { in: applicationIds } } });
            await db.application.deleteMany({ where: { applicationId: { in: applicationIds } } });
            await db.marketplaceLedgerEntry.deleteMany({ where: { userId: { in: walletUsers } } });
            await db.marketplaceWallet.deleteMany({ where: { userId: { in: walletUsers } } });
            await db.$transaction(async (tx) => {
                await tx.$queryRaw`SELECT set_config('indipay.test_fixture_cleanup_token', ${process.env.INDIPAY_REGISTRATION_DEMO_ISOLATION}, true)`;
                await tx.customerMoneyLedgerEntry.deleteMany({ where: { userId: { in: syntheticUsers } } });
                await tx.customerMoneyAccount.deleteMany({ where: { userId: { in: syntheticUsers } } });
            });
            await db.user.deleteMany({ where: { email: { in: identifiers } } });
            await db.$disconnect();
        }
    });
}

