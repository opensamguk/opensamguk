-- INT-32: 브라우저 알림(웹 푸시). 계정마다 받을 종류를 하나 두고, 브라우저마다 구독을 하나 둔다.
CREATE TABLE "WebPushPreference" (
    "userId" TEXT NOT NULL,
    "events" TEXT[],
    CONSTRAINT "WebPushPreference_pkey" PRIMARY KEY ("userId")
);
CREATE TABLE "WebPushSubscription" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "endpoint" TEXT NOT NULL,
    "p256dh" TEXT NOT NULL,
    "auth" TEXT NOT NULL,
    "expiresAt" TIMESTAMPTZ(3),
    "disabledAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "WebPushSubscription_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "WebPushSubscription_endpoint_check" CHECK ("endpoint" LIKE 'https://%' AND char_length("endpoint") <= 2048)
);
CREATE UNIQUE INDEX "WebPushSubscription_endpoint_key" ON "WebPushSubscription"("endpoint");
CREATE INDEX "WebPushSubscription_userId_idx" ON "WebPushSubscription"("userId");
CREATE TABLE "WebPushDelivery" (
    "id" TEXT NOT NULL,
    "subscriptionId" TEXT NOT NULL,
    "event" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "dedupeKey" TEXT NOT NULL,
    "status" "NotificationOutboxStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "claimId" TEXT,
    "claimedAt" TIMESTAMPTZ(3),
    "resultCode" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "WebPushDelivery_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "WebPushDelivery_subscriptionId_dedupeKey_key" ON "WebPushDelivery"("subscriptionId", "dedupeKey");
CREATE INDEX "WebPushDelivery_status_nextAttemptAt_createdAt_id_idx"
    ON "WebPushDelivery"("status", "nextAttemptAt", "createdAt", "id");
-- 정한 연월에 닿으면 한 번 알리고 행을 지운다.
CREATE TABLE "NotificationDate" (
    "userId" TEXT NOT NULL,
    "worldId" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "month" INTEGER NOT NULL,
    CONSTRAINT "NotificationDate_pkey" PRIMARY KEY ("userId", "worldId"),
    CONSTRAINT "NotificationDate_month_check" CHECK ("month" BETWEEN 1 AND 12)
);
CREATE INDEX "NotificationDate_worldId_year_month_idx" ON "NotificationDate"("worldId", "year", "month");
ALTER TABLE "WebPushPreference" ADD CONSTRAINT "WebPushPreference_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WebPushSubscription" ADD CONSTRAINT "WebPushSubscription_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WebPushDelivery" ADD CONSTRAINT "WebPushDelivery_subscriptionId_fkey"
    FOREIGN KEY ("subscriptionId") REFERENCES "WebPushSubscription"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "NotificationDate" ADD CONSTRAINT "NotificationDate_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "NotificationDate" ADD CONSTRAINT "NotificationDate_worldId_fkey"
    FOREIGN KEY ("worldId") REFERENCES "World"("id") ON DELETE CASCADE ON UPDATE CASCADE;
