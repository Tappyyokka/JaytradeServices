CREATE TABLE "CustomerMoneyFinalServiceRefund" (
    "reference" VARCHAR(80) PRIMARY KEY,
    "paymentId" TEXT NOT NULL,
    "creditLedgerEntryId" TEXT NOT NULL,
    "approvalId" VARCHAR(36) NOT NULL,
    "approvalDigest" CHAR(64) NOT NULL CHECK ("approvalDigest" ~ '^[0-9a-f]{64}$'),
    "approval" JSONB NOT NULL,
    "receipt" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CMFinalRefund_payment_key" UNIQUE ("paymentId"),
    CONSTRAINT "CMFinalRefund_credit_key" UNIQUE ("creditLedgerEntryId"),
    CONSTRAINT "CMFinalRefund_approval_key" UNIQUE ("approvalId"),
    CONSTRAINT "CMFinalRefund_payment_fkey" FOREIGN KEY ("paymentId") REFERENCES "CustomerMoneyFinalServicePaymentExercise"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
    CONSTRAINT "CMFinalRefund_credit_fkey" FOREIGN KEY ("creditLedgerEntryId") REFERENCES "CustomerMoneyLedgerEntry"("id") ON DELETE RESTRICT ON UPDATE NO ACTION
);

CREATE FUNCTION protect_synthetic_final_refund() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_catalog AS $$
DECLARE owner_id TEXT;
BEGIN
    IF TG_OP = 'DELETE' THEN
        SELECT "userId" INTO owner_id FROM "CustomerMoneyFinalServicePaymentExercise" WHERE id=OLD."paymentId";
        IF customer_money_fixture_cleanup_allowed(owner_id) THEN RETURN OLD; END IF;
    END IF;
    IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'Synthetic final refund evidence is immutable'; END IF;
    IF current_database() <> 'indipay_registration_phase2' OR current_user <> 'indipay_phase2_app'
       OR session_user <> current_user OR inet_server_port() IS DISTINCT FROM 5432
       OR coalesce(host(inet_server_addr()), '') NOT IN ('127.0.0.1','::1') THEN
        RAISE EXCEPTION 'Synthetic final refund requires the isolated connection';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM indipay_demo_guard.isolation WHERE purpose='indipay-registration'
         AND database_name=current_database() AND login_role=session_user
         AND token=current_setting('indipay.synthetic_final_refund_token', true)) THEN
        RAISE EXCEPTION 'Synthetic final refund authorization is missing';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM "CustomerMoneyFinalServicePaymentExercise" p
        JOIN "CustomerMoneyFinalServicePaymentOutbox" o ON o."paymentId"=p.id AND o.status='DELIVERED'
        JOIN "CustomerMoneyLedgerEntry" d ON d.id=p."ledgerEntryId"
        JOIN "CustomerMoneyLedgerEntry" c ON c.id=NEW."creditLedgerEntryId"
        WHERE p.id=NEW."paymentId" AND p."environment"='SYNTHETIC_TEST'
        AND p."applicationId" ~ '^(P9I6|P9J5)-[a-f0-9]{32}$'
        AND d.type='SERVICE_BILL_PAYMENT' AND d.direction='DEBIT'
        AND c.type='AUTHORIZED_REFUND' AND c.direction='CREDIT' AND c."actorUserId" IS NULL
        AND c."accountId"=p."accountId" AND c."userId"=p."userId" AND c."reversalOfId"=d.id
        AND c."amountPaise"=p."amountPaise" AND c."sourceOperation"='final_service_payment_refund'
        AND c."sourceRecordId"=NEW."approvalId" AND c.reference=NEW.reference
        AND NEW."approval"->>'approvalId'=NEW."approvalId" AND NEW."approval"->>'refundReference'=NEW.reference
        AND NEW."approval"->>'paymentReference'=p."paymentReference"
        AND NEW."approval"->>'customerAccount'=p."userId"
        AND NEW."approval"->>'applicationReference'=p."applicationId"
        AND NEW."approval"->>'originalLedgerReference'=d.reference
        AND NEW."approval"->>'paymentDigest'=o."payloadDigest"
        AND NEW."approval"->>'amountPaise'=p."amountPaise"::text
        AND NEW."approval"->>'currency'=p.currency AND NEW."approval"->>'environment'='SYNTHETIC_TEST'
        AND NEW."receipt"->>'approvalId'=NEW."approvalId" AND NEW."receipt"->>'approvalDigest'=NEW."approvalDigest"
        AND NEW."receipt"->>'refundReference'=NEW.reference AND NEW."receipt"->>'creditLedgerReference'=c.reference
        AND NEW."receipt"->>'amountPaise'=c."amountPaise"::text
        AND NEW."receipt"->>'currency'=p.currency AND NEW."receipt"->>'environment'='SYNTHETIC_TEST') THEN
        RAISE EXCEPTION 'Synthetic final refund requires exact approved payment and credit evidence';
    END IF;
    RETURN NEW;
END $$;

CREATE TRIGGER "CMFinalRefund_immutable" BEFORE INSERT OR UPDATE OR DELETE ON "CustomerMoneyFinalServiceRefund"
    FOR EACH ROW EXECUTE FUNCTION protect_synthetic_final_refund();
CREATE TRIGGER "CMFinalRefund_no_truncate" BEFORE TRUNCATE ON "CustomerMoneyFinalServiceRefund"
    FOR EACH STATEMENT EXECUTE FUNCTION protect_synthetic_final_refund();

CREATE FUNCTION require_synthetic_final_refund_evidence() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_catalog AS $$
BEGIN
    IF (NEW."sourceOperation"='final_service_payment_refund' OR (NEW.type='AUTHORIZED_REFUND' AND NEW."reversalOfId" IS NOT NULL))
       AND NOT EXISTS (SELECT 1 FROM "CustomerMoneyFinalServiceRefund" r WHERE r."creditLedgerEntryId"=NEW.id) THEN
        RAISE EXCEPTION 'Linked final refund ledger credit requires an immutable receipt';
    END IF;
    RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER "CMFinalRefund_requires_evidence" AFTER INSERT ON "CustomerMoneyLedgerEntry"
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION require_synthetic_final_refund_evidence();
