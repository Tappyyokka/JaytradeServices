-- S6.2: additive private shopping intent tables; no financial changes.
BEGIN;
CREATE TABLE "MarketplaceCartItem" (
  "userId" TEXT NOT NULL,
  "productId" TEXT NOT NULL,
  "variantKey" TEXT NOT NULL DEFAULT '',
  "quantity" INTEGER NOT NULL,
  CONSTRAINT "MarketplaceCartItem_pkey" PRIMARY KEY ("userId", "productId", "variantKey"),
  CONSTRAINT "MarketplaceCartItem_quantity_check" CHECK ("quantity" BETWEEN 1 AND 100),
  CONSTRAINT "MarketplaceCartItem_variant_check" CHECK (length("variantKey") <= 140),
  CONSTRAINT "MarketplaceCartItem_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "MarketplaceCartItem_productId_fkey" FOREIGN KEY ("productId") REFERENCES "MarketplaceProduct"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "MarketplaceCartItem_productId_idx" ON "MarketplaceCartItem"("productId");
CREATE TABLE "ResaleShoppingState" (
  "userId" TEXT NOT NULL,
  "listingId" TEXT NOT NULL,
  "saved" BOOLEAN NOT NULL DEFAULT false,
  "inCart" BOOLEAN NOT NULL DEFAULT false,
  CONSTRAINT "ResaleShoppingState_pkey" PRIMARY KEY ("userId", "listingId"),
  CONSTRAINT "ResaleShoppingState_nonempty_check" CHECK ("saved" OR "inCart"),
  CONSTRAINT "ResaleShoppingState_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ResaleShoppingState_listingId_fkey" FOREIGN KEY ("listingId") REFERENCES "ResaleListing"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "ResaleShoppingState_listingId_idx" ON "ResaleShoppingState"("listingId");
COMMIT;
