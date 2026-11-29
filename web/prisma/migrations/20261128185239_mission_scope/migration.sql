-- AlterTable
ALTER TABLE "KnowledgeChunk" ADD COLUMN     "residents" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- AlterTable
ALTER TABLE "SourcePage" ADD COLUMN     "residents" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- AlterTable
ALTER TABLE "VisaPolicy" ADD COLUMN     "missions" JSONB;
