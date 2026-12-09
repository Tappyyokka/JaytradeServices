"use strict";

const { identityMatches } = require("./localGate");

function initializePrismaEnvironment(settings, options = {}) {
    const fileDatabaseUrl = options.fileDatabaseUrl;
    const environmentDatabaseUrl = Object.hasOwn(options, "environmentDatabaseUrl")
        ? options.environmentDatabaseUrl
        : process.env.DATABASE_URL;

    if (!settings || typeof settings.connectionString !== "string" || !settings.connectionString) {
        throw new Error("Guarded database connection is unavailable.");
    }
    if (typeof fileDatabaseUrl !== "string" || !fileDatabaseUrl || fileDatabaseUrl !== settings.connectionString) {
        throw new Error("Environment file and guarded database connection disagree.");
    }
    if (environmentDatabaseUrl !== undefined && environmentDatabaseUrl !== settings.connectionString) {
        throw new Error("Process DATABASE_URL conflicts with the guarded environment file target.");
    }

    // src/config/prisma.js constructs PrismaPg from this value at import time.
    process.env.DATABASE_URL = settings.connectionString;
    return settings;
}

async function assertPrismaIdentity(prisma, settings) {
    if (!prisma || typeof prisma.$queryRaw !== "function") {
        throw new Error("Prisma identity verification is unavailable.");
    }

    const rows = await prisma.$queryRaw`
        SELECT current_database() AS db,
               current_user AS role,
               session_user AS session_role,
               host(inet_server_addr()) AS address,
               inet_server_port() AS port
    `;
    const identity = Array.isArray(rows) ? rows[0] : null;
    const expected = { db: settings.database, role: settings.role };

    if (!identityMatches(expected, identity) || identity.port !== 5432) {
        throw new Error("Prisma connected database identity mismatch; fixture access stopped.");
    }
    return identity;
}

module.exports = { initializePrismaEnvironment, assertPrismaIdentity };
