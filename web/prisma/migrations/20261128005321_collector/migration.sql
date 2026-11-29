-- AlterTable
ALTER TABLE "VisaPolicy" ADD COLUMN     "applyFrom" JSONB;

-- AlterTable
ALTER TABLE "VisaRule" ADD COLUMN     "alternatives" JSONB NOT NULL DEFAULT '[]';

-- CreateTable
CREATE TABLE "SourcePage" (
    "id" SERIAL NOT NULL,
    "policyId" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "title" TEXT NOT NULL DEFAULT '',
    "publisher" TEXT NOT NULL DEFAULT '',
    "official" BOOLEAN NOT NULL DEFAULT true,
    "status" TEXT NOT NULL,
    "fetchedVia" TEXT NOT NULL DEFAULT '',
    "httpStatus" INTEGER,
    "error" TEXT NOT NULL DEFAULT '',
    "text" TEXT NOT NULL DEFAULT '',
    "contentHash" TEXT NOT NULL DEFAULT '',
    "fetchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "changedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "extractedHash" TEXT NOT NULL DEFAULT '',
    "indexedHash" TEXT NOT NULL DEFAULT '',
    "facts" JSONB,

    CONSTRAINT "SourcePage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "KnowledgeChunk" (
    "id" SERIAL NOT NULL,
    "pageId" INTEGER NOT NULL,
    "policyId" TEXT NOT NULL,
    "destinations" TEXT[],
    "topic" TEXT NOT NULL,
    "heading" TEXT NOT NULL DEFAULT '',
    "text" TEXT NOT NULL,
    "embedding" DOUBLE PRECISION[],
    "embeddingModel" TEXT NOT NULL DEFAULT '',

    CONSTRAINT "KnowledgeChunk_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SourcePage_policyId_url_key" ON "SourcePage"("policyId", "url");

-- CreateIndex
CREATE INDEX "KnowledgeChunk_policyId_idx" ON "KnowledgeChunk"("policyId");

-- AddForeignKey
ALTER TABLE "KnowledgeChunk" ADD CONSTRAINT "KnowledgeChunk_pageId_fkey" FOREIGN KEY ("pageId") REFERENCES "SourcePage"("id") ON DELETE CASCADE ON UPDATE CASCADE;
