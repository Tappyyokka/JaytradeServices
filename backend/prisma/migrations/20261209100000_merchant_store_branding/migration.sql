CREATE TABLE "MerchantStoreBranding" (
    "userId" TEXT NOT NULL,
    "logo" TEXT,
    "banner" TEXT,
    CONSTRAINT "MerchantStoreBranding_pkey" PRIMARY KEY ("userId")
);
ALTER TABLE "MerchantStoreBranding" ADD CONSTRAINT "MerchantStoreBranding_userId_fkey" FOREIGN KEY ("userId") REFERENCES "MerchantRegistration"("userId") ON DELETE CASCADE ON UPDATE CASCADE;
