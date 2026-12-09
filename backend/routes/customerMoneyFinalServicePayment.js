"use strict";

const express = require("express");
const prisma = require("../src/config/prisma");
const { authenticateCustomer } = require("./auth");
const rateLimit = require("../src/rateLimit");
const { enabled, requestAuthorization, pay, acknowledgement, paymentForBill } = require("../src/finalServicePayment");
const { ownerStatus } = require("../src/syntheticFinalRefund");

const router = express.Router();
const paymentReference = /^CMFIN-[A-Za-z0-9-]{20,74}$/;
const applicationReference = /^[A-Za-z0-9_-]{1,100}$/;

function handle(action) {
    return async (req, res) => {
        res.set("Cache-Control", "private, no-store");
        try {
            if (!await enabled(prisma)) return res.sendStatus(404);
            return await action(req, res);
        } catch (error) {
            if (error.status) return res.status(error.status).json({ message: error.message });
            console.error("Synthetic final service payment failed:", error.code || error.name);
            return res.status(503).json({ message: "Synthetic payment exercise is temporarily unavailable." });
        }
    };
}

router.use(authenticateCustomer);
router.use((req, res, next) => {
    if (!req.user || !["CUSTOMER", "SELLER"].includes(req.user.role)) return res.sendStatus(403);
    next();
});
router.use(rateLimit({ limit: 30, windowMs: 60_000, key: (req) => req.user.id }));

router.post("/:applicationId/:registrationPaymentReference/authorization", express.json({ limit: "4kb" }), handle(async (req, res) => {
    const { applicationId, registrationPaymentReference } = req.params;
    if (!applicationReference.test(applicationId) || !/^CMREG-[A-Za-z0-9-]{20,74}$/.test(registrationPaymentReference)) return res.sendStatus(404);
    const result = await requestAuthorization({ db: prisma, userId: req.user.id, applicationId,
        registrationPaymentReference, bill: req.body?.bill });
    return res.json(result);
}));

router.post("/:applicationId/:registrationPaymentReference", express.json({ limit: "8kb" }), handle(async (req, res) => {
    const { applicationId, registrationPaymentReference } = req.params;
    if (!applicationReference.test(applicationId) || !/^CMREG-[A-Za-z0-9-]{20,74}$/.test(registrationPaymentReference)) return res.sendStatus(404);
    const result = await pay({ db: prisma, userId: req.user.id, applicationId, registrationPaymentReference,
        quote: req.body?.quote, idempotencyKey: req.get("Idempotency-Key"), confirmed: req.body?.confirmed });
    return res.status(result.replayed ? 200 : 201).json({ payment: {
        paymentReference: result.payment.paymentReference,
        applicationReference: result.payment.applicationId,
        billId: result.payment.billId,
        billVersion: result.payment.billVersion,
        amountPaise: Number(result.payment.amountPaise),
        currency: result.payment.currency,
        paymentTimestamp: result.payment.createdAt,
        status: "RECORDED",
        confirmationStatus: "PENDING",
        environment: "SYNTHETIC_TEST",
        commercialPayment: false,
    }, replayed: result.replayed });
}));

router.get("/acknowledgements/:paymentReference", handle(async (req, res) => {
    if (!paymentReference.test(req.params.paymentReference)) return res.sendStatus(404);
    return res.json(await acknowledgement(prisma, req.user.id, req.params.paymentReference));
}));

router.get("/refunds/:paymentReference", handle(async (req, res) =>
    res.json(await ownerStatus(prisma, req.user.id, req.params.paymentReference))));

router.get("/:applicationId/:registrationPaymentReference/status/:billId/:billVersion", handle(async (req, res) => {
    const { applicationId, registrationPaymentReference, billId, billVersion: rawVersion } = req.params;
    const version = /^[1-9][0-9]{0,5}$/.test(rawVersion) ? Number(rawVersion) : NaN;
    if (!applicationReference.test(applicationId) || !/^CMREG-[A-Za-z0-9-]{20,74}$/.test(registrationPaymentReference) ||
        !Number.isSafeInteger(version)) return res.sendStatus(404);
    const result = await paymentForBill(prisma, req.user.id, applicationId, billId, version);
    return res.json({ payment: result });
}));

module.exports = router;
