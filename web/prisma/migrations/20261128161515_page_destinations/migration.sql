-- AlterTable
ALTER TABLE "SourcePage" ADD COLUMN     "destinations" TEXT[] DEFAULT ARRAY[]::TEXT[];
