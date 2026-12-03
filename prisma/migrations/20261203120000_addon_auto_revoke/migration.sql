-- Gmail add-on (Task B8): "Turn off after each check", on by default.
ALTER TABLE "User" ADD COLUMN "addonAutoRevoke" BOOLEAN NOT NULL DEFAULT true;
