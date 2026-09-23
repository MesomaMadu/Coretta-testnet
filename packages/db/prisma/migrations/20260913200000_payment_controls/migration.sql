BEGIN;
ALTER TABLE "BridgeOperation" ADD COLUMN "quoteToken" TEXT;
CREATE TABLE "GuardPolicy" (
  "userId" TEXT PRIMARY KEY, "frozen" BOOLEAN NOT NULL DEFAULT false,
  "dailyUsdcMicro" BIGINT NOT NULL DEFAULT 500000000, "dailyEurcMicro" BIGINT NOT NULL DEFAULT 500000000,
  "perPaymentMicro" BIGINT NOT NULL DEFAULT 100000000, "dailyPaymentCount" INTEGER NOT NULL DEFAULT 50,
  "trustedOnly" BOOLEAN NOT NULL DEFAULT false, "trustedRecipients" JSONB NOT NULL DEFAULT '[]',
  "version" INTEGER NOT NULL DEFAULT 1, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "GuardPolicy_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE TABLE "PaymentOperation" (
  "id" TEXT PRIMARY KEY, "userId" TEXT NOT NULL, "idempotencyKey" TEXT NOT NULL,
  "requestHash" TEXT NOT NULL, "kind" TEXT NOT NULL, "asset" TEXT NOT NULL, "amountMicro" BIGINT NOT NULL,
  "requestJson" JSONB NOT NULL, "status" TEXT NOT NULL DEFAULT 'RESERVED', "providerRef" TEXT,
  "txHash" TEXT, "resultJson" JSONB, "failureCode" TEXT, "leaseOwner" TEXT, "leaseUntil" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PaymentOperation_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE TABLE "PaymentStep" (
  "id" TEXT PRIMARY KEY, "operationId" TEXT NOT NULL, "position" INTEGER NOT NULL,
  "kind" TEXT NOT NULL, "status" TEXT NOT NULL DEFAULT 'QUEUED', "providerRef" TEXT, "txHash" TEXT,
  "resultJson" JSONB, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PaymentStep_operationId_fkey" FOREIGN KEY ("operationId") REFERENCES "PaymentOperation"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE TABLE "ReceiveProfile" (
  "userId" TEXT PRIMARY KEY, "payId" TEXT NOT NULL, "chain" TEXT NOT NULL DEFAULT 'Arc_Testnet',
  "asset" TEXT NOT NULL DEFAULT 'USDC', "version" INTEGER NOT NULL DEFAULT 1,
  "enabled" BOOLEAN NOT NULL DEFAULT true, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ReceiveProfile_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE TABLE "PaymentRequest" (
  "id" TEXT PRIMARY KEY, "userId" TEXT NOT NULL, "tokenHash" TEXT NOT NULL, "profileVersion" INTEGER NOT NULL,
  "chain" TEXT NOT NULL, "asset" TEXT NOT NULL, "amountMicro" BIGINT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'OPEN', "payerId" TEXT, "operationId" TEXT, "providerRef" TEXT,
  "txHash" TEXT, "paidAt" TIMESTAMP(3), "expiresAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PaymentRequest_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "PaymentOperation_userId_createdAt_asset_idx" ON "PaymentOperation"("userId", "createdAt", "asset");
CREATE INDEX "PaymentOperation_status_leaseUntil_idx" ON "PaymentOperation"("status", "leaseUntil");
CREATE UNIQUE INDEX "PaymentOperation_userId_idempotencyKey_key" ON "PaymentOperation"("userId", "idempotencyKey");
CREATE UNIQUE INDEX "PaymentStep_operationId_position_key" ON "PaymentStep"("operationId", "position");
CREATE UNIQUE INDEX "ReceiveProfile_payId_key" ON "ReceiveProfile"("payId");
CREATE UNIQUE INDEX "PaymentRequest_tokenHash_key" ON "PaymentRequest"("tokenHash");
CREATE UNIQUE INDEX "PaymentRequest_operationId_key" ON "PaymentRequest"("operationId");
CREATE INDEX "PaymentRequest_userId_status_expiresAt_idx" ON "PaymentRequest"("userId", "status", "expiresAt");
ALTER TABLE "GuardPolicy" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PaymentOperation" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PaymentStep" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ReceiveProfile" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PaymentRequest" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "GuardPolicy", "PaymentOperation", "PaymentStep", "ReceiveProfile", "PaymentRequest" FROM anon, authenticated;
COMMIT;
