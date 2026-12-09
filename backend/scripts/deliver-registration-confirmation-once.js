"use strict";

const prisma = require("../src/config/prisma");
const { deliverOne } = require("../src/registrationPaymentConfirmationWorker");

async function main() {
    if (process.argv.length !== 3 || process.argv[2] !== "--once") {
        throw Object.assign(new Error("A bounded --once invocation is required."), { code: "ONE_SHOT_REQUIRED" });
    }
    if (process.env.INDIPAY_REGISTRATION_CONFIRMATION_WORKER_ENABLED !== "1") {
        throw Object.assign(new Error("The worker's explicit synthetic enable flag is off."), { code: "WORKER_DISABLED" });
    }
    const processed = await deliverOne(prisma);
    console.log(processed ? "One registration confirmation job was processed." : "No eligible v2 confirmation was claimed.");
}

main().catch((error) => {
    console.error("One-shot registration confirmation delivery refused:", error.code || error.name);
    process.exitCode = 1;
}).finally(async () => {
    await prisma.$disconnect().catch(() => {});
});
