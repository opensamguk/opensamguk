-- INT-32: 디스코드 알림이 새로 생긴 종류도 받는다. 종류는 packages/shared/src/notifications.ts와 같아야 한다.
ALTER TABLE "NotificationOutbox"
  DROP CONSTRAINT "NotificationOutbox_event_check",
  ADD CONSTRAINT "NotificationOutbox_event_check" CHECK ("event" IN ('turn.failed','attacked','diplomacy.offer','turns.low','turns.ended','troops.lost','message.private','nation.destroyed','world.opened','date.reached'));

-- 설문 내용을 고칠 때마다 1씩 오른다. 투표할 때 본 값과 다르면 받지 않는다.
ALTER TABLE "Survey" ADD COLUMN "revision" INTEGER NOT NULL DEFAULT 1;

-- 같은 계정이 초상을 새로 올릴 때마다 1씩 오른다. 관리자가 본 그림과 지우는 그림이 같은지 대조한다.
ALTER TABLE "AccountPortrait" ADD COLUMN "revision" INTEGER NOT NULL DEFAULT 1;

-- 브라우저 구독은 등록한 로그인에 묶인다. 로그아웃하면 함께 지워진다. 로그인을 알 수 없는 구독은 지우고 다시 등록받는다.
DELETE FROM "WebPushSubscription";
ALTER TABLE "WebPushSubscription" ADD COLUMN "sessionId" TEXT NOT NULL;
ALTER TABLE "WebPushSubscription" ADD CONSTRAINT "WebPushSubscription_sessionId_fkey"
    FOREIGN KEY ("sessionId") REFERENCES "Session"("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE INDEX "WebPushSubscription_sessionId_idx" ON "WebPushSubscription"("sessionId");

-- 한 입력에 딸린 마지막 줄 번호를 찾는다.
CREATE INDEX "GeneralLog_worldId_sequence_ordinal_idx" ON "GeneralLog"("worldId", "sequence", "ordinal");
