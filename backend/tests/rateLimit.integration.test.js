const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { fork } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const { createHmac } = require("node:crypto");
const { parse } = require("dotenv");
const env = parse(fs.readFileSync(path.join(__dirname, "../.env.phase2.local")));
const url = new URL(env.INDIPAY_DEMO_DATABASE_URL);
if (url.pathname !== "/indipay_registration_phase2" || url.username !== "indipay_phase2_app" || !["localhost", "127.0.0.1"].includes(url.hostname)) throw new Error("Unsafe rate-limit test target");
Object.assign(process.env, { NODE_ENV: "development", DATABASE_URL: url.href, JWT_SECRET: env.JWT_SECRET, INDIPAY_REGISTRATION_DEMO_ISOLATION: env.INDIPAY_REGISTRATION_DEMO_ISOLATION });

if (process.argv[2] === "worker") {
    const express = require("express");
    const app = express();
    app.get("/limited", require("../src/rateLimit")({ limit: 5, windowMs: 60_000, key: (req) => req.query.key }), (_req, res) => res.sendStatus(204));
    const server = app.listen(0, "127.0.0.1", () => process.send({ port: server.address().port }));
    process.on("disconnect", () => server.close(() => process.exit(0)));
} else {
    const prisma = require("../src/config/prisma");
    const { registrationDemoIsolationMatches } = require("../src/registrationDemoIsolation");
    const app = require("express")();
    const limit = require("../src/rateLimit");
    app.set("trust proxy", false);
    app.get("/limited", limit({ limit: 5, windowMs: 60_000, key: (req) => req.query.key }), (_req, res) => res.sendStatus(204));
    const request = (base, key, headers = {}) => fetch(`${base}/limited?key=${encodeURIComponent(key)}`, { headers });

    test("shared PostgreSQL rate-limit counters", async () => {
        assert.equal(await registrationDemoIsolationMatches(prisma), true);
        const server = app.listen(0, "127.0.0.1");
        await new Promise((resolve) => server.once("listening", resolve));
        const base = `http://127.0.0.1:${server.address().port}`;
        const worker = fork(__filename, ["worker"], { env: process.env, stdio: ["ignore", "ignore", "pipe", "ipc"] });
        const key = `phase5d:${randomUUID()}`;
        const namespace = createHmac("sha256", env.JWT_SECRET).update("5:60000").digest("hex").slice(0, 16);
        const digest = createHmac("sha256", env.JWT_SECRET).update(`${namespace}:${key}`).digest("hex");
        let workerBase;
        try {
            const port = await new Promise((resolve, reject) => { worker.once("message", (m) => resolve(m.port)); worker.once("error", reject); });
            workerBase = `http://127.0.0.1:${port}`;
            const firstBatch = await Promise.all(Array.from({ length: 10 }, (_, i) => request(i % 2 ? base : workerBase, key)));
            assert.equal(firstBatch.filter((r) => r.status === 204).length, 5, "exactly five concurrent admissions");
            assert.equal(firstBatch.filter((r) => r.status === 429).length, 5);
            const limited = firstBatch.find((r) => r.status === 429);
            assert.ok(Number(limited.headers.get("retry-after")) >= 1);
            worker.disconnect();
            await new Promise((resolve) => worker.once("exit", resolve));
            const restarted = fork(__filename, ["worker"], { env: process.env, stdio: ["ignore", "ignore", "pipe", "ipc"] });
            try {
                const port2 = await new Promise((resolve, reject) => { restarted.once("message", (m) => resolve(m.port)); restarted.once("error", reject); });
                assert.equal((await request(`http://127.0.0.1:${port2}`, key)).status, 429, "counter persists after process restart");
                const spoof = await request(`http://127.0.0.1:${port2}`, `${key}:spoof-test`, { "x-forwarded-for": "198.51.100.42" });
                assert.equal(spoof.status, 204, "forwarded header is ignored by default");
                restarted.disconnect();
            } finally {
                if (restarted.connected) restarted.disconnect();
            }
        } finally {
            if (worker.connected) worker.disconnect();
            await new Promise((resolve) => server.close(resolve));
            await prisma.rateLimitCounter.deleteMany({ where: { key: digest } });
            await prisma.$disconnect();
        }
    });
}
