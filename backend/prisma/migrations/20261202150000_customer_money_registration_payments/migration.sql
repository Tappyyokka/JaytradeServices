CREATE TYPE "CustomerMoneyRegistrationPaymentStatus" AS ENUM ('RECORDED');
CREATE TYPE "CustomerMoneyRegistrationConfirmationStatus" AS ENUM ('PENDING');
CREATE TYPE "CustomerMoneyRegistrationPaymentAuditAction" AS ENUM ('PAYMENT_RECORDED');

CREATE TABLE "CustomerMoneyRegistrationPayment" (
    "id" TEXT NOT NULL,
    "paymentReference" VARCHAR(80) NOT NULL,
    "userId" TEXT NOT NULL,
    "applicationId" VARCHAR(100) NOT NULL,
    "offerId" CHAR(64) NOT NULL,
    "offerVersion" VARCHAR(80) NOT NULL,
    "offerExpiresAt" TIMESTAMPTZ(6) NOT NULL,
    "service" VARCHAR(200) NOT NULL,
    "department" VARCHAR(200) NOT NULL,
    "staff" VARCHAR(200) NOT NULL,
    "amountPaise" BIGINT NOT NULL,
    "balanceAfterPaise" BIGINT NOT NULL,
    "idempotencyKey" VARCHAR(120) NOT NULL,
    "status" "CustomerMoneyRegistrationPaymentStatus" NOT NULL DEFAULT 'RECORDED',
    "confirmationStatus" "CustomerMoneyRegistrationConfirmationStatus" NOT NULL DEFAULT 'PENDING',
    "ledgerEntryId" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CustomerMoneyRegistrationPayment_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "CustomerMoneyRegistrationPayment_amount_range" CHECK ("amountPaise" > 0 AND "amountPaise" <= 10000000),
    CONSTRAINT "CustomerMoneyRegistrationPayment_balance_range" CHECK ("balanceAfterPaise" >= 0 AND "balanceAfterPaise" <= 9007199254740991),
    CONSTRAINT "CustomerMoneyRegistrationPayment_identifiers_nonempty" CHECK (
        length(btrim("paymentReference")) > 0 AND length(btrim("applicationId")) > 0 AND
        length(btrim("offerVersion")) > 0 AND length(btrim("idempotencyKey")) > 0 AND
        length(btrim("service")) > 0 AND length(btrim("department")) > 0 AND length(btrim("staff")) > 0
    ),
    CONSTRAINT "CustomerMoneyRegistrationPayment_offer_digest_check" CHECK ("offerId" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT "CustomerMoneyRegistrationPayment_userId_fkey" FOREIGN KEY ("userId")
        REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
    CONSTRAINT "CustomerMoneyRegistrationPayment_applicationId_fkey" FOREIGN KEY ("applicationId")
        REFERENCES "Application"("applicationId") ON DELETE RESTRICT ON UPDATE NO ACTION,
    CONSTRAINT "CustomerMoneyRegistrationPayment_ledgerEntryId_fkey" FOREIGN KEY ("ledgerEntryId")
        REFERENCES "CustomerMoneyLedgerEntry"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
    CONSTRAINT "CustomerMoneyRegistrationPayment_paymentReference_key" UNIQUE ("paymentReference"),
    CONSTRAINT "CustomerMoneyRegistrationPayment_applicationId_key" UNIQUE ("applicationId"),
    CONSTRAINT "CustomerMoneyRegistrationPayment_ledgerEntryId_key" UNIQUE ("ledgerEntryId"),
    CONSTRAINT "CMRegPayment_user_idempotency_key" UNIQUE ("userId", "idempotencyKey")
);

CREATE TABLE "CustomerMoneyRegistrationPaymentAudit" (
    "id" TEXT NOT NULL,
    "paymentId" TEXT NOT NULL,
    "actorUserId" TEXT NOT NULL,
    "action" "CustomerMoneyRegistrationPaymentAuditAction" NOT NULL,
    "details" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CustomerMoneyRegistrationPaymentAudit_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "CustomerMoneyRegistrationPaymentAudit_paymentId_fkey" FOREIGN KEY ("paymentId")
        REFERENCES "CustomerMoneyRegistrationPayment"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
    CONSTRAINT "CustomerMoneyRegistrationPaymentAudit_actorUserId_fkey" FOREIGN KEY ("actorUserId")
        REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE NO ACTION
);

CREATE INDEX "CMRegPayment_user_created_idx" ON "CustomerMoneyRegistrationPayment"("userId", "createdAt", "id");
CREATE INDEX "CMRegPaymentAudit_payment_created_idx" ON "CustomerMoneyRegistrationPaymentAudit"("paymentId", "createdAt", "id");

CREATE FUNCTION validate_customer_money_registration_payment() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM "Application" a
         WHERE a."applicationId" = NEW."applicationId" AND a."userId" = NEW."userId"
    ) THEN
        RAISE EXCEPTION 'Registration payment application ownership does not match.' USING ERRCODE = '23514';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM "CustomerMoneyLedgerEntry" l
         WHERE l."id" = NEW."ledgerEntryId" AND l."userId" = NEW."userId"
           AND l."type" = 'REGISTRATION_PAYMENT' AND l."direction" = 'DEBIT'
           AND l."fundingClassification" = 'VERIFIED_CUSTOMER_FUNDS'
           AND l."amountPaise" = NEW."amountPaise"
           AND l."sourceOperation" = 'registration_payment' AND l."sourceRecordId" = NEW."id"
           AND l."reference" = NEW."paymentReference"
    ) THEN
        RAISE EXCEPTION 'Registration payment requires its matching immutable Customer Money debit.' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE FUNCTION protect_customer_money_registration_payment() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF TG_OP = 'DELETE' AND customer_money_fixture_cleanup_allowed(OLD."userId") THEN RETURN OLD; END IF;
    RAISE EXCEPTION 'Customer Money registration payment records are immutable.' USING ERRCODE = '55000';
END;
$$;

CREATE FUNCTION protect_customer_money_registration_payment_audit() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    target_user_id TEXT;
BEGIN
    IF TG_OP = 'DELETE' THEN
        SELECT "userId" INTO target_user_id
          FROM "CustomerMoneyRegistrationPayment" WHERE id = OLD."paymentId";
        IF customer_money_fixture_cleanup_allowed(target_user_id) THEN RETURN OLD; END IF;
    END IF;
    RAISE EXCEPTION 'Customer Money registration payment audit history is immutable.' USING ERRCODE = '55000';
END;
$$;

CREATE TRIGGER "CustomerMoneyRegistrationPayment_validate"
    BEFORE INSERT ON "CustomerMoneyRegistrationPayment"
    FOR EACH ROW EXECUTE FUNCTION validate_customer_money_registration_payment();
CREATE TRIGGER "CustomerMoneyRegistrationPayment_immutable"
    BEFORE UPDATE OR DELETE ON "CustomerMoneyRegistrationPayment"
    FOR EACH ROW EXECUTE FUNCTION protect_customer_money_registration_payment();
CREATE TRIGGER "CustomerMoneyRegistrationPayment_immutable_truncate"
    BEFORE TRUNCATE ON "CustomerMoneyRegistrationPayment"
    FOR EACH STATEMENT EXECUTE FUNCTION protect_customer_money_registration_payment();
CREATE TRIGGER "CustomerMoneyRegistrationPaymentAudit_immutable"
    BEFORE UPDATE OR DELETE ON "CustomerMoneyRegistrationPaymentAudit"
    FOR EACH ROW EXECUTE FUNCTION protect_customer_money_registration_payment_audit();
CREATE TRIGGER "CustomerMoneyRegistrationPaymentAudit_immutable_truncate"
    BEFORE TRUNCATE ON "CustomerMoneyRegistrationPaymentAudit"
    FOR EACH STATEMENT EXECUTE FUNCTION protect_customer_money_registration_payment_audit();

REVOKE ALL ON FUNCTION validate_customer_money_registration_payment() FROM PUBLIC;
REVOKE ALL ON FUNCTION protect_customer_money_registration_payment() FROM PUBLIC;
REVOKE ALL ON FUNCTION protect_customer_money_registration_payment_audit() FROM PUBLIC;
