CREATE TYPE "CustomerMoneyConfirmationDeliveryStatus" AS ENUM ('PENDING');

CREATE TABLE "CustomerMoneyRegistrationConfirmationOutbox" (
    "id" TEXT NOT NULL,
    "paymentId" TEXT NOT NULL,
    "paymentReference" VARCHAR(80) NOT NULL,
    "contractVersion" VARCHAR(32) NOT NULL,
    "payload" JSONB NOT NULL,
    "payloadDigest" CHAR(64) NOT NULL,
    "status" "CustomerMoneyConfirmationDeliveryStatus" NOT NULL DEFAULT 'PENDING',
    "attemptCount" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "leaseId" VARCHAR(120),
    "leaseExpiresAt" TIMESTAMPTZ(6),
    "claimGeneration" BIGINT NOT NULL DEFAULT 0,
    "failureClass" VARCHAR(80),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CustomerMoneyRegistrationConfirmationOutbox_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "CMRegOutbox_payment_fkey" FOREIGN KEY ("paymentId") REFERENCES "CustomerMoneyRegistrationPayment"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
    CONSTRAINT "CMRegOutbox_payment_key" UNIQUE ("paymentId"),
    CONSTRAINT "CMRegOutbox_reference_key" UNIQUE ("paymentReference"),
    CONSTRAINT "CMRegOutbox_attempts_check" CHECK ("attemptCount" >= 0 AND "claimGeneration" >= 0),
    CONSTRAINT "CMRegOutbox_digest_check" CHECK ("payloadDigest" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT "CMRegOutbox_lease_pair_check" CHECK (("leaseId" IS NULL) = ("leaseExpiresAt" IS NULL)),
    CONSTRAINT "CMRegOutbox_failure_class_check" CHECK ("failureClass" IS NULL OR "failureClass" ~ '^[A-Z0-9_]{1,80}$')
);
CREATE INDEX "CMRegOutbox_ready_idx" ON "CustomerMoneyRegistrationConfirmationOutbox"("status", "nextAttemptAt", "createdAt");
CREATE INDEX "CMRegOutbox_lease_expiry_idx" ON "CustomerMoneyRegistrationConfirmationOutbox"("leaseExpiresAt");

CREATE FUNCTION "CMRegOutbox_immutable_payload"() RETURNS trigger AS $$
DECLARE target_user_id TEXT;
BEGIN
  IF TG_OP = 'DELETE' THEN
    SELECT "userId" INTO target_user_id FROM "CustomerMoneyRegistrationPayment" WHERE id = OLD."paymentId";
    IF customer_money_fixture_cleanup_allowed(target_user_id) THEN RETURN OLD; END IF;
    RAISE EXCEPTION 'Customer Money confirmation payload cannot be deleted.' USING ERRCODE = '55000';
  END IF;
  IF TG_OP = 'TRUNCATE' THEN
    RAISE EXCEPTION 'Customer Money confirmation payload cannot be truncated.' USING ERRCODE = '55000';
  END IF;
  IF NEW."id" IS DISTINCT FROM OLD."id" OR NEW."paymentId" IS DISTINCT FROM OLD."paymentId"
     OR NEW."paymentReference" IS DISTINCT FROM OLD."paymentReference"
     OR NEW."contractVersion" IS DISTINCT FROM OLD."contractVersion"
     OR NEW."payload" IS DISTINCT FROM OLD."payload"
     OR NEW."payloadDigest" IS DISTINCT FROM OLD."payloadDigest"
     OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
    RAISE EXCEPTION 'Customer Money confirmation payload is immutable.' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "CMRegOutbox_payload_immutable" BEFORE UPDATE OR DELETE ON "CustomerMoneyRegistrationConfirmationOutbox" FOR EACH ROW EXECUTE FUNCTION "CMRegOutbox_immutable_payload"();
CREATE FUNCTION "CMRegOutbox_protect_truncate"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Customer Money confirmation payload cannot be truncated.' USING ERRCODE = '55000';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "CMRegOutbox_immutable_truncate" BEFORE TRUNCATE ON "CustomerMoneyRegistrationConfirmationOutbox" FOR EACH STATEMENT EXECUTE FUNCTION "CMRegOutbox_protect_truncate"();
