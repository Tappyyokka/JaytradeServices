-- Additive S6 catalogue only. No existing financial tables are modified.
CREATE TYPE "ResaleListingStatus" AS ENUM ('DRAFT','PENDING_APPROVAL','REJECTED','PUBLISHED','SOLD','ARCHIVED');
CREATE TABLE "ResaleListing" (
  "id" TEXT NOT NULL,
  "sellerId" TEXT NOT NULL,
  "name" VARCHAR(100) NOT NULL,
  "category" VARCHAR(40) NOT NULL,
  "brand" VARCHAR(60) NOT NULL,
  "condition" VARCHAR(30) NOT NULL,
  "pricePaise" BIGINT NOT NULL,
  "location" VARCHAR(100) NOT NULL,
  "description" VARCHAR(1500) NOT NULL,
  "negotiable" BOOLEAN NOT NULL DEFAULT false,
  "status" "ResaleListingStatus" NOT NULL DEFAULT 'DRAFT',
  "version" INTEGER NOT NULL DEFAULT 1,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "publishedAt" TIMESTAMP(3),
  CONSTRAINT "ResaleListing_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ResaleListing_price_check" CHECK ("pricePaise" BETWEEN 100 AND 1000000000 AND "pricePaise" % 100 = 0),
  CONSTRAINT "ResaleListing_version_check" CHECK ("version" > 0),
  CONSTRAINT "ResaleListing_publish_check" CHECK ("status" <> 'PUBLISHED' OR "publishedAt" IS NOT NULL),
  CONSTRAINT "ResaleListing_category_check" CHECK ("category" IN ('Electronics','Fashion','Home & Living','Accessories','Sports','Musical Instruments','Books','Other')),
  CONSTRAINT "ResaleListing_condition_check" CHECK ("condition" IN ('Like New','Excellent','Good','Fair','Needs Repair')),
  CONSTRAINT "ResaleListing_sellerId_fkey" FOREIGN KEY ("sellerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "ResaleListing_sellerId_status_updatedAt_idx" ON "ResaleListing"("sellerId","status","updatedAt");
CREATE INDEX "ResaleListing_status_publishedAt_id_idx" ON "ResaleListing"("status","publishedAt","id");
CREATE TABLE "ResaleListingImage" (
  "id" TEXT NOT NULL,
  "listingId" TEXT NOT NULL,
  "position" INTEGER NOT NULL,
  "mimeType" VARCHAR(20) NOT NULL,
  "content" BYTEA NOT NULL,
  "size" INTEGER NOT NULL,
  "sha256" VARCHAR(64) NOT NULL,
  CONSTRAINT "ResaleListingImage_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ResaleListingImage_position_check" CHECK ("position" BETWEEN 0 AND 4),
  CONSTRAINT "ResaleListingImage_content_check" CHECK ("mimeType" IN ('image/jpeg','image/png') AND "size" BETWEEN 1 AND 3145728 AND octet_length("content") = "size" AND "sha256" ~ '^[a-f0-9]{64}$'),
  CONSTRAINT "ResaleListingImage_listingId_fkey" FOREIGN KEY ("listingId") REFERENCES "ResaleListing"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "ResaleListingImage_listingId_position_key" ON "ResaleListingImage"("listingId","position");
CREATE TABLE "ResaleModerationEvent" (
  "id" TEXT NOT NULL,
  "listingId" TEXT NOT NULL,
  "actorId" TEXT NOT NULL,
  "action" VARCHAR(20) NOT NULL,
  "reason" VARCHAR(1000) NOT NULL,
  "version" INTEGER NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ResaleModerationEvent_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ResaleModerationEvent_action_check" CHECK ("version" > 0 AND "action" IN ('CREATE','EDIT','SUBMIT','APPROVE','REJECT','ARCHIVE','SOLD')),
  CONSTRAINT "ResaleModerationEvent_listingId_fkey" FOREIGN KEY ("listingId") REFERENCES "ResaleListing"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "ResaleModerationEvent_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "ResaleModerationEvent_listingId_version_key" ON "ResaleModerationEvent"("listingId","version");
