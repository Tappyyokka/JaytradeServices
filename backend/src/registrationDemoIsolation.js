async function registrationDemoEnabled(db, env = process.env) {
    if (env.NODE_ENV !== "development" || env.RENDER) return false;
    if (env.MANUAL_FINANCIAL_TEST_MODE === "1") {
        try {
            const [identity] = await db.$queryRaw`SELECT current_database() AS db, inet_server_addr()::text AS address, inet_server_port() AS port, current_user AS role, session_user AS session_role`;
            return identity?.db === "indipay" && ["::1", "::1/128", "127.0.0.1", "127.0.0.1/32"].includes(identity.address) && identity.port === 5432 && identity.role === "postgres" && identity.session_role === "postgres";
        } catch { return false; }
    }
    if (env.INDIPAY_REGISTRATION_DEMO !== "1") return false;
    return registrationDemoIsolationMatches(db, env);
}

async function registrationDemoIsolationMatches(db, env = process.env) {
    const token = env.INDIPAY_REGISTRATION_DEMO_ISOLATION;
    if (!/^[a-f0-9]{64}$/.test(token ?? "")) return false;

    try {
        const [result] = await db.$queryRaw`
            SELECT EXISTS (
                SELECT 1 FROM indipay_demo_guard.isolation
                WHERE purpose = 'indipay-registration' AND token = ${token}
                    AND database_name = current_database() AND login_role = session_user
            ) AS allowed
        `;
        return result?.allowed === true;
    } catch {
        // Ordinary databases have no isolation schema. Unavailable guards fail closed.
        return false;
    }
}

module.exports = { registrationDemoEnabled, registrationDemoIsolationMatches };
