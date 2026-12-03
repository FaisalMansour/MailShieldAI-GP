-- When the add-on last removed its own Google grant on Turn off. Lets the
-- add-on tell a fresh Turn off press from Google repeating it after consent.
ALTER TABLE "User" ADD COLUMN "addonRevokedAt" TIMESTAMP(3);
