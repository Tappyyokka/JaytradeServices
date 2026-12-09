"use strict";
const { configuredTarget, identityMatches } = require("./localGate");

function localEnvironment(prisma, flag = "RESALE_LOCAL_ENABLED") {
    return async (_req, res, next) => {
        const target = configuredTarget(process.env, flag);
        if (!target) return res.status(503).json({ message: "Resale is not enabled in this environment." });
        try {
            const [row] = await prisma.$queryRaw`SELECT current_database() AS db, current_user AS role, session_user AS session_role, host(inet_server_addr()) AS address, inet_server_port() AS port`;
            if (!identityMatches(target, row)) return res.status(503).json({ message: "Resale environment unavailable." });
            if (target.db === "indipay_registration_phase2") {
                const token = process.env.INDIPAY_REGISTRATION_DEMO_ISOLATION;
                if (!/^[a-f0-9]{64}$/.test(token || "")) return res.status(503).json({ message: "Isolated Resale authorization unavailable." });
                const [g] = await prisma.$queryRaw`SELECT pg_get_userbyid(s.nspowner) AS schema_owner,
                    pg_get_userbyid(t.relowner) AS table_owner,
                    has_schema_privilege(current_user,s.oid,'USAGE') AS usage,
                    has_schema_privilege(current_user,s.oid,'CREATE') AS create,
                    has_table_privilege(current_user,t.oid,'SELECT') AS read,
                    has_table_privilege(current_user,t.oid,'INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER') AS write,
                    (SELECT count(*)::int FROM indipay_demo_guard.isolation WHERE purpose='indipay-registration'
                     AND database_name=current_database() AND login_role=session_user AND token=${token}) AS matches
                    FROM pg_namespace s JOIN pg_class t ON t.relnamespace=s.oid
                    WHERE s.nspname='indipay_demo_guard' AND t.relname='isolation'`;
                if (!g || g.schema_owner !== "postgres" || g.table_owner !== "postgres" || !g.usage || g.create || !g.read || g.write || g.matches !== 1) return res.status(503).json({ message: "Isolated Resale authorization unavailable." });
            }
            next();
        } catch { res.status(503).json({ message: "Resale environment unavailable." }); }
};
}
module.exports = localEnvironment;
