CREATE TABLE "MerchantRegistration" (
    "userId" TEXT NOT NULL,
    "username" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "businessName" TEXT NOT NULL,
    "contactEmail" TEXT NOT NULL,
    "contactPhone" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "version" INTEGER NOT NULL DEFAULT 1,
    "reviewReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "MerchantRegistration_pkey" PRIMARY KEY ("userId")
);
CREATE UNIQUE INDEX "MerchantRegistration_username_key" ON "MerchantRegistration"("username");
CREATE INDEX "MerchantRegistration_status_userId_idx" ON "MerchantRegistration"("status", "userId");
ALTER TABLE "MerchantRegistration" ADD CONSTRAINT "MerchantRegistration_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
