// Run as a scheduled maintenance task. Retains recent revoked sessions for audit/debugging.
require("dotenv").config();
const prisma = require("../src/config/prisma");

async function main() {
  const cutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const result = await prisma.authSession.deleteMany({
    where: { OR: [{ expiresAt: { lt: cutoff } }, { revokedAt: { lt: cutoff } }] },
  });
  console.log(`Pruned ${result.count} old authentication sessions.`);
}

main().catch((error) => {
  console.error("Session cleanup failed:", error.code || error.name);
  process.exitCode = 1;
}).finally(() => prisma.$disconnect());
