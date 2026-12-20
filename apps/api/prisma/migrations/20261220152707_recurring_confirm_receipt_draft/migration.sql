-- CreateEnum
CREATE TYPE "FinanceRecurringPendingStatus" AS ENUM ('PENDING', 'CONFIRMED', 'SKIPPED');

-- AlterTable
ALTER TABLE "FinanceRecurringTransaction" ADD COLUMN     "requireConfirm" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "FinanceRecurringPending" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "recurringId" TEXT NOT NULL,
    "spaceId" TEXT NOT NULL,
    "dueDate" TIMESTAMP(3) NOT NULL,
    "status" "FinanceRecurringPendingStatus" NOT NULL DEFAULT 'PENDING',
    "lastAskedDate" TEXT,
    "awaitingAmountAt" TIMESTAMP(3),
    "resolvedAt" TIMESTAMP(3),
    "transactionId" TEXT,

    CONSTRAINT "FinanceRecurringPending_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FinanceReceiptDraft" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "userId" TEXT NOT NULL,
    "spaceId" TEXT NOT NULL,
    "amount" DOUBLE PRECISION NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "categoryId" TEXT,
    "note" TEXT,
    "usedAt" TIMESTAMP(3),

    CONSTRAINT "FinanceReceiptDraft_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FinanceRecurringPending_spaceId_status_idx" ON "FinanceRecurringPending"("spaceId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "FinanceRecurringPending_recurringId_dueDate_key" ON "FinanceRecurringPending"("recurringId", "dueDate");

-- CreateIndex
CREATE INDEX "FinanceReceiptDraft_userId_createdAt_idx" ON "FinanceReceiptDraft"("userId", "createdAt");

-- AddForeignKey
ALTER TABLE "FinanceRecurringPending" ADD CONSTRAINT "FinanceRecurringPending_recurringId_fkey" FOREIGN KEY ("recurringId") REFERENCES "FinanceRecurringTransaction"("id") ON DELETE CASCADE ON UPDATE CASCADE;
