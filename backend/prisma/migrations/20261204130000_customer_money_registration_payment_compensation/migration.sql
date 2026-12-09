ALTER TYPE "CustomerMoneyTransactionType" ADD VALUE IF NOT EXISTS 'REGISTRATION_PAYMENT_COMPENSATION';

ALTER TABLE "CustomerMoneyLedgerEntry"
    DROP CONSTRAINT "CustomerMoneyLedgerEntry_direction_matches_type",
    ADD CONSTRAINT "CustomerMoneyLedgerEntry_direction_matches_type" CHECK (
        ("type" = 'VERIFIED_CREDIT' AND "direction" = 'CREDIT') OR
        ("type" = 'REGISTRATION_PAYMENT' AND "direction" = 'DEBIT') OR
        ("type" = 'SERVICE_BILL_PAYMENT' AND "direction" = 'DEBIT') OR
        ("type" = 'AUTHORIZED_REFUND' AND "direction" = 'CREDIT') OR
        ("type" = 'COMPENSATING_ADJUSTMENT') OR
        ("type"::text = 'REGISTRATION_PAYMENT_COMPENSATION'
            AND "direction" = 'CREDIT'
            AND "sourceOperation" = 'registration_payment_compensation'
            AND "reversalOfId" IS NOT NULL
            AND "actorUserId" IS NULL)
    );

ALTER TABLE "CustomerMoneyRegistrationConfirmationOutbox"
    ADD COLUMN IF NOT EXISTS "decisionEvidenceMac" CHAR(64);

ALTER TABLE "CustomerMoneyRegistrationConfirmationOutbox"
    DROP CONSTRAINT IF EXISTS "CMRegOutbox_decision_evidence_mac_check",
    ADD CONSTRAINT "CMRegOutbox_decision_evidence_mac_check"
        CHECK ("decisionEvidenceMac" IS NULL OR
               ("decisionEvidence" IS NOT NULL AND "decisionEvidenceMac" ~ '^[0-9a-f]{64}$'));

CREATE OR REPLACE FUNCTION "CMRegOutbox_delivery_evidence_immutable"() RETURNS trigger AS $$
BEGIN
  IF OLD."decisionEvidence" IS NOT NULL AND
     (NEW."decisionEvidence" IS DISTINCT FROM OLD."decisionEvidence" OR
      NEW."decisionEvidenceMac" IS DISTINCT FROM OLD."decisionEvidenceMac" OR
      NEW."decisionRecordedAt" IS DISTINCT FROM OLD."decisionRecordedAt") THEN
    RAISE EXCEPTION 'Customer Money confirmation decision evidence is immutable.' USING ERRCODE = '55000';
  END IF;
  IF OLD."status" IN ('DELIVERED', 'CLOSED') AND NEW."status" IS DISTINCT FROM OLD."status" THEN
    RAISE EXCEPTION 'Customer Money terminal delivery decisions cannot be changed.' USING ERRCODE = '55000';
  END IF;
  IF NEW."status" IN ('DELIVERED', 'CLOSED') AND
     (NEW."decisionEvidence" IS NULL OR NEW."decisionEvidenceMac" IS NULL OR NEW."decisionRecordedAt" IS NULL) THEN
    RAISE EXCEPTION 'A terminal confirmation requires authenticated immutable decision evidence.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION "CMRegOutbox_initial_state_guard"() RETURNS trigger AS $$
BEGIN
  IF NEW."status" <> 'PENDING' OR NEW."attemptCount" <> 0 OR NEW."leaseId" IS NOT NULL OR
     NEW."leaseExpiresAt" IS NOT NULL OR NEW."failureClass" IS NOT NULL OR
     NEW."decisionEvidence" IS NOT NULL OR NEW."decisionEvidenceMac" IS NOT NULL OR
     NEW."decisionRecordedAt" IS NOT NULL OR NEW."claimGeneration" <> 0 THEN
    RAISE EXCEPTION 'Customer Money confirmation outbox rows must begin in the pending state.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS "CMRegOutbox_initial_state_guard" ON "CustomerMoneyRegistrationConfirmationOutbox";
CREATE TRIGGER "CMRegOutbox_initial_state_guard"
BEFORE INSERT ON "CustomerMoneyRegistrationConfirmationOutbox"
FOR EACH ROW EXECUTE FUNCTION "CMRegOutbox_initial_state_guard"();

DO $$ BEGIN
    CREATE TYPE "CustomerMoneyRegistrationPaymentCompensationAuditAction" AS ENUM ('COMPENSATION_RECORDED');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE "CustomerMoneyRegistrationPaymentCompensation" (
    "id" TEXT NOT NULL,
    "compensationReference" VARCHAR(80) NOT NULL,
    "paymentId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "applicationId" VARCHAR(100) NOT NULL,
    "originalDebitLedgerEntryId" TEXT NOT NULL,
    "amountPaise" BIGINT NOT NULL,
    "currency" VARCHAR(3) NOT NULL DEFAULT 'INR',
    "outboxId" TEXT NOT NULL,
    "confirmationId" VARCHAR(120) NOT NULL,
    "confirmationContractVersion" VARCHAR(64) NOT NULL,
    "payloadDigest" CHAR(64) NOT NULL,
    "compensationLedgerEntryId" TEXT NOT NULL,
    "postCompensationBalancePaise" BIGINT NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CustomerMoneyRegistrationPaymentCompensation_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "CustomerMoneyRegistrationPaymentCompensation_amount_range"
        CHECK ("amountPaise" BETWEEN 1 AND 10000000),
    CONSTRAINT "CustomerMoneyRegistrationPaymentCompensation_currency_inr"
        CHECK ("currency" = 'INR'),
    CONSTRAINT "CustomerMoneyRegistrationPaymentCompensation_balance_range"
        CHECK ("postCompensationBalancePaise" BETWEEN "amountPaise" AND 9007199254740991),
    CONSTRAINT "CustomerMoneyRegistrationPaymentCompensation_reference_check"
        CHECK ("compensationReference" ~ '^CMCMP-[A-Za-z0-9_-]{8,74}$'),
    CONSTRAINT "CustomerMoneyRegistrationPaymentCompensation_contract_check"
        CHECK ("confirmationContractVersion" = 'indipay-jaytrade-registration-confirmation-v2'),
    CONSTRAINT "CustomerMoneyRegistrationPaymentCompensation_digest_check"
        CHECK ("payloadDigest" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT "CustomerMoneyRegistrationPaymentCompensation_confirmation_check"
        CHECK (length(btrim("confirmationId")) BETWEEN 1 AND 120),
    CONSTRAINT "CustomerMoneyRegistrationPaymentCompensation_paymentId_fkey"
        FOREIGN KEY ("paymentId") REFERENCES "CustomerMoneyRegistrationPayment"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
    CONSTRAINT "CustomerMoneyRegistrationPaymentCompensation_userId_fkey"
        FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
    CONSTRAINT "CustomerMoneyRegistrationPaymentCompensation_accountId_userId_fkey"
        FOREIGN KEY ("accountId", "userId") REFERENCES "CustomerMoneyAccount"("id", "userId") ON DELETE RESTRICT ON UPDATE NO ACTION,
    CONSTRAINT "CustomerMoneyRegistrationPaymentCompensation_applicationId_fkey"
        FOREIGN KEY ("applicationId") REFERENCES "Application"("applicationId") ON DELETE RESTRICT ON UPDATE NO ACTION,
    CONSTRAINT "CMRegComp_original_debit_fkey"
        FOREIGN KEY ("originalDebitLedgerEntryId") REFERENCES "CustomerMoneyLedgerEntry"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
    CONSTRAINT "CustomerMoneyRegistrationPaymentCompensation_outboxId_fkey"
        FOREIGN KEY ("outboxId") REFERENCES "CustomerMoneyRegistrationConfirmationOutbox"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
    CONSTRAINT "CMRegComp_credit_ledger_fkey"
        FOREIGN KEY ("compensationLedgerEntryId") REFERENCES "CustomerMoneyLedgerEntry"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
    CONSTRAINT "CustomerMoneyRegistrationPaymentCompensation_compensationReference_key" UNIQUE ("compensationReference"),
    CONSTRAINT "CustomerMoneyRegistrationPaymentCompensation_paymentId_key" UNIQUE ("paymentId"),
    CONSTRAINT "CMRegComp_original_debit_key" UNIQUE ("originalDebitLedgerEntryId"),
    CONSTRAINT "CustomerMoneyRegistrationPaymentCompensation_outboxId_key" UNIQUE ("outboxId"),
    CONSTRAINT "CMRegComp_credit_ledger_key" UNIQUE ("compensationLedgerEntryId")
);

CREATE INDEX "CMRegComp_user_created_idx"
    ON "CustomerMoneyRegistrationPaymentCompensation"("userId", "createdAt", "id");
CREATE INDEX "CMRegComp_application_idx"
    ON "CustomerMoneyRegistrationPaymentCompensation"("applicationId");

CREATE TABLE "CustomerMoneyRegistrationPaymentCompensationAudit" (
    "id" TEXT NOT NULL,
    "compensationId" TEXT NOT NULL,
    "actorUserId" TEXT,
    "actorType" VARCHAR(24) NOT NULL,
    "action" "CustomerMoneyRegistrationPaymentCompensationAuditAction" NOT NULL,
    "details" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CustomerMoneyRegistrationPaymentCompensationAudit_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "CustomerMoneyRegistrationPaymentCompensationAudit_actor_system_check"
        CHECK ("actorType" = 'SYSTEM' AND "actorUserId" IS NULL),
    CONSTRAINT "CustomerMoneyRegistrationPaymentCompensationAudit_compensationId_fkey"
        FOREIGN KEY ("compensationId") REFERENCES "CustomerMoneyRegistrationPaymentCompensation"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
    CONSTRAINT "CustomerMoneyRegistrationPaymentCompensationAudit_actorUserId_fkey"
        FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
    CONSTRAINT "CMRegCompAudit_comp_action_key" UNIQUE ("compensationId", "action")
);
CREATE INDEX "CMRegCompAudit_comp_created_idx"
    ON "CustomerMoneyRegistrationPaymentCompensationAudit"("compensationId", "createdAt", "id");

CREATE FUNCTION validate_customer_money_registration_payment_compensation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
          FROM "CustomerMoneyRegistrationPayment" p
          JOIN "CustomerMoneyAccount" a ON a."id" = NEW."accountId" AND a."userId" = NEW."userId"
          JOIN "Application" app ON app."applicationId" = NEW."applicationId" AND app."userId" = NEW."userId"
          JOIN "CustomerMoneyLedgerEntry" debit ON debit."id" = NEW."originalDebitLedgerEntryId"
          JOIN "CustomerMoneyLedgerEntry" credit ON credit."id" = NEW."compensationLedgerEntryId"
          JOIN "CustomerMoneyRegistrationConfirmationOutbox" o ON o."id" = NEW."outboxId"
         WHERE p."id" = NEW."paymentId"
           AND p."userId" = NEW."userId"
           AND p."applicationId" = NEW."applicationId"
           AND p."ledgerEntryId" = NEW."originalDebitLedgerEntryId"
           AND p."amountPaise" = NEW."amountPaise"
           AND p."status" = 'RECORDED'
           AND p."confirmationStatus" = 'PENDING'
           AND a."currency" = NEW."currency"
           AND debit."accountId" = NEW."accountId"
           AND debit."userId" = NEW."userId"
           AND debit."type" = 'REGISTRATION_PAYMENT'
           AND debit."direction" = 'DEBIT'
           AND debit."fundingClassification" = 'VERIFIED_CUSTOMER_FUNDS'
           AND debit."amountPaise" = NEW."amountPaise"
           AND debit."sourceOperation" = 'registration_payment'
           AND debit."sourceRecordId" = p."id"
           AND debit."reference" = p."paymentReference"
           AND debit."reversalOfId" IS NULL
           AND credit."accountId" = NEW."accountId"
           AND credit."userId" = NEW."userId"
           AND credit."type"::text = 'REGISTRATION_PAYMENT_COMPENSATION'
           AND credit."fundingClassification" = 'VERIFIED_CUSTOMER_FUNDS'
           AND credit."direction" = 'CREDIT'
           AND credit."amountPaise" = NEW."amountPaise"
           AND credit."sourceOperation" = 'registration_payment_compensation'
           AND credit."sourceRecordId" = p."id"
           AND credit."reference" = NEW."compensationReference"
           AND credit."idempotencyKey" = 'CMCMP:' || p."id"
           AND credit."actorUserId" IS NULL
           AND credit."reversalOfId" = debit."id"
           AND o."paymentId" = p."id"
           AND o."paymentReference" = p."paymentReference"
           AND o."contractVersion" = NEW."confirmationContractVersion"
           AND o."payloadDigest" = NEW."payloadDigest"
           AND o."status" = 'CLOSED'
           AND o."decisionEvidence" IS NOT NULL
           AND o."decisionEvidenceMac" IS NOT NULL
           AND o."decisionRecordedAt" IS NOT NULL
           AND o."decisionEvidence"->>'decision' = 'CLOSED_NOT_ACCEPTED'
           AND o."decisionEvidence"->>'outcome' = 'closed'
           AND o."decisionEvidence"->>'confirmationId' = NEW."confirmationId"
           AND o."decisionEvidence"->>'contractVersion' = NEW."confirmationContractVersion"
           AND o."decisionEvidence"->>'payloadDigest' = NEW."payloadDigest"
           AND o."decisionEvidence"->>'paymentReference' = p."paymentReference"
           AND o."decisionEvidence"->>'applicationReference' = p."applicationId"
           AND o."decisionEvidence"->>'environment' = 'SYNTHETIC'
           AND o."payload"->>'paymentReference' = p."paymentReference"
           AND o."payload"->>'applicationReference' = p."applicationId"
           AND o."payload"->>'ledgerReference' = p."ledgerEntryId"
           AND o."payload"->>'contractVersion' = NEW."confirmationContractVersion"
           AND o."payload"->>'environment' = 'SYNTHETIC'
           AND o."payload"->>'currency' = NEW."currency"
           AND o."payload"->>'amountPaise' = NEW."amountPaise"::text
           AND o."payload"->>'offerId' = p."offerId"
           AND o."payload"->>'offerVersion' = p."offerVersion"
           AND o."payload"->>'service' = p."service"
           AND o."payload"->>'department' = p."department"
           AND o."payload"->>'staff' = p."staff"
           AND a."balancePaise" = NEW."postCompensationBalancePaise"
    ) THEN
        RAISE EXCEPTION 'Compensation does not match the immutable payment, debit and terminal closure evidence.' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE FUNCTION protect_customer_money_registration_payment_compensation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' AND customer_money_fixture_cleanup_allowed(OLD."userId") THEN RETURN OLD; END IF;
    RAISE EXCEPTION 'Customer Money registration payment compensation records are immutable.' USING ERRCODE = '55000';
END;
$$;

CREATE FUNCTION protect_customer_money_registration_payment_compensation_audit() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE target_user_id TEXT;
BEGIN
    IF TG_OP = 'DELETE' THEN
        SELECT "userId" INTO target_user_id FROM "CustomerMoneyRegistrationPaymentCompensation"
         WHERE "id" = OLD."compensationId";
        IF customer_money_fixture_cleanup_allowed(target_user_id) THEN RETURN OLD; END IF;
    END IF;
    RAISE EXCEPTION 'Customer Money registration compensation audit is immutable.' USING ERRCODE = '55000';
END;
$$;

CREATE FUNCTION validate_customer_money_registration_payment_compensation_audit() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF NEW."actorType" <> 'SYSTEM' OR NEW."actorUserId" IS NOT NULL OR NEW."action" <> 'COMPENSATION_RECORDED' OR
       NEW."details"->>'compensationId' IS DISTINCT FROM NEW."compensationId" OR
       NOT EXISTS (SELECT 1 FROM "CustomerMoneyRegistrationPaymentCompensation" c
                    WHERE c."id" = NEW."compensationId"
                      AND NEW."details"->>'paymentId' = c."paymentId"
                      AND NEW."details"->>'paymentReference' = (SELECT p."paymentReference" FROM "CustomerMoneyRegistrationPayment" p WHERE p.id = c."paymentId")
                      AND NEW."details"->>'compensationReference' = c."compensationReference"
                      AND NEW."details"->>'confirmationId' = c."confirmationId"
                      AND NEW."details"->>'amountPaise' = c."amountPaise"::text
                      AND NEW."details"->>'payloadDigest' = c."payloadDigest") THEN
        RAISE EXCEPTION 'Compensation audit must describe its immutable system accounting record.' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE FUNCTION require_customer_money_registration_compensation_record() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF NEW."type"::text = 'REGISTRATION_PAYMENT_COMPENSATION' AND NOT EXISTS (
        SELECT 1 FROM "CustomerMoneyRegistrationPaymentCompensation" c
         WHERE c."compensationLedgerEntryId" = NEW."id"
           AND c."originalDebitLedgerEntryId" = NEW."reversalOfId"
           AND c."userId" = NEW."userId"
           AND c."accountId" = NEW."accountId"
           AND c."amountPaise" = NEW."amountPaise"
    ) THEN
        RAISE EXCEPTION 'Registration compensation ledger entries require an immutable compensation record.' USING ERRCODE = '23514';
    END IF;
    RETURN NULL;
END;
$$;

CREATE TRIGGER "CustomerMoneyRegistrationPaymentCompensation_validate"
    BEFORE INSERT ON "CustomerMoneyRegistrationPaymentCompensation"
    FOR EACH ROW EXECUTE FUNCTION validate_customer_money_registration_payment_compensation();
CREATE TRIGGER "CustomerMoneyRegistrationPaymentCompensation_immutable"
    BEFORE UPDATE OR DELETE ON "CustomerMoneyRegistrationPaymentCompensation"
    FOR EACH ROW EXECUTE FUNCTION protect_customer_money_registration_payment_compensation();
CREATE TRIGGER "CustomerMoneyRegistrationPaymentCompensation_immutable_truncate"
    BEFORE TRUNCATE ON "CustomerMoneyRegistrationPaymentCompensation"
    FOR EACH STATEMENT EXECUTE FUNCTION protect_customer_money_registration_payment_compensation();
CREATE TRIGGER "CustomerMoneyRegistrationPaymentCompensationAudit_validate"
    BEFORE INSERT ON "CustomerMoneyRegistrationPaymentCompensationAudit"
    FOR EACH ROW EXECUTE FUNCTION validate_customer_money_registration_payment_compensation_audit();
CREATE TRIGGER "CustomerMoneyRegistrationPaymentCompensationAudit_immutable"
    BEFORE UPDATE OR DELETE ON "CustomerMoneyRegistrationPaymentCompensationAudit"
    FOR EACH ROW EXECUTE FUNCTION protect_customer_money_registration_payment_compensation_audit();
CREATE TRIGGER "CustomerMoneyRegistrationPaymentCompensationAudit_immutable_truncate"
    BEFORE TRUNCATE ON "CustomerMoneyRegistrationPaymentCompensationAudit"
    FOR EACH STATEMENT EXECUTE FUNCTION protect_customer_money_registration_payment_compensation_audit();
CREATE CONSTRAINT TRIGGER "CustomerMoneyRegistrationCompensation_requires_record"
    AFTER INSERT ON "CustomerMoneyLedgerEntry"
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION require_customer_money_registration_compensation_record();

REVOKE ALL ON FUNCTION validate_customer_money_registration_payment_compensation() FROM PUBLIC;
REVOKE ALL ON FUNCTION protect_customer_money_registration_payment_compensation() FROM PUBLIC;
REVOKE ALL ON FUNCTION protect_customer_money_registration_payment_compensation_audit() FROM PUBLIC;
REVOKE ALL ON FUNCTION validate_customer_money_registration_payment_compensation_audit() FROM PUBLIC;
REVOKE ALL ON FUNCTION require_customer_money_registration_compensation_record() FROM PUBLIC;
REVOKE ALL ON FUNCTION "CMRegOutbox_initial_state_guard"() FROM PUBLIC;
