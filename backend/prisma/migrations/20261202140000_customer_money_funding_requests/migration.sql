CREATE TYPE "CustomerMoneyFundingRequestStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');
CREATE TYPE "CustomerMoneyFundingNotificationEvent" AS ENUM ('SUBMITTED', 'APPROVED', 'REJECTED');
CREATE TYPE "CustomerMoneyFundingAuditAction" AS ENUM ('REQUEST_SUBMITTED', 'REQUEST_VIEWED', 'PROOF_ACCESSED', 'REQUEST_APPROVED', 'REQUEST_REJECTED');
CREATE TYPE "CustomerMoneyVerificationSource" AS ENUM ('SYNTHETIC_SETTLEMENT_RECORD');

CREATE TABLE "CustomerMoneyMockVerificationRecord" (
    "id" TEXT NOT NULL,
    "paymentSourceScope" VARCHAR(120) NOT NULL,
    "externalReference" VARCHAR(120) NOT NULL,
    "amountPaise" BIGINT NOT NULL,
    "source" "CustomerMoneyVerificationSource" NOT NULL,
    "evidenceDigest" CHAR(64) NOT NULL,
    "recordedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CustomerMoneyMockVerificationRecord_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "CustomerMoneyMockVerificationRecord_amount_range" CHECK ("amountPaise" > 0 AND "amountPaise" <= 9007199254740991),
    CONSTRAINT "CMMockVerification_scope_external_ref_key" UNIQUE ("paymentSourceScope", "externalReference")
);

CREATE TABLE "CustomerMoneyFundingRequest" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "requestedAmountPaise" BIGINT NOT NULL,
    "paymentMethod" VARCHAR(40) NOT NULL,
    "customerTransactionReference" VARCHAR(80) NOT NULL,
    "paymentInstructionId" VARCHAR(120) NOT NULL,
    "paymentInstructionVersion" VARCHAR(80) NOT NULL,
    "paymentSourceScope" VARCHAR(120) NOT NULL,
    "idempotencyKey" VARCHAR(120) NOT NULL,
    "submissionDigest" CHAR(64) NOT NULL,
    "status" "CustomerMoneyFundingRequestStatus" NOT NULL DEFAULT 'PENDING',
    "submittedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reviewedAt" TIMESTAMPTZ(6),
    "reviewedById" TEXT,
    "verifiedExternalReference" VARCHAR(120),
    "verifiedAmountPaise" BIGINT,
    "verificationSource" "CustomerMoneyVerificationSource",
    "verificationRecordId" TEXT,
    "rejectionReason" VARCHAR(1000),
    "reviewRemarks" VARCHAR(1000),
    "ledgerEntryId" TEXT,
    CONSTRAINT "CustomerMoneyFundingRequest_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "CustomerMoneyFundingRequest_amount_range" CHECK ("requestedAmountPaise" >= 100 AND "requestedAmountPaise" <= 10000000),
    CONSTRAINT "CustomerMoneyFundingRequest_reference_nonempty" CHECK (length(btrim("customerTransactionReference")) >= 8),
    CONSTRAINT "CustomerMoneyFundingRequest_instruction_nonempty" CHECK (
        length(btrim("paymentMethod")) > 0 AND length(btrim("paymentInstructionId")) > 0 AND
        length(btrim("paymentInstructionVersion")) > 0 AND length(btrim("paymentSourceScope")) > 0 AND
        length(btrim("idempotencyKey")) > 0
    ),
    CONSTRAINT "CustomerMoneyFundingRequest_status_fields_check" CHECK (
        ("status" = 'PENDING' AND "reviewedAt" IS NULL AND "reviewedById" IS NULL AND
         "verifiedExternalReference" IS NULL AND "verifiedAmountPaise" IS NULL AND
         "verificationSource" IS NULL AND "verificationRecordId" IS NULL AND
         "rejectionReason" IS NULL AND "ledgerEntryId" IS NULL)
        OR
        ("status" = 'APPROVED' AND "reviewedAt" IS NOT NULL AND "reviewedById" IS NOT NULL AND
         length(btrim("verifiedExternalReference")) >= 8 AND "verifiedAmountPaise" = "requestedAmountPaise" AND
         "verificationSource" IS NOT NULL AND "verificationRecordId" IS NOT NULL AND
         "rejectionReason" IS NULL AND "ledgerEntryId" IS NOT NULL)
        OR
        ("status" = 'REJECTED' AND "reviewedAt" IS NOT NULL AND "reviewedById" IS NOT NULL AND
         length(btrim("rejectionReason")) >= 3 AND "verifiedExternalReference" IS NULL AND
         "verifiedAmountPaise" IS NULL AND "verificationSource" IS NULL AND
         "verificationRecordId" IS NULL AND "ledgerEntryId" IS NULL)
    ),
    CONSTRAINT "CustomerMoneyFundingRequest_userId_fkey" FOREIGN KEY ("userId")
        REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
    CONSTRAINT "CustomerMoneyFundingRequest_reviewedById_fkey" FOREIGN KEY ("reviewedById")
        REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
    CONSTRAINT "CustomerMoneyFundingRequest_verificationRecordId_fkey" FOREIGN KEY ("verificationRecordId")
        REFERENCES "CustomerMoneyMockVerificationRecord"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
    CONSTRAINT "CustomerMoneyFundingRequest_ledgerEntryId_fkey" FOREIGN KEY ("ledgerEntryId")
        REFERENCES "CustomerMoneyLedgerEntry"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
    CONSTRAINT "CMFundingRequest_user_idempotency_key" UNIQUE ("userId", "idempotencyKey"),
    CONSTRAINT "CMFundingRequest_scope_customer_ref_key" UNIQUE ("paymentSourceScope", "customerTransactionReference"),
    CONSTRAINT "CMFundingRequest_scope_verified_ref_key" UNIQUE ("paymentSourceScope", "verifiedExternalReference"),
    CONSTRAINT "CustomerMoneyFundingRequest_verificationRecordId_key" UNIQUE ("verificationRecordId"),
    CONSTRAINT "CustomerMoneyFundingRequest_ledgerEntryId_key" UNIQUE ("ledgerEntryId")
);

CREATE TABLE "CustomerMoneyFundingProof" (
    "id" UUID NOT NULL,
    "requestId" TEXT NOT NULL,
    "storageKey" VARCHAR(36) NOT NULL,
    "originalFilename" VARCHAR(255) NOT NULL,
    "verifiedMimeType" VARCHAR(100) NOT NULL,
    "fileSize" BIGINT NOT NULL,
    "sha256" CHAR(64) NOT NULL,
    "securityStatus" VARCHAR(24) NOT NULL DEFAULT 'QUARANTINED',
    "uploadedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CustomerMoneyFundingProof_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "CustomerMoneyFundingProof_fileSize_range" CHECK ("fileSize" > 0 AND "fileSize" <= 10485760),
    CONSTRAINT "CustomerMoneyFundingProof_securityStatus_check" CHECK ("securityStatus" IN ('CLEAN', 'QUARANTINED', 'INFECTED')),
    CONSTRAINT "CustomerMoneyFundingProof_requestId_fkey" FOREIGN KEY ("requestId")
        REFERENCES "CustomerMoneyFundingRequest"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
    CONSTRAINT "CustomerMoneyFundingProof_requestId_key" UNIQUE ("requestId"),
    CONSTRAINT "CustomerMoneyFundingProof_storageKey_key" UNIQUE ("storageKey")
);

CREATE TABLE "CustomerMoneyFundingAudit" (
    "id" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "actorUserId" TEXT,
    "actorType" VARCHAR(24) NOT NULL,
    "action" "CustomerMoneyFundingAuditAction" NOT NULL,
    "details" JSONB,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CustomerMoneyFundingAudit_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "CustomerMoneyFundingAudit_requestId_fkey" FOREIGN KEY ("requestId")
        REFERENCES "CustomerMoneyFundingRequest"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
    CONSTRAINT "CustomerMoneyFundingAudit_actorType_check" CHECK ("actorType" IN ('customer', 'finance', 'system'))
);

CREATE TABLE "CustomerMoneyFundingNotification" (
    "id" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "event" "CustomerMoneyFundingNotificationEvent" NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "readAt" TIMESTAMPTZ(6),
    CONSTRAINT "CustomerMoneyFundingNotification_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "CustomerMoneyFundingNotification_requestId_fkey" FOREIGN KEY ("requestId")
        REFERENCES "CustomerMoneyFundingRequest"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
    CONSTRAINT "CustomerMoneyFundingNotification_userId_fkey" FOREIGN KEY ("userId")
        REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
    CONSTRAINT "CMFundingNotification_request_event_key" UNIQUE ("requestId", "event")
);

CREATE INDEX "CMFundingRequest_status_submitted_idx" ON "CustomerMoneyFundingRequest"("status", "submittedAt", "id");
CREATE INDEX "CMFundingRequest_user_submitted_idx" ON "CustomerMoneyFundingRequest"("userId", "submittedAt", "id");
CREATE INDEX "CMFundingAudit_request_created_idx" ON "CustomerMoneyFundingAudit"("requestId", "createdAt", "id");
CREATE INDEX "CMFundingAudit_actor_created_idx" ON "CustomerMoneyFundingAudit"("actorUserId", "createdAt");
CREATE INDEX "CMFundingNotification_user_created_idx" ON "CustomerMoneyFundingNotification"("userId", "createdAt", "id");

CREATE FUNCTION prevent_customer_money_ledger_mutation() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    test_cleanup_allowed BOOLEAN := FALSE;
    test_token TEXT;
BEGIN
    IF TG_OP = 'DELETE' AND current_database() = 'indipay_registration_phase2' AND
       current_user = 'indipay_phase2_app' AND to_regclass('indipay_demo_guard.isolation') IS NOT NULL THEN
        test_token := current_setting('indipay.test_fixture_cleanup_token', true);
        IF test_token IS NOT NULL AND length(test_token) = 64 THEN
            EXECUTE 'SELECT EXISTS (SELECT 1 FROM indipay_demo_guard.isolation
                       WHERE purpose = $1 AND token = $2 AND database_name = current_database() AND login_role = session_user)'
                INTO test_cleanup_allowed USING 'indipay-registration', test_token;
        END IF;
        IF test_cleanup_allowed AND EXISTS (
            SELECT 1 FROM "User" u WHERE u.id = OLD."userId" AND
                (u.email LIKE 'p9b-%@example.invalid' OR u.email LIKE 'p9cd-%@example.invalid' OR u.email LIKE 'auth-%@example.invalid')
        ) THEN
            RETURN OLD;
        END IF;
    END IF;
    RAISE EXCEPTION 'Customer Money ledger entries are immutable; post a compensating entry instead.' USING ERRCODE = '55000';
END;
$$;

CREATE TRIGGER "CustomerMoneyLedgerEntry_immutable_rows"
    BEFORE UPDATE OR DELETE ON "CustomerMoneyLedgerEntry"
    FOR EACH ROW EXECUTE FUNCTION prevent_customer_money_ledger_mutation();
CREATE TRIGGER "CustomerMoneyLedgerEntry_immutable_truncate"
    BEFORE TRUNCATE ON "CustomerMoneyLedgerEntry"
    FOR EACH STATEMENT EXECUTE FUNCTION prevent_customer_money_ledger_mutation();

REVOKE ALL ON FUNCTION prevent_customer_money_ledger_mutation() FROM PUBLIC;

CREATE FUNCTION enforce_customer_money_funding_lifecycle() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF OLD."status" <> 'PENDING' THEN
        RAISE EXCEPTION 'Decided Customer Money funding requests are immutable.' USING ERRCODE = '55000';
    END IF;
    IF NEW."userId" <> OLD."userId" OR NEW."requestedAmountPaise" <> OLD."requestedAmountPaise" OR
       NEW."paymentMethod" <> OLD."paymentMethod" OR NEW."customerTransactionReference" <> OLD."customerTransactionReference" OR
       NEW."paymentInstructionId" <> OLD."paymentInstructionId" OR NEW."paymentInstructionVersion" <> OLD."paymentInstructionVersion" OR
       NEW."paymentSourceScope" <> OLD."paymentSourceScope" OR NEW."idempotencyKey" <> OLD."idempotencyKey" OR
       NEW."submissionDigest" <> OLD."submissionDigest" OR NEW."submittedAt" <> OLD."submittedAt" THEN
        RAISE EXCEPTION 'Submitted funding request evidence is immutable.' USING ERRCODE = '55000';
    END IF;
    IF NEW."status" = 'APPROVED' THEN
        IF NEW."reviewedAt" IS NULL OR NEW."reviewedById" IS NULL OR
           NEW."verifiedExternalReference" IS NULL OR NEW."verifiedAmountPaise" <> OLD."requestedAmountPaise" OR
           NEW."verificationSource" <> 'SYNTHETIC_SETTLEMENT_RECORD' OR NEW."verificationRecordId" IS NULL OR
           NEW."ledgerEntryId" IS NULL OR NEW."rejectionReason" IS NOT NULL OR
           NOT EXISTS (
               SELECT 1 FROM "CustomerMoneyLedgerEntry" l
                WHERE l."id" = NEW."ledgerEntryId" AND l."userId" = OLD."userId"
                  AND l."type" = 'VERIFIED_CREDIT' AND l."direction" = 'CREDIT'
                  AND l."fundingClassification" = 'VERIFIED_CUSTOMER_FUNDS'
                  AND l."amountPaise" = OLD."requestedAmountPaise"
                  AND l."sourceOperation" = 'customer_money_funding' AND l."sourceRecordId" = OLD."id"
                  AND l."actorUserId" = NEW."reviewedById"
           ) OR NOT EXISTS (
               SELECT 1 FROM "CustomerMoneyMockVerificationRecord" v
                WHERE v."id" = NEW."verificationRecordId" AND v."paymentSourceScope" = OLD."paymentSourceScope"
                  AND v."externalReference" = NEW."verifiedExternalReference"
                  AND v."amountPaise" = OLD."requestedAmountPaise" AND v."source" = 'SYNTHETIC_SETTLEMENT_RECORD'
           ) THEN
            RAISE EXCEPTION 'Approval requires exact synthetic verification and a matching Customer Money ledger credit.' USING ERRCODE = '23514';
        END IF;
    ELSIF NEW."status" = 'REJECTED' THEN
        IF NEW."reviewedAt" IS NULL OR NEW."reviewedById" IS NULL OR length(btrim(NEW."rejectionReason")) < 3 OR
           NEW."verifiedExternalReference" IS NOT NULL OR NEW."verifiedAmountPaise" IS NOT NULL OR
           NEW."verificationSource" IS NOT NULL OR NEW."verificationRecordId" IS NOT NULL OR NEW."ledgerEntryId" IS NOT NULL THEN
            RAISE EXCEPTION 'Rejection requires a reason and cannot create a Customer Money credit.' USING ERRCODE = '23514';
        END IF;
    ELSE
        RAISE EXCEPTION 'Funding requests may only transition from pending to a terminal review status.' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "CustomerMoneyFundingRequest_lifecycle"
    BEFORE UPDATE ON "CustomerMoneyFundingRequest"
    FOR EACH ROW EXECUTE FUNCTION enforce_customer_money_funding_lifecycle();
REVOKE ALL ON FUNCTION enforce_customer_money_funding_lifecycle() FROM PUBLIC;

CREATE FUNCTION customer_money_fixture_cleanup_allowed(target_user_id TEXT) RETURNS BOOLEAN
LANGUAGE plpgsql
AS $$
DECLARE
    fixture_email TEXT;
    supplied_token TEXT;
    guard_allowed BOOLEAN := FALSE;
BEGIN
    IF current_database() <> 'indipay_registration_phase2' OR current_user <> 'indipay_phase2_app' OR
       to_regclass('indipay_demo_guard.isolation') IS NULL THEN
        RETURN FALSE;
    END IF;
    supplied_token := current_setting('indipay.test_fixture_cleanup_token', true);
    IF supplied_token IS NULL OR length(supplied_token) <> 64 THEN RETURN FALSE; END IF;
    EXECUTE 'SELECT EXISTS (SELECT 1 FROM indipay_demo_guard.isolation
              WHERE purpose = $1 AND token = $2 AND database_name = current_database() AND login_role = session_user)'
       INTO STRICT guard_allowed USING 'indipay-registration', supplied_token;
    IF NOT guard_allowed THEN RETURN FALSE; END IF;
    IF target_user_id = 'synthetic-fixture-only' THEN RETURN TRUE; END IF;
    SELECT email INTO fixture_email FROM "User" WHERE id = target_user_id;
    RETURN fixture_email LIKE 'p9cd-%@example.invalid';
END;
$$;

CREATE FUNCTION protect_customer_money_funding_records() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    target_user_id TEXT;
BEGIN
    IF TG_OP = 'UPDATE' THEN
        RAISE EXCEPTION 'Customer Money funding evidence and audit history are immutable.' USING ERRCODE = '55000';
    END IF;
    IF TG_OP <> 'DELETE' THEN
        RAISE EXCEPTION 'Customer Money funding evidence and audit history cannot be truncated.' USING ERRCODE = '55000';
    END IF;
    IF TG_TABLE_NAME = 'CustomerMoneyFundingRequest' THEN
        target_user_id := OLD."userId";
    ELSIF TG_TABLE_NAME = 'CustomerMoneyFundingNotification' THEN
        target_user_id := OLD."userId";
    ELSIF TG_TABLE_NAME IN ('CustomerMoneyFundingProof', 'CustomerMoneyFundingAudit') THEN
        SELECT "userId" INTO target_user_id FROM "CustomerMoneyFundingRequest" WHERE id = OLD."requestId";
    ELSIF TG_TABLE_NAME = 'CustomerMoneyMockVerificationRecord' THEN
        IF OLD."paymentSourceScope" NOT LIKE 'synthetic-phase9cd-%' OR
           current_database() <> 'indipay_registration_phase2' OR current_user <> 'indipay_phase2_app' THEN
            RAISE EXCEPTION 'Customer Money verification evidence is immutable.' USING ERRCODE = '55000';
        END IF;
        target_user_id := 'synthetic-fixture-only';
    END IF;
    IF customer_money_fixture_cleanup_allowed(target_user_id) THEN RETURN OLD; END IF;
    RAISE EXCEPTION 'Customer Money funding evidence and audit history are immutable.' USING ERRCODE = '55000';
END;
$$;

CREATE FUNCTION protect_customer_money_funding_notifications() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF TG_OP = 'UPDATE' AND NEW.id = OLD.id AND NEW."requestId" = OLD."requestId" AND
       NEW."userId" = OLD."userId" AND NEW.event = OLD.event AND NEW."createdAt" = OLD."createdAt" THEN
        RETURN NEW;
    END IF;
    IF TG_OP = 'DELETE' AND customer_money_fixture_cleanup_allowed(OLD."userId") THEN RETURN OLD; END IF;
    RAISE EXCEPTION 'Customer Money notification events cannot be changed or removed.' USING ERRCODE = '55000';
END;
$$;

CREATE TRIGGER "CustomerMoneyFundingRequest_immutable_delete"
    BEFORE DELETE ON "CustomerMoneyFundingRequest"
    FOR EACH ROW EXECUTE FUNCTION protect_customer_money_funding_records();
CREATE TRIGGER "CustomerMoneyFundingRequest_immutable_truncate"
    BEFORE TRUNCATE ON "CustomerMoneyFundingRequest"
    FOR EACH STATEMENT EXECUTE FUNCTION protect_customer_money_funding_records();
CREATE TRIGGER "CustomerMoneyFundingProof_immutable"
    BEFORE UPDATE OR DELETE ON "CustomerMoneyFundingProof"
    FOR EACH ROW EXECUTE FUNCTION protect_customer_money_funding_records();
CREATE TRIGGER "CustomerMoneyFundingProof_immutable_truncate"
    BEFORE TRUNCATE ON "CustomerMoneyFundingProof"
    FOR EACH STATEMENT EXECUTE FUNCTION protect_customer_money_funding_records();
CREATE TRIGGER "CustomerMoneyMockVerificationRecord_immutable"
    BEFORE UPDATE OR DELETE ON "CustomerMoneyMockVerificationRecord"
    FOR EACH ROW EXECUTE FUNCTION protect_customer_money_funding_records();
CREATE TRIGGER "CustomerMoneyMockVerificationRecord_immutable_truncate"
    BEFORE TRUNCATE ON "CustomerMoneyMockVerificationRecord"
    FOR EACH STATEMENT EXECUTE FUNCTION protect_customer_money_funding_records();
CREATE TRIGGER "CustomerMoneyFundingAudit_immutable"
    BEFORE UPDATE OR DELETE ON "CustomerMoneyFundingAudit"
    FOR EACH ROW EXECUTE FUNCTION protect_customer_money_funding_records();
CREATE TRIGGER "CustomerMoneyFundingAudit_immutable_truncate"
    BEFORE TRUNCATE ON "CustomerMoneyFundingAudit"
    FOR EACH STATEMENT EXECUTE FUNCTION protect_customer_money_funding_records();
CREATE TRIGGER "CustomerMoneyFundingNotification_immutable"
    BEFORE UPDATE OR DELETE ON "CustomerMoneyFundingNotification"
    FOR EACH ROW EXECUTE FUNCTION protect_customer_money_funding_notifications();
CREATE TRIGGER "CustomerMoneyFundingNotification_immutable_truncate"
    BEFORE TRUNCATE ON "CustomerMoneyFundingNotification"
    FOR EACH STATEMENT EXECUTE FUNCTION protect_customer_money_funding_notifications();

REVOKE ALL ON FUNCTION customer_money_fixture_cleanup_allowed(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION protect_customer_money_funding_records() FROM PUBLIC;
REVOKE ALL ON FUNCTION protect_customer_money_funding_notifications() FROM PUBLIC;
