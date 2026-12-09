const MIN_RUPEES = 1n;
const MAX_RUPEES = 100_000_000n;
const LOAN_SERVICES = new Set([
    "Housing Loan",
    "Mudra Loan",
    "Property Loan",
    "Personal Loan",
    "Business Loan – Secured",
    "Business Loan – Unsecured",
    "Take Over Loan",
    "MSME Loan",
]);

function validateRequestedLoanAmount(service, value, flowVersion) {
    const eligible = LOAN_SERVICES.has(service);
    if (flowVersion !== undefined && flowVersion !== "requested-loan-v1") {
        return { error: "Unsupported application flow." };
    }
    if (flowVersion === "requested-loan-v1" && !eligible) {
        return { error: "Requested loan amounts are only available for financial loan services." };
    }
    if (value === undefined) {
        return flowVersion === "requested-loan-v1"
            ? { error: "Enter a requested loan amount." }
            : { paise: null, canonicalRupees: null, legacy: true };
    }
    if (!eligible) return { error: "A requested loan amount cannot be attached to this service." };
    if (typeof value !== "string" || !/^[1-9][0-9]{0,8}$/.test(value)) {
        return { error: "Enter a whole rupee amount from ₹1 to ₹10 crore." };
    }
    const rupees = BigInt(value);
    if (rupees < MIN_RUPEES || rupees > MAX_RUPEES) {
        return { error: "Enter a whole rupee amount from ₹1 to ₹10 crore." };
    }
    return { paise: rupees * 100n, canonicalRupees: rupees.toString(), legacy: false };
}

function serializeApplication(application) {
    if (!application) return application;
    return {
        ...application,
        requestedLoanAmountPaise: application.requestedLoanAmountPaise == null
            ? null : application.requestedLoanAmountPaise.toString(),
    };
}

module.exports = { LOAN_SERVICES, MAX_RUPEES, validateRequestedLoanAmount, serializeApplication };
