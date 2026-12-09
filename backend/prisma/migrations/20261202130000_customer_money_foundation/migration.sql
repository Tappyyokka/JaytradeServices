CREATE TYPE "CustomerMoneyTransactionType" AS ENUM (
    'VERIFIED_CREDIT',
    'REGISTRATION_PAYMENT',
    'SERVICE_BILL_PAYMENT',
    'AUTHORIZED_REFUND',
    'COMPENSATING_ADJUSTMENT'
);

CREATE TYPE "CustomerMoneyFundingClassification" AS ENUM (
    'VERIFIED_CUSTOMER_FUNDS'
);

CREATE TYPE "CustomerMoneyDirection" AS ENUM (
    'CREDIT',
    'DEBIT'
);

CREATE TABLE "CustomerMoneyAccount" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "balancePaise" BIGINT NOT NULL DEFAULT 0,
    "currency" VARCHAR(3) NOT NULL DEFAULT 'INR',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "CustomerMoneyAccount_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "CustomerMoneyAccount_balance_supported_range" CHECK ("balancePaise" >= 0 AND "balancePaise" <= 9007199254740991),
    CONSTRAINT "CustomerMoneyAccount_currency_inr" CHECK ("currency" = 'INR'),
    CONSTRAINT "CustomerMoneyAccount_id_userId_key" UNIQUE ("id", "userId"),
    CONSTRAINT "CustomerMoneyAccount_userId_key" UNIQUE ("userId"),
    CONSTRAINT "CustomerMoneyAccount_userId_fkey" FOREIGN KEY ("userId")
        REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE NO ACTION
);

CREATE TABLE "CustomerMoneyLedgerEntry" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "type" "CustomerMoneyTransactionType" NOT NULL,
    "fundingClassification" "CustomerMoneyFundingClassification" NOT NULL,
    "direction" "CustomerMoneyDirection" NOT NULL,
    "amountPaise" BIGINT NOT NULL,
    "sourceOperation" VARCHAR(50) NOT NULL,
    "sourceRecordId" VARCHAR(150) NOT NULL,
    "reference" VARCHAR(120) NOT NULL,
    "idempotencyKey" VARCHAR(120) NOT NULL,
    "actorUserId" TEXT,
    "reversalOfId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CustomerMoneyLedgerEntry_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "CustomerMoneyLedgerEntry_amount_supported_range" CHECK ("amountPaise" > 0 AND "amountPaise" <= 9007199254740991),
    CONSTRAINT "CustomerMoneyLedgerEntry_source_nonempty" CHECK (length(btrim("sourceOperation")) > 0 AND length(btrim("sourceRecordId")) > 0),
    CONSTRAINT "CustomerMoneyLedgerEntry_reference_nonempty" CHECK (length(btrim("reference")) > 0 AND length(btrim("idempotencyKey")) > 0),
    CONSTRAINT "CustomerMoneyLedgerEntry_funding_verified" CHECK ("fundingClassification" = 'VERIFIED_CUSTOMER_FUNDS'),
    CONSTRAINT "CustomerMoneyLedgerEntry_direction_matches_type" CHECK (
        ("type" = 'VERIFIED_CREDIT' AND "direction" = 'CREDIT') OR
        ("type" = 'REGISTRATION_PAYMENT' AND "direction" = 'DEBIT') OR
        ("type" = 'SERVICE_BILL_PAYMENT' AND "direction" = 'DEBIT') OR
        ("type" = 'AUTHORIZED_REFUND' AND "direction" = 'CREDIT') OR
        ("type" = 'COMPENSATING_ADJUSTMENT')
    ),
    CONSTRAINT "CustomerMoneyLedgerEntry_accountId_userId_fkey" FOREIGN KEY ("accountId", "userId")
        REFERENCES "CustomerMoneyAccount"("id", "userId") ON DELETE RESTRICT ON UPDATE NO ACTION,
    CONSTRAINT "CustomerMoneyLedgerEntry_actorUserId_fkey" FOREIGN KEY ("actorUserId")
        REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
    CONSTRAINT "CustomerMoneyLedgerEntry_reversalOfId_fkey" FOREIGN KEY ("reversalOfId")
        REFERENCES "CustomerMoneyLedgerEntry"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
    CONSTRAINT "CustomerMoneyLedgerEntry_reference_key" UNIQUE ("reference"),
    CONSTRAINT "CustomerMoneyLedgerEntry_idempotencyKey_key" UNIQUE ("idempotencyKey"),
    CONSTRAINT "CustomerMoneyLedgerEntry_reversalOfId_key" UNIQUE ("reversalOfId"),
    CONSTRAINT "CustomerMoneyLedgerEntry_sourceOperation_sourceRecordId_type_key"
        UNIQUE ("sourceOperation", "sourceRecordId", "type")
);

CREATE INDEX "CustomerMoneyLedgerEntry_accountId_createdAt_id_idx"
    ON "CustomerMoneyLedgerEntry"("accountId", "createdAt", "id");
CREATE INDEX "CustomerMoneyLedgerEntry_userId_createdAt_id_idx"
    ON "CustomerMoneyLedgerEntry"("userId", "createdAt", "id");
