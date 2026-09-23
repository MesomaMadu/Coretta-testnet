-- Apply only to the approved isolated local coretta_test database.
-- Additive only. No changes to the six held RLS tables.
ALTER TABLE "PaymentRequest"
  ADD COLUMN "payerId" TEXT,
  ADD COLUMN "operationId" TEXT,
  ADD COLUMN "providerRef" TEXT,
  ADD COLUMN "txHash" TEXT,
  ADD COLUMN "paidAt" TIMESTAMP(3);
CREATE UNIQUE INDEX "PaymentRequest_operationId_key" ON "PaymentRequest"("operationId");
