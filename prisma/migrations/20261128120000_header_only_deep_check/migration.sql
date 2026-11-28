-- Header-only Gmail monitoring and consent-based deep checks.
ALTER TABLE "StoredEmail" ADD COLUMN "contentScope" TEXT NOT NULL DEFAULT 'FULL';

ALTER TABLE "AnalysisReport"
  ADD COLUMN "analysisScope" TEXT NOT NULL DEFAULT 'FULL',
  ADD COLUMN "deepCheckConsentAt" TIMESTAMP(3);
