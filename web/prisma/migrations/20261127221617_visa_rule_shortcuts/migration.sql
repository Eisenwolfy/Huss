-- AlterTable
ALTER TABLE "VisaRule" ADD COLUMN     "feeKnown" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "shortcut" TEXT NOT NULL DEFAULT '';
