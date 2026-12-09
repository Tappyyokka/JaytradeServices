ALTER TABLE "Application"
    ADD COLUMN "submissionToken" UUID,
    ADD COLUMN "submissionDigest" CHAR(64);

CREATE UNIQUE INDEX "Application_submissionToken_key"
    ON "Application"("submissionToken");

CREATE TABLE "ApplicationDocument" (
    "id" UUID NOT NULL,
    "applicationId" VARCHAR(100) NOT NULL,
    "storageKey" VARCHAR(36) NOT NULL,
    "originalFilename" VARCHAR(255) NOT NULL,
    "verifiedMimeType" VARCHAR(100) NOT NULL,
    "fileSize" BIGINT NOT NULL,
    "uploadedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "securityStatus" VARCHAR(24) NOT NULL DEFAULT 'QUARANTINED',

    CONSTRAINT "ApplicationDocument_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ApplicationDocument_applicationId_fkey"
        FOREIGN KEY ("applicationId") REFERENCES "Application"("applicationId")
        ON DELETE CASCADE ON UPDATE NO ACTION
);

CREATE UNIQUE INDEX "ApplicationDocument_storageKey_key"
    ON "ApplicationDocument"("storageKey");
CREATE INDEX "ApplicationDocument_applicationId_uploadedAt_idx"
    ON "ApplicationDocument"("applicationId", "uploadedAt");

CREATE TABLE "ApplicationDocumentAudit" (
    "id" UUID NOT NULL,
    "applicationId" VARCHAR(100),
    "documentId" UUID,
    "actorUserId" TEXT,
    "actorType" VARCHAR(32) NOT NULL,
    "action" VARCHAR(48) NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ApplicationDocumentAudit_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ApplicationDocumentAudit_applicationId_createdAt_idx"
    ON "ApplicationDocumentAudit"("applicationId", "createdAt");
CREATE INDEX "ApplicationDocumentAudit_documentId_createdAt_idx"
    ON "ApplicationDocumentAudit"("documentId", "createdAt");
