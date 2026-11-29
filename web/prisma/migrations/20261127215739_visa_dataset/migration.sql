-- CreateTable
CREATE TABLE "VisaPolicy" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "destinations" TEXT[],
    "checkedAt" TIMESTAMP(3) NOT NULL,
    "confidence" TEXT NOT NULL,
    "visa" JSONB NOT NULL,
    "sources" JSONB NOT NULL,
    "caveats" TEXT[],
    "importedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VisaPolicy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VisaRule" (
    "id" SERIAL NOT NULL,
    "policyId" TEXT NOT NULL,
    "destination" TEXT NOT NULL,
    "nationality" TEXT NOT NULL,
    "requirement" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "maxStayDays" INTEGER NOT NULL,
    "stayRule" TEXT NOT NULL,
    "feeUsd" DOUBLE PRECISION NOT NULL,
    "processingDays" INTEGER NOT NULL,
    "applyUrl" TEXT NOT NULL,
    "conditions" TEXT NOT NULL,
    "sourceIds" TEXT[],

    CONSTRAINT "VisaRule_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "VisaRule_nationality_idx" ON "VisaRule"("nationality");

-- CreateIndex
CREATE UNIQUE INDEX "VisaRule_destination_nationality_key" ON "VisaRule"("destination", "nationality");

-- AddForeignKey
ALTER TABLE "VisaRule" ADD CONSTRAINT "VisaRule_policyId_fkey" FOREIGN KEY ("policyId") REFERENCES "VisaPolicy"("id") ON DELETE CASCADE ON UPDATE CASCADE;
