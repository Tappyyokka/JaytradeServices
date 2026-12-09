CREATE TABLE "CustomerMoneyRegistrationRecovery" (
    "outboxId" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL CHECK ("attempts" >= 1),
    "nextAttemptAt" TIMESTAMPTZ(6) NOT NULL,
    "failureClass" VARCHAR(48),
    "manualReview" BOOLEAN NOT NULL DEFAULT false,
    PRIMARY KEY ("outboxId"),
    FOREIGN KEY ("outboxId") REFERENCES "CustomerMoneyRegistrationConfirmationOutbox"("id")
        ON DELETE CASCADE ON UPDATE NO ACTION
);
