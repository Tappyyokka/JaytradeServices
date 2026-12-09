"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { initializePrismaEnvironment, assertPrismaIdentity } = require("../src/resale/operatorDatabase");

const guarded = {
    connectionString: "postgresql://local-role:synthetic-secret@127.0.0.1:5432/indipay",
    database: "indipay",
    role: "postgres",
};

test("operator environment initializes missing DATABASE_URL from the exact guarded connection", () => {
    const previous = process.env.DATABASE_URL;
    try {
        delete process.env.DATABASE_URL;
        const result = initializePrismaEnvironment(guarded, { fileDatabaseUrl: guarded.connectionString });
        assert.equal(result.connectionString, guarded.connectionString);
        assert.equal(process.env.DATABASE_URL, guarded.connectionString);
    } finally {
        if (previous === undefined) delete process.env.DATABASE_URL;
        else process.env.DATABASE_URL = previous;
    }
});

test("operator environment rejects a conflicting process URL without exposing credentials", () => {
    const previous = process.env.DATABASE_URL;
    try {
        process.env.DATABASE_URL = "postgresql://other:do-not-print@localhost:5432/indipay";
        assert.throws(
            () => initializePrismaEnvironment(guarded, { fileDatabaseUrl: guarded.connectionString }),
            error => error.message.includes("conflicts") &&
                !error.message.includes("do-not-print") &&
                !error.message.includes("synthetic-secret"),
        );
    } finally {
        if (previous === undefined) delete process.env.DATABASE_URL;
        else process.env.DATABASE_URL = previous;
    }
});

test("operator environment rejects disagreement between the file and migration guard", () => {
    assert.throws(
        () => initializePrismaEnvironment(guarded, { fileDatabaseUrl: "postgresql://different-target" }),
        /Environment file and guarded database connection disagree/,
    );
});

test("Prisma identity check accepts only the expected database, roles, loopback and port", async () => {
    const valid = {
        db: "indipay", role: "postgres", session_role: "postgres", address: "::1", port: 5432,
    };
    const prisma = { $queryRaw: async () => [valid] };
    assert.equal(await assertPrismaIdentity(prisma, guarded), valid);
    for (const changed of [
        { ...valid, db: "jaytrade" },
        { ...valid, role: "other" },
        { ...valid, session_role: "other" },
        { ...valid, address: "192.0.2.10" },
        { ...valid, port: 5433 },
    ]) {
        await assert.rejects(assertPrismaIdentity({ $queryRaw: async () => [changed] }, guarded), /identity mismatch/);
    }
});
