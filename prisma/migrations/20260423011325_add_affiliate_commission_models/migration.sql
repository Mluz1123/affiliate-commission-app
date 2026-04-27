-- CreateTable
CREATE TABLE "Affiliate" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shop" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT,
    "commissionRate" REAL NOT NULL DEFAULT 5.0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "ReferralSale" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shop" TEXT NOT NULL,
    "affiliateId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "orderTotal" REAL NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "affiliateCommission" REAL NOT NULL,
    "appServiceFee" REAL NOT NULL,
    "usageRecordId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "idempotencyKey" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "ReferralSale_affiliateId_fkey" FOREIGN KEY ("affiliateId") REFERENCES "Affiliate" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "BillingSubscription" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shop" TEXT NOT NULL,
    "subscriptionId" TEXT NOT NULL,
    "subscriptionLineItemId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'active',
    "cappedAmount" REAL NOT NULL DEFAULT 100.0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "EventLog" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shop" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "payload" TEXT NOT NULL,
    "processedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "idempotencyKey" TEXT
);

-- CreateIndex
CREATE INDEX "Affiliate_shop_idx" ON "Affiliate"("shop");

-- CreateIndex
CREATE INDEX "Affiliate_shop_isActive_idx" ON "Affiliate"("shop", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "Affiliate_shop_code_key" ON "Affiliate"("shop", "code");

-- CreateIndex
CREATE UNIQUE INDEX "ReferralSale_idempotencyKey_key" ON "ReferralSale"("idempotencyKey");

-- CreateIndex
CREATE INDEX "ReferralSale_shop_idx" ON "ReferralSale"("shop");

-- CreateIndex
CREATE INDEX "ReferralSale_shop_affiliateId_idx" ON "ReferralSale"("shop", "affiliateId");

-- CreateIndex
CREATE INDEX "ReferralSale_status_idx" ON "ReferralSale"("status");

-- CreateIndex
CREATE UNIQUE INDEX "ReferralSale_shop_orderId_key" ON "ReferralSale"("shop", "orderId");

-- CreateIndex
CREATE UNIQUE INDEX "BillingSubscription_shop_key" ON "BillingSubscription"("shop");

-- CreateIndex
CREATE INDEX "BillingSubscription_shop_idx" ON "BillingSubscription"("shop");

-- CreateIndex
CREATE INDEX "EventLog_shop_eventType_idx" ON "EventLog"("shop", "eventType");

-- CreateIndex
CREATE INDEX "EventLog_idempotencyKey_idx" ON "EventLog"("idempotencyKey");
