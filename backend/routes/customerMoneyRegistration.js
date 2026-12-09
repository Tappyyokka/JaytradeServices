"use strict";

const express = require("express");
const { authenticateCustomer } = require("./auth");
const prisma = require("../src/config/prisma");
const rateLimit = require("../src/rateLimit");
const {
    customerMoneyRegistrationEnabled, recordRegistrationPayment,
    registrationPaymentHistory, registrationPaymentAcknowledgement, registrationQuote,
    registrationCompletionStatus,
} = require("../src/customerMoneyRegistration");
const { generateRegistrationPaymentAcknowledgementPdf } = require("../src/registrationPaymentPdf");
const { deriveRegistrationPaymentStatus, paymentSnapshots } = require("../src/registrationPaymentStatus");

const router = express.Router();

function customerOnly(req, res, next) {
    if (!["CUSTOMER", "SELLER"].includes(req.user.role)) return res.status(403).json({ message: "Customer access required." });
    next();
}

function handle(action) {
    return async (req, res) => {
        try { return await action(req, res); }
        catch (error) {
            if (error.status) return res.status(error.status).json({ message: error.message });
            console.error("Customer Money registration payment failed:", error.code || error.name);
            return res.status(503).json({ message: "Registration payment is temporarily unavailable." });
        }
    };
}

router.use(authenticateCustomer, customerOnly);
router.use(async (req, res, next) => {
    if (!(await customerMoneyRegistrationEnabled(prisma))) {
        return res.status(404).json({ message: "Customer Money registration payment is available only in guarded synthetic development." });
    }
    next();
});
router.use(rateLimit({ limit: 12, windowMs: 60_000, key: (req) => req.user.id }));
router.use((_req, res, next) => { res.set("Cache-Control", "private, no-store"); next(); });

router.get("/", handle(async (req, res) => {
    return res.json({ payments: await registrationPaymentHistory(prisma, req.user.id) });
}));

router.get("/:paymentReference/acknowledgement", handle(async (req, res) => {
    const acknowledgement = await registrationPaymentAcknowledgement(prisma, req.user.id, req.params.paymentReference);
    const [payment] = await paymentSnapshots(prisma, req.user.id, { where: { paymentReference: req.params.paymentReference }, take: 1 });
    if (!payment) return res.status(404).json({ message: "Registration payment acknowledgement not found." });
    const registrationLifecycle = await registrationCompletionStatus(prisma, req.user.id, req.params.paymentReference);
    return res.json({ acknowledgement, currentPaymentStatus: deriveRegistrationPaymentStatus(payment), registrationLifecycle });
}));

router.get("/:paymentReference/acknowledgement/pdf", handle(async (req, res) => {
    const acknowledgement = await registrationPaymentAcknowledgement(prisma, req.user.id, req.params.paymentReference);
    if (acknowledgement.paymentStatus !== "RECORDED" || acknowledgement.jaytradeConfirmationStatus !== "PENDING" || acknowledgement.registrationConfirmed !== false) {
        return res.status(409).json({ message: "A pending payment acknowledgement is not available." });
    }
    const pdf = await generateRegistrationPaymentAcknowledgementPdf(acknowledgement);
    const safeReference = acknowledgement.paymentReference.replace(/[^A-Za-z0-9_-]/g, "_");
    res.set({
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${safeReference}-acknowledgement.pdf"`,
        "Cache-Control": "private, no-store, no-cache, must-revalidate",
        Pragma: "no-cache",
        Expires: "0",
        "X-Content-Type-Options": "nosniff",
    });
    return res.send(pdf);
}));

router.get("/:applicationId/quote", handle(async (req, res) => {
    const result = await registrationQuote(prisma, req.user.id, req.params.applicationId);
    return res.json(result);
}));

router.post("/:applicationId", handle(async (req, res) => {
    const result = await recordRegistrationPayment(prisma, req.user.id, req.params.applicationId, {
        confirmed: req.body?.confirmed,
        offerToken: req.body?.offerToken,
        idempotencyKey: req.get("Idempotency-Key"),
    });
    return res.status(result.replayed ? 200 : 201).json({
        payment: result.payment,
        remainingBalancePaise: result.balancePaise,
        replayed: result.replayed,
        paymentRecorded: true,
        confirmationStatus: "PENDING",
        registrationConfirmed: false,
    });
}));

module.exports = router;
