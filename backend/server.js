
const express = require("express");
const cors = require("cors");
require("dotenv").config();

const prisma = require("./src/config/prisma");
const { registrationDemoEnabled } = require("./src/registrationDemoIsolation");
const { customerMoneySummary, customerMoneyTransactions } = require("./src/customerMoney");
const { customerMoneyRegistrationEnabled, registrationPaymentHistory } = require("./src/customerMoneyRegistration");
const { enabled: finalServicePaymentEnabled } = require("./src/finalServicePayment");
const { unpaidPaymentStatus } = require("./src/registrationPaymentStatus");
const { enqueueDelivery, buildLeadPayload, startApplicationDelivery } = require("./src/applicationDelivery");
const { startRegistrationPaymentConfirmationWorker } = require("./src/registrationPaymentConfirmationWorker");
const { startRegistrationPaymentRecovery } = require("./src/registrationPaymentRecovery");
const { startFinalServicePaymentWorker } = require("./src/finalServicePaymentWorker");
const cookieParser = require("cookie-parser");
const authRoutes = require("./routes/auth");
const authenticateCustomer = authRoutes.authenticateCustomer;
const chatbotRoutes = require("./routes/chatbot");
const { requireAdminArea, canAdmin } = require("./src/adminAccess");
const { protectMutation } = require("./src/csrf");
const rateLimit = require("./src/rateLimit");
const { allowedOriginsFromEnvironment } = require("./src/httpSecurityConfig");
const { randomUUID } = require("node:crypto");
const {
    DocumentInputError, parseApplicationSubmission, validateDocuments,
    fingerprintSubmission, scanDocument,
} = require("./src/applicationDocuments");
const { getDocumentStorage } = require("./src/privateApplicationDocumentStorage");
const { validateRequestedLoanAmount, serializeApplication } = require("./src/requestedLoanAmount");
const { router: applicationDocumentsRouter, auditDocument } = require("./routes/applicationDocuments");
const { router: customerMoneyFundingRouter } = require("./routes/customerMoneyFunding");
const customerMoneyRegistrationRouter = require("./routes/customerMoneyRegistration");
const requireAdmin = requireAdminArea("applications");

const app = express();
startFinalServicePaymentWorker(prisma);
require("./src/syntheticFinalRefund").start(prisma);
// Express defaults to trusting no proxy headers. Enable only explicitly configured
// proxy addresses/CIDRs; never set this to `true` or a hop count without deployment review.
const trustedProxies = (process.env.TRUSTED_PROXY_CIDRS || "").split(",").map((value) => value.trim()).filter(Boolean);
app.set("trust proxy", trustedProxies);
const allowedOrigins = allowedOriginsFromEnvironment();

app.disable("x-powered-by");
app.use(cors({
    origin: [...allowedOrigins],
    credentials: true,

    allowedHeaders: [
        "Content-Type",
        "X-CSRF-Token",
        "Idempotency-Key",
        "X-Indipay-Admin",
        "X-API-Key",
        "X-Indipay-Documents-Key",
        "X-Indipay-Service-Document",
        "X-Document-Name",
        "X-Document-Version",
        "X-Indipay-Marketplace",
    ],

    methods: [
        "GET",
        "HEAD",
        "POST",
        "PUT",
        "PATCH",
        "DELETE",
        "OPTIONS",
    ],
}));

app.use("/api", (req, res, next) => {
    res.set("Cache-Control", "no-store");
    res.set("X-Content-Type-Options", "nosniff");
    const origin = req.get("Origin");
    if (!["GET", "HEAD", "OPTIONS"].includes(req.method) && origin && !allowedOrigins.has(origin.replace(/\/+$/, ""))) {
        return res.status(403).json({ success: false, message: "Request origin is not allowed." });
    }
    next();
});

app.use(cookieParser());
app.use("/api", (req, res, next) => protectMutation(req, res, next, allowedOrigins));
app.use("/api/admin-centre", express.json({ limit: "600kb" }), require("./routes/adminCentre"));
app.use("/api/marketplace/resale", require("./routes/resale"));
app.use("/api/marketplace", require("./routes/marketplace"));
app.use("/api/registration-demo", express.json({ limit: "1150kb" }), require("./routes/registrationDemo"));
app.use("/api/service-processing", require("./routes/serviceProcessing"));
app.use(express.json());
app.use("/api/auth", authRoutes);
app.use(applicationDocumentsRouter);
app.use(customerMoneyFundingRouter);
app.use("/api/customer-money/registration-payments", express.json({ limit: "12kb" }), customerMoneyRegistrationRouter);
app.use("/api/customer-money/final-service-payments", require("./routes/customerMoneyFinalServicePayment"));
app.get("/api/customer-money/transactions", authenticateCustomer, async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    const rawLimit = req.query.limit;
    const limit = rawLimit === undefined ? 50 : /^\d{1,3}$/.test(String(rawLimit)) ? Number(rawLimit) : NaN;
    const cursor = typeof req.query.cursor === "string" ? req.query.cursor : "";
    if (!Number.isInteger(limit) || limit < 1 || limit > 100 || cursor.length > 120) {
        return res.status(422).json({ success: false, message: "Use a transaction page size from 1 to 100 and a valid cursor." });
    }
    try {
        return res.json(await customerMoneyTransactions(prisma, req.user.id, { limit, cursor }));
    } catch (error) {
        if (error.status) return res.status(error.status).json({ success: false, message: error.message });
        console.error("Customer Money transaction history failed:", error.code || error.name);
        return res.status(503).json({ success: false, message: "Customer Money history is temporarily unavailable." });
    }
});

app.get("/api/customer-money", authenticateCustomer, async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    try {
        const userId = req.user.id;
        const [wallet, creditRequests] = await prisma.$transaction([
            prisma.marketplaceWallet.findUnique({ where: { userId }, select: {
                balancePaise: true, entries: { orderBy: [{ createdAt: "desc" }, { id: "desc" }],
                    select: { id: true, reference: true, amountPaise: true, createdAt: true } },
            } }),
            prisma.applicationDemoCredit.findMany({ where: { userId }, orderBy: { createdAt: "desc" },
                select: { id: true, purpose: true, amountPaise: true, status: true, remarks: true, createdAt: true } }),
        ], { isolationLevel: "RepeatableRead" });
        const registrationDemoAvailable = await registrationDemoEnabled(prisma);
        const registrationPaymentAvailable = await customerMoneyRegistrationEnabled(prisma);
        const entries = wallet?.entries ?? [];
        const customerMoney = await customerMoneySummary(prisma, userId);
        res.json({
            // Backward-compatible legacy marketplace fields. These are not eligible Customer Money.
            wallet: { balancePaise: wallet?.balancePaise ?? 0, entries },
            legacyMarketplaceWallet: { balancePaise: wallet?.balancePaise ?? 0, entries },
            creditRequests,
            customerMoney,
            registrationDemoAvailable,
            registrationPaymentAvailable,
            finalServicePaymentExerciseAvailable: await finalServicePaymentEnabled(prisma) });
    } catch (error) {
        console.error("Customer Money read failed:", error.code || error.name);
        res.status(503).json({ success: false, message: "Customer Money is temporarily unavailable. Please retry." });
    }
});
app.use("/api/chatbot", chatbotRoutes);

// Test route
app.get("/", (req, res) => {
    res.send("Indipay Backend is Running!");
});

// Database test
app.get("/api/db-test", async (req, res) => {
    try {
        await prisma.$queryRaw`SELECT 1`;

        res.json({
            success: true,
            message: "PostgreSQL connected successfully!",
        });
    } catch (error) {
        console.error("Database health check failed:", error.code || error.name);

        res.status(500).json({
            success: false,
            message: "Database connection failed",
        });
    }
});

// CREATE APPLICATION + FORWARD TO JAYTRADE. Multipart files are parsed only
// here, with a strict request bound; JSON clients remain supported.
app.post("/api/applications", authenticateCustomer,
    rateLimit({ limit: 10, windowMs: 15 * 60 * 1000, key: (req) => req.user.id }),
    async (req, res) => {
    let uploadedKeys = [];
    let applicationIdForAudit = null;
    let submittedFileCount = 0;
    try {
        const submission = await parseApplicationSubmission(req);
        submittedFileCount = submission.files.length;
        const uploadToken = req.get("Idempotency-Key") || submission.fields.submissionToken || randomUUID();
        if (typeof uploadToken !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(uploadToken)) {
            throw new DocumentInputError("Refresh the form and try submitting again.", 400);
        }
        const fields = {
            fullName: 100, mobile: 20, email: 150, service: 180, address: 500,
            district: 100, state: 100, pincode: 6, remarks: 2000,
        };
        const cleaned = {};
        for (const [name, maxLength] of Object.entries(fields)) {
            const value = submission.fields?.[name] ?? "";
            if (typeof value !== "string" || value.trim().length > maxLength || (name !== "remarks" && !value.trim())) {
                throw new DocumentInputError("Check the required application details and field lengths.", 400);
            }
            cleaned[name] = value.trim();
        }
        const {
            fullName,
            mobile,
            email,
            service,
            address,
            district,
            state,
            pincode,
            remarks,
        } = cleaned;

        const loanAmount = validateRequestedLoanAmount(
            service,
            submission.fields?.requestedLoanAmountRupees,
            submission.fields?.applicationFlowVersion,
        );
        if (loanAmount.error) throw new DocumentInputError(loanAmount.error, 400);
        const fingerprintFields = loanAmount.legacy
            ? cleaned
            : { ...cleaned, applicationFlowVersion: "requested-loan-v1", requestedLoanAmountRupees: loanAmount.canonicalRupees };

        const serviceOverride = await prisma.serviceOverride.findUnique({ where: { id: service.toLowerCase() } });
        if (serviceOverride?.available === false) {
            return res.status(409).json({ success: false, message: "This service is currently unavailable." });
        }

        if (
            !/^[0-9]{10}$/.test(mobile) ||
            !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
            !/^[0-9]{6}$/.test(pincode)
        ) {
            throw new DocumentInputError("Enter a valid mobile number, email, and PIN code.", 400);
        }

        const documents = validateDocuments(submission.files);
        const digest = fingerprintSubmission(fingerprintFields, documents, process.env.JWT_SECRET);
        const previous = await prisma.application.findUnique({
            where: { submissionToken: uploadToken },
            select: { applicationId: true, userId: true, submissionDigest: true, leadSyncStatus: true },
        });
        if (previous) {
            if (previous.userId !== req.user.id || previous.submissionDigest !== digest) {
                return res.status(409).json({ success: false, message: "This submission token was already used. Refresh the form before submitting changed details." });
            }
            return res.status(201).json({ success: true, duplicate: true,
                applicationId: previous.applicationId, syncStatus: previous.leadSyncStatus,
                message: "Your application was already received." });
        }

        const securityStatuses = [];
        for (const document of documents) {
            const status = await scanDocument(document.content);
            if (status === "INFECTED") throw new DocumentInputError("A selected document failed the security scan. Remove it and choose a clean file.");
            securityStatuses.push(status);
        }

        let syncStatus = "PENDING";
        let applicationId = null;
        const submittedAt = Date.now();
        const storage = getDocumentStorage();
        const keys = documents.map(() => randomUUID());
        try {
            for (let index = 0; index < documents.length; index++) {
                await storage.put(keys[index], documents[index].content);
                uploadedKeys.push(keys[index]);
            }

            for (let attempt = 0; attempt < 5; attempt++) {
                applicationId = `IND-${submittedAt + attempt}`;
                applicationIdForAudit = applicationId;
                try {
                    const applicationData = {
                        ...cleaned, applicationId, userId: req.user.id, remarks: remarks || null,
                        requestedLoanAmountPaise: loanAmount.paise,
                        submissionToken: uploadToken, submissionDigest: digest,
                    };
                    await prisma.$transaction(async (tx) => {
                        await tx.application.create({ data: applicationData });
                        for (let index = 0; index < documents.length; index++) {
                            const document = documents[index];
                            await tx.applicationDocument.create({ data: {
                                applicationId, storageKey: keys[index], originalFilename: document.originalFilename,
                                verifiedMimeType: document.verifiedMimeType, fileSize: BigInt(document.fileSize),
                                securityStatus: securityStatuses[index],
                            } });
                        }
                        await tx.applicationDocumentAudit.create({ data: {
                            applicationId, actorUserId: req.user.id, actorType: "customer",
                            action: documents.length ? "upload_success" : "submission_success",
                        } });
                        if (process.env.INDIPAY_DURABLE_DELIVERY === "1") await enqueueDelivery(tx, applicationId);
                    });
                    uploadedKeys = [];
                    break;
                } catch (error) {
                    if (error.code === "P2002") {
                        const duplicate = await prisma.application.findUnique({
                            where: { submissionToken: uploadToken },
                            select: { applicationId: true, userId: true, submissionDigest: true, leadSyncStatus: true },
                        });
                        if (duplicate) {
                            if (duplicate.userId !== req.user.id || duplicate.submissionDigest !== digest) {
                                await Promise.allSettled(uploadedKeys.map((key) => storage.remove(key)));
                                uploadedKeys = [];
                                return res.status(409).json({ success: false, message: "This submission token was already used with different details." });
                            }
                            await Promise.allSettled(uploadedKeys.map((key) => storage.remove(key)));
                            uploadedKeys = [];
                            return res.status(201).json({ success: true, duplicate: true,
                                applicationId: duplicate.applicationId, syncStatus: duplicate.leadSyncStatus,
                                message: "Your application was already received." });
                        }
                        if (attempt < 4) continue;
                    }
                    throw error;
                }
            }
        } catch (error) {
            await Promise.allSettled(uploadedKeys.map((key) => storage.remove(key)));
            uploadedKeys = [];
            throw error;
        }

        if (!applicationId) throw new Error("Application ID allocation failed.");

        if (process.env.INDIPAY_DURABLE_DELIVERY === "1") {
            return res.status(201).json({ success: true, applicationId, syncStatus,
                message: "Application saved and queued for Jaytrade." });
        }

        // Compatibility for environments that have not applied the delivery migration.
        try {
            const response = await fetch(
                process.env.JAYTRADE_LEADS_API_URL,
                {
                    method: "POST",
                    redirect: "error",
                    signal: AbortSignal.timeout(10000),
                    headers: {
                        "Content-Type": "application/json",
                        "X-API-Key": process.env.INDIPAY_API_KEY,
                    },
                    body: JSON.stringify(buildLeadPayload({
                        applicationId,
                        ...cleaned,
                        requestedLoanAmountPaise: loanAmount.paise,
                    })),
                }
            );

            const result = await response.json();

            if (!response.ok || !result.success) {
                throw new Error(
                    result.message ||
                    result.error ||
                    "JAYTRADE could not receive the application."
                );
            }

            // 3. Record successful transfer
            await prisma.application.update({
                where: { applicationId },
                data: {
                    leadId: result.lead_id
                        ? String(result.lead_id)
                        : null,
                    leadSyncStatus: "SYNCED",
                },
            });
            syncStatus = "SYNCED";

        } catch (syncError) {
            // Keep the application even if JAYTRADE is unavailable
            console.error("JAYTRADE sync failed:", syncError.code || syncError.name);
        }

        return res.status(201).json({
            success: true,
            message: "Application submitted successfully!",
            applicationId,
            syncStatus,
        });

    } catch (error) {
        await auditDocument({ applicationId: applicationIdForAudit,
            actorUserId: req.user?.id || null, actorType: "customer",
            action: submittedFileCount ? "upload_failed" : "submission_failed" });
        if (error instanceof DocumentInputError) {
            return res.status(error.status).json({ success: false, message: error.message });
        }
        console.error("Application submission failed:", error.code || error.name);

        return res.status(500).json({
            success: false,
            message: "Could not save your application.",
        });
    }
});


// GET APPLICATION STATUS FROM JAYTRADE
app.get(
    "/api/applications/:applicationId/jaytrade-status",
    authenticateCustomer,
    async (req, res) => {
    try {
        const { applicationId } = req.params;

        // 1. Find the application in Indipay database
        const application = await prisma.application.findUnique({
            where: { applicationId },
        });

        if (!application) {
            return res.status(404).json({
                success: false,
                message: "Application not found.",
            });
        }
        // Make sure this application belongs to the logged-in customer
if (application.userId !== req.user.id && !canAdmin(req.user, "applications")) {
    return res.status(403).json({
        success: false,
        message: "You are not authorized to view this application.",
    });
}
        const allowPaymentStatus = application.userId === req.user.id && ["CUSTOMER", "SELLER"].includes(req.user.role)
            && await customerMoneyRegistrationEnabled(prisma);
        const [registrationPayment] = allowPaymentStatus
            ? await registrationPaymentHistory(prisma, req.user.id, [applicationId]) : [];
        res.set("Cache-Control", "private, no-store");

        // 2. Check whether the application was synced to Jaytrade
        if (application.leadSyncStatus !== "SYNCED") {
            return res.json({
                success: true,
                synced: false,
                message: "Your application has not yet been transferred to Jaytrade.",
            });
        }

        // 3. Request the latest status from Jaytrade
        const jaytradeUrl =
            `${process.env.JAYTRADE_STATUS_API_URL}/${encodeURIComponent(applicationId)}/status`;

        const response = await fetch(jaytradeUrl, {
            method: "GET",
            redirect: "error",
            signal: AbortSignal.timeout(10000),
            headers: {
                "X-API-Key": process.env.INDIPAY_API_KEY,
            },
        });

        if (response.status === 404) return res.status(404).json({ success: false, message: "The linked Jaytrade enquiry is missing." });
        if (!response.ok) throw new Error("Jaytrade status unavailable");
        const result = await response.json();
        if (!result.success) throw new Error("Jaytrade status unavailable");
        if (result.application_id !== applicationId || (application.leadId && result.lead_id && application.leadId !== String(result.lead_id))) {
            return res.status(409).json({ success: false, message: "The application link needs reconciliation." });
        }

        // 4. Return application and employee details
        const registration = result.registration;
        return res.json({
            success: true,
            synced: true,
            applicationId,
            ...(allowPaymentStatus ? { currentPaymentStatus: registrationPayment?.currentPaymentStatus ??
                unpaidPaymentStatus(applicationId) } : {}),
            jaytrade: {
                status: result.status,
                customer_status: result.customer_status,
                department: result.department,
                assigned_employee: result.assigned_employee ? {
                    name: result.assigned_employee.name,
                    phone: result.assigned_employee.business_phone ?? null,
                    designation: result.assigned_employee.designation,
                    department: result.assigned_employee.department,
                } : null,
                registration: registration ? {
                    stage: registration.stage,
                    eligible: registration.eligible,
                    amount_paise: registration.amount_paise,
                    service: registration.service,
                    department: registration.department,
                    staff: registration.staff,
                    paid: registration.paid,
                    payment_reference: registration.payment_reference,
                    registered_at: registration.registered_at,
                    demo: registration.demo === true && await registrationDemoEnabled(prisma),
                    customer_money_payment_available: registration.demo === true && await customerMoneyRegistrationEnabled(prisma),
                } : null,
            },
        });

    } catch (error) {
        console.error("Jaytrade status lookup failed:", error.code || error.name);

        return res.status(502).json({
            success: false,
            message: "Could not retrieve the latest application status.",
        });
    }
});

// GET LOGGED-IN CUSTOMER'S APPLICATIONS
app.get("/api/my-applications", authenticateCustomer, async (req, res) => {
    try {
        const applications = await prisma.application.findMany({
            where: {
                userId: req.user.id,
            },
            orderBy: {
                submittedAt: "desc",
            },
        });

        const paymentStatusAvailable = ["CUSTOMER", "SELLER"].includes(req.user.role) && await customerMoneyRegistrationEnabled(prisma);
        const registrationPayments = paymentStatusAvailable
            ? await registrationPaymentHistory(prisma, req.user.id, applications.map(({ applicationId }) => applicationId)) : [];
        res.set("Cache-Control", "private, no-store");
        return res.json({
            success: true,
            applications: applications.map(serializeApplication),
            registrationPayments,
            paymentStatusAvailable,
        });

    } catch (error) {
        console.error("Could not retrieve customer applications:", error.code || error.name);

        return res.status(500).json({
            success: false,
            message: "Could not retrieve your applications.",
        });
    }
});

// GET ALL APPLICATIONS
app.get("/api/applications", authenticateCustomer, requireAdmin, async (req, res) => {
    try {
        const applications = await prisma.application.findMany({
            orderBy: {
                submittedAt: "desc",
            },
        });

        return res.json({
            success: true,
            applications: applications.map(serializeApplication),
        });

    } catch (error) {
        console.error("Could not retrieve applications:", error.code || error.name);

        return res.status(500).json({
            success: false,
            message: "Could not retrieve applications.",
        });
    }
});

// UPDATE APPLICATION STATUS
app.patch("/api/applications/:applicationId/status", authenticateCustomer, requireAdmin, (_req, res) => {
    res.status(409).json({ message: "Jaytrade manages application stages." });
});

const PORT = process.env.PORT || 5000;

app.use("/api", (req, res) => {
    res.status(404).json({ success: false, message: "API endpoint not found." });
});

app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error.type === "entity.parse.failed") {
        return res.status(400).json({ success: false, message: "Invalid JSON request." });
    }
    if (error.type === "entity.too.large") {
        return res.status(413).json({ success: false, message: "Request is too large." });
    }
    console.error("Unhandled API error:", error.code || error.name);
    res.status(500).json({ success: false, message: "Something went wrong." });
});

if (require.main === module) {
    (async () => {
        await startRegistrationPaymentRecovery(prisma);
        if (process.env.INDIPAY_REGISTRATION_CONFIRMATION_WORKER_ENABLED === "1" || process.env.MANUAL_FINANCIAL_TEST_MODE === "1") {
            await startRegistrationPaymentConfirmationWorker(prisma);
        }
        if (process.env.INDIPAY_DURABLE_DELIVERY === "1") {
            startApplicationDelivery(prisma, process.env.JAYTRADE_LEADS_API_URL, process.env.INDIPAY_API_KEY);
        }
        app.listen(PORT, () => {
            console.log(`Indipay backend running on port ${PORT}`);
        });
    })().catch(async (error) => {
        console.error("Indipay startup refused by a fail-closed worker or service configuration:", error.code || error.name);
        await prisma.$disconnect().catch(() => {});
        process.exitCode = 1;
    });
}

module.exports = app;
