import { z } from 'zod';

/** 디스코드와 브라우저 알림이 함께 쓰는 종류와 화면 이름이다. 차례는 화면 차례다. */
export const notificationEventNames = {
  'turn.failed': '예턴 실패',
  attacked: '공격받음',
  'war.declared': '선전포고와 급습',
  'diplomacy.offer': '외교 제안',
  'turns.low': '예턴 3칸 이하',
  'turns.ended': '예턴 끝남',
  'troops.lost': '병력 전멸',
  'message.private': '개인 서신',
  'nation.destroyed': '국가 멸망',
  'world.opened': '새 월드 열림',
  'date.reached': '정한 연월 도달',
} as const;
export type NotificationEvent = keyof typeof notificationEventNames;
export const notificationEvents = Object.keys(notificationEventNames) as [NotificationEvent, ...NotificationEvent[]];
export const notificationPayloadSchema = z.strictObject({
  worldId: z.uuid(),
  worldName: z.string().min(1).max(200),
  year: z.number().int().safe(),
  month: z.number().int().min(1).max(12),
  text: z.string().min(1).max(600),
});
export type NotificationPayload = z.infer<typeof notificationPayloadSchema>;
