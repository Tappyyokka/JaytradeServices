ALTER TABLE "CustomerMoneyRegistrationConfirmationOutbox"
    ADD COLUMN "decisionEvidence" JSONB,
    ADD COLUMN "decisionRecordedAt" TIMESTAMPTZ(6),
    ADD CONSTRAINT "CMRegOutbox_decision_evidence_check"
        CHECK (("status" IN ('DELIVERED', 'CLOSED')) =
               ("decisionEvidence" IS NOT NULL AND "decisionRecordedAt" IS NOT NULL)),
    ADD CONSTRAINT "CMRegOutbox_decision_object_check"
        CHECK ("decisionEvidence" IS NULL OR jsonb_typeof("decisionEvidence") = 'object'),
    ADD CONSTRAINT "CMRegOutbox_claim_state_check"
        CHECK (("status" = 'CLAIMED') = ("leaseId" IS NOT NULL AND "leaseExpiresAt" IS NOT NULL)),
    ADD CONSTRAINT "CMRegOutbox_failure_state_check"
        CHECK (("status" IN ('RETRYABLE', 'MANUAL_REVIEW')) = ("failureClass" IS NOT NULL));

CREATE FUNCTION "CMRegOutbox_delivery_evidence_immutable"() RETURNS trigger AS $$
BEGIN
  IF OLD."decisionEvidence" IS NOT NULL AND
     (NEW."decisionEvidence" IS DISTINCT FROM OLD."decisionEvidence" OR
      NEW."decisionRecordedAt" IS DISTINCT FROM OLD."decisionRecordedAt") THEN
    RAISE EXCEPTION 'Customer Money confirmation decision evidence is immutable.' USING ERRCODE = '55000';
  END IF;
  IF OLD."status" IN ('DELIVERED', 'CLOSED') AND NEW."status" IS DISTINCT FROM OLD."status" THEN
    RAISE EXCEPTION 'Customer Money terminal delivery decisions cannot be changed.' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "CMRegOutbox_delivery_evidence_immutable"
BEFORE UPDATE ON "CustomerMoneyRegistrationConfirmationOutbox"
FOR EACH ROW EXECUTE FUNCTION "CMRegOutbox_delivery_evidence_immutable"();
