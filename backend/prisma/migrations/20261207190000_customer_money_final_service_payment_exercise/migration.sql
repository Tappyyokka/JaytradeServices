CREATE TABLE "CustomerMoneyFinalServicePaymentExercise" (
    "id" TEXT NOT NULL,
    "paymentReference" VARCHAR(80) NOT NULL,
    "userId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "applicationId" VARCHAR(100) NOT NULL,
    "registeredServiceId" VARCHAR(80) NOT NULL,
    "serviceName" VARCHAR(200) NOT NULL,
    "billId" VARCHAR(36) NOT NULL,
    "billVersion" INTEGER NOT NULL,
    "termsVersion" VARCHAR(36) NOT NULL,
    "billDigest" CHAR(64) NOT NULL,
    "acceptanceReference" VARCHAR(36) NOT NULL,
    "quotationId" VARCHAR(36) NOT NULL,
    "currency" VARCHAR(3) NOT NULL DEFAULT 'INR',
    "amountPaise" BIGINT NOT NULL,
    "balanceAfterPaise" BIGINT NOT NULL,
    "ledgerEntryId" TEXT NOT NULL,
    "idempotencyKey" VARCHAR(120) NOT NULL,
    "environment" VARCHAR(24) NOT NULL DEFAULT 'SYNTHETIC_TEST',
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CustomerMoneyFinalServicePaymentExercise_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "CMFinalPayment_user_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
    CONSTRAINT "CMFinalPayment_account_user_fkey" FOREIGN KEY ("accountId", "userId") REFERENCES "CustomerMoneyAccount"("id", "userId") ON DELETE RESTRICT ON UPDATE NO ACTION,
    CONSTRAINT "CMFinalPayment_application_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application"("applicationId") ON DELETE RESTRICT ON UPDATE NO ACTION,
    CONSTRAINT "CMFinalPayment_ledger_fkey" FOREIGN KEY ("ledgerEntryId") REFERENCES "CustomerMoneyLedgerEntry"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
    CONSTRAINT "CMFinalPayment_reference_key" UNIQUE ("paymentReference"),
    CONSTRAINT "CMFinalPayment_quote_key" UNIQUE ("quotationId"),
    CONSTRAINT "CMFinalPayment_ledger_key" UNIQUE ("ledgerEntryId"),
    CONSTRAINT "CMFinalPayment_user_idempotency_key" UNIQUE ("userId", "idempotencyKey"),
    CONSTRAINT "CMFinalPayment_bill_version_key" UNIQUE ("billId", "billVersion"),
    CONSTRAINT "CMFinalPayment_values_check" CHECK (
        "billVersion" > 0 AND "currency" = 'INR' AND "amountPaise" BETWEEN 1 AND 9007199254740991
        AND "balanceAfterPaise" BETWEEN 0 AND 9007199254740991
        AND "billDigest" ~ '^[0-9a-f]{64}$' AND "environment" = 'SYNTHETIC_TEST'
        AND "paymentReference" ~ '^CMFIN-[A-Za-z0-9-]{20,74}$'
        AND "idempotencyKey" ~ '^[A-Za-z0-9][A-Za-z0-9:_.-]{7,119}$'
    )
);
CREATE INDEX "CMFinalPayment_user_created_idx" ON "CustomerMoneyFinalServicePaymentExercise"("userId", "createdAt", "id");

CREATE TABLE "CustomerMoneyFinalServicePaymentOutbox" (
    "id" TEXT NOT NULL,
    "paymentId" VARCHAR(36) NOT NULL,
    "paymentReference" VARCHAR(80) NOT NULL,
    "contractVersion" VARCHAR(64) NOT NULL,
    "payload" JSONB NOT NULL,
    "payloadDigest" CHAR(64) NOT NULL,
    "status" "CustomerMoneyConfirmationDeliveryStatus" NOT NULL DEFAULT 'PENDING',
    "attemptCount" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "leaseId" VARCHAR(120),
    "leaseExpiresAt" TIMESTAMPTZ(6),
    "claimGeneration" BIGINT NOT NULL DEFAULT 0,
    "failureClass" VARCHAR(80),
    "decisionEvidence" JSONB,
    "decisionEvidenceMac" CHAR(64),
    "decisionRecordedAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CustomerMoneyFinalServicePaymentOutbox_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "CMFinalOutbox_payment_fkey" FOREIGN KEY ("paymentId") REFERENCES "CustomerMoneyFinalServicePaymentExercise"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
    CONSTRAINT "CMFinalOutbox_payment_key" UNIQUE ("paymentId"),
    CONSTRAINT "CMFinalOutbox_reference_key" UNIQUE ("paymentReference"),
    CONSTRAINT "CMFinalOutbox_contract_check" CHECK ("contractVersion" = 'indipay-jaytrade-final-service-payment-exercise-v1'),
    CONSTRAINT "CMFinalOutbox_digest_check" CHECK ("payloadDigest" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT "CMFinalOutbox_attempts_check" CHECK ("attemptCount" >= 0 AND "claimGeneration" >= 0),
    CONSTRAINT "CMFinalOutbox_lease_pair_check" CHECK (("leaseId" IS NULL) = ("leaseExpiresAt" IS NULL))
);
CREATE INDEX "CMFinalOutbox_ready_idx" ON "CustomerMoneyFinalServicePaymentOutbox"("status", "nextAttemptAt", "createdAt");
CREATE INDEX "CMFinalOutbox_lease_expiry_idx" ON "CustomerMoneyFinalServicePaymentOutbox"("leaseExpiresAt");

CREATE TABLE "CustomerMoneyFinalServicePaymentAudit" (
    "id" TEXT NOT NULL,
    "paymentId" TEXT NOT NULL,
    "actorUserId" TEXT NOT NULL,
    "action" VARCHAR(32) NOT NULL,
    "details" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CustomerMoneyFinalServicePaymentAudit_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "CMFinalPaymentAudit_payment_fkey" FOREIGN KEY ("paymentId") REFERENCES "CustomerMoneyFinalServicePaymentExercise"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
    CONSTRAINT "CMFinalPaymentAudit_actor_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE NO ACTION
);
CREATE INDEX "CMFinalPaymentAudit_payment_created_idx" ON "CustomerMoneyFinalServicePaymentAudit"("paymentId", "createdAt", "id");

CREATE FUNCTION "protect_customer_money_final_service_payment"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF current_database() <> 'indipay_registration_phase2' OR current_user <> 'indipay_phase2_app'
       OR session_user <> current_user OR inet_server_port() IS DISTINCT FROM 5432
       OR host(inet_server_addr()) IS NULL OR host(inet_server_addr()) NOT IN ('127.0.0.1','::1')
       OR NEW."environment" <> 'SYNTHETIC_TEST'
       OR NOT EXISTS (SELECT 1 FROM indipay_demo_guard.isolation g WHERE g.purpose='indipay-registration'
          AND g.database_name=current_database() AND g.login_role=session_user
          AND g.token=current_setting('indipay.final_service_payment_test_token', true))
       OR NOT EXISTS (SELECT 1 FROM "CustomerMoneyLedgerEntry" l WHERE l.id=NEW."ledgerEntryId"
          AND l."userId"=NEW."userId" AND l."accountId"=NEW."accountId" AND l."type"='SERVICE_BILL_PAYMENT'
          AND l."direction"='DEBIT' AND l."amountPaise"=NEW."amountPaise"
          AND l."sourceOperation"='service_bill_payment' AND l."sourceRecordId"=NEW."id"
          AND l."reference"=NEW."paymentReference")
       OR NOT EXISTS (SELECT 1 FROM "Application" a WHERE a."applicationId"=NEW."applicationId" AND a."userId"=NEW."userId") THEN
      RAISE EXCEPTION 'Final service payment exercise requires isolated synthetic authorization and matching debit';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF customer_money_fixture_cleanup_allowed(OLD."userId") THEN RETURN OLD; END IF;
    RAISE EXCEPTION 'Final service payment exercise is immutable.' USING ERRCODE = '55000';
  END IF;
  IF TG_OP = 'TRUNCATE' THEN RAISE EXCEPTION 'Final service payment exercises cannot be truncated.' USING ERRCODE = '55000'; END IF;
  RAISE EXCEPTION 'Final service payment exercise is immutable.' USING ERRCODE = '55000';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "CMFinalPayment_immutable" BEFORE UPDATE OR DELETE ON "CustomerMoneyFinalServicePaymentExercise"
  FOR EACH ROW EXECUTE FUNCTION "protect_customer_money_final_service_payment"();
CREATE TRIGGER "CMFinalPayment_no_truncate" BEFORE TRUNCATE ON "CustomerMoneyFinalServicePaymentExercise"
  FOR EACH STATEMENT EXECUTE FUNCTION "protect_customer_money_final_service_payment"();

CREATE FUNCTION "protect_customer_money_final_service_payment_outbox"() RETURNS trigger AS $$
DECLARE target_user_id TEXT;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."contractVersion" <> 'indipay-jaytrade-final-service-payment-exercise-v1'
       OR NEW."payloadDigest" !~ '^[0-9a-f]{64}$'
       OR NOT EXISTS (SELECT 1 FROM "CustomerMoneyFinalServicePaymentExercise" p WHERE p.id=NEW."paymentId"
          AND p."paymentReference"=NEW."paymentReference" AND NEW."payload"->>'paymentReference'=p."paymentReference"
          AND NEW."payload"->>'billId'=p."billId" AND NEW."payload"->>'billDigest'=p."billDigest"
          AND NEW."payload"->>'environment'='SYNTHETIC_TEST' AND NEW."payload"->>'currency'='INR') THEN
      RAISE EXCEPTION 'Final service payment outbox does not match immutable payment evidence';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    SELECT "userId" INTO target_user_id FROM "CustomerMoneyFinalServicePaymentExercise" WHERE id = OLD."paymentId";
    IF customer_money_fixture_cleanup_allowed(target_user_id) THEN RETURN OLD; END IF;
    RAISE EXCEPTION 'Final service payment event cannot be deleted.' USING ERRCODE = '55000';
  END IF;
  IF TG_OP = 'TRUNCATE' THEN RAISE EXCEPTION 'Final service payment events cannot be truncated.' USING ERRCODE = '55000'; END IF;
  IF NEW."id" IS DISTINCT FROM OLD."id" OR NEW."paymentId" IS DISTINCT FROM OLD."paymentId"
     OR NEW."paymentReference" IS DISTINCT FROM OLD."paymentReference" OR NEW."contractVersion" IS DISTINCT FROM OLD."contractVersion"
     OR NEW."payload" IS DISTINCT FROM OLD."payload" OR NEW."payloadDigest" IS DISTINCT FROM OLD."payloadDigest"
     OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
    RAISE EXCEPTION 'Final service payment payload is immutable.' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "CMFinalOutbox_payload_immutable" BEFORE INSERT OR UPDATE OR DELETE ON "CustomerMoneyFinalServicePaymentOutbox"
  FOR EACH ROW EXECUTE FUNCTION "protect_customer_money_final_service_payment_outbox"();
CREATE TRIGGER "CMFinalOutbox_no_truncate" BEFORE TRUNCATE ON "CustomerMoneyFinalServicePaymentOutbox"
  FOR EACH STATEMENT EXECUTE FUNCTION "protect_customer_money_final_service_payment_outbox"();

CREATE FUNCTION "protect_customer_money_final_service_payment_audit"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM "CustomerMoneyFinalServicePaymentExercise" p WHERE p.id = OLD."paymentId"
      AND customer_money_fixture_cleanup_allowed(p."userId")) THEN RETURN OLD; END IF;
  END IF;
  RAISE EXCEPTION 'Final service payment audit is append-only.' USING ERRCODE = '55000';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "CMFinalPaymentAudit_immutable" BEFORE UPDATE OR DELETE ON "CustomerMoneyFinalServicePaymentAudit"
  FOR EACH ROW EXECUTE FUNCTION "protect_customer_money_final_service_payment_audit"();
CREATE TRIGGER "CMFinalPaymentAudit_no_truncate" BEFORE TRUNCATE ON "CustomerMoneyFinalServicePaymentAudit"
  FOR EACH STATEMENT EXECUTE FUNCTION "protect_customer_money_final_service_payment_audit"();
