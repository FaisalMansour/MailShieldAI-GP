-- Analysis accuracy (Part C2): Gmail system labels and verified trust signals.
ALTER TABLE "StoredEmail" ADD COLUMN "gmailLabels" JSONB NOT NULL DEFAULT '[]';

ALTER TABLE "AnalysisReport" ADD COLUMN "trustSignals" JSONB NOT NULL DEFAULT '[]';
