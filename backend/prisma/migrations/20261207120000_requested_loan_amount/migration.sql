ALTER TABLE "Application"
    ADD COLUMN "requestedLoanAmountPaise" BIGINT;

ALTER TABLE "Application"
    ADD CONSTRAINT "Application_requestedLoanAmountPaise_range_check"
    CHECK (
        "requestedLoanAmountPaise" IS NULL
        OR "requestedLoanAmountPaise" BETWEEN 100 AND 10000000000
    );
