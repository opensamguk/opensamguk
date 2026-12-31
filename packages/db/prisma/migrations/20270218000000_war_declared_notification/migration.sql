-- INT-32: 디스코드 알림이 선전포고와 급습도 받는다. 종류는 packages/shared/src/notifications.ts와 같아야 한다.
ALTER TABLE "NotificationOutbox"
  DROP CONSTRAINT "NotificationOutbox_event_check",
  ADD CONSTRAINT "NotificationOutbox_event_check" CHECK ("event" IN ('turn.failed','attacked','war.declared','diplomacy.offer','turns.low','turns.ended','troops.lost','message.private','nation.destroyed','world.opened','date.reached'));
