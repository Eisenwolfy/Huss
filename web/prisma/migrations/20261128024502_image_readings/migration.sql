-- CreateTable
CREATE TABLE "ImageReading" (
    "hash" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "text" TEXT,
    "readAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ImageReading_pkey" PRIMARY KEY ("hash","model")
);
