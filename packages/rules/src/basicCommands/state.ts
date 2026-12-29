import { z } from 'zod';
import { TICKS_PER_MONTH } from '../clock/constants';
import type { CommandResult, Failure } from '../commands/types';
import { diplomaticAidMonths } from '../diplomacy/cooldown';
import type { WorldState, WorldView } from '../model/world';

export const BASIC_COMMANDS_FEATURE = 'turn-commands-v1';
export const basicCommandsConfigSchema = z.strictObject({ version: z.literal(1), enabled: z.boolean() });

const count = z.number().int().min(0).max(2_147_483_647);
const idKey = z
  .string()
  .regex(/^[1-9]\d*$/)
  .refine((key) => Number.isSafeInteger(Number(key)));
const trait = z.string().min(1).max(20);
const traitSlotSchema = z.strictObject({
  // 전에 가졌던 특기. 지금 특기는 장수 행에 있다.
  used: z.array(trait),
  // 다음 특기를 얻는 나이. 비어 있으면 시작 나이로 계산한다.
  nextAge: count.nullable(),
  // 이 달부터 다시 초기화할 수 있다.
  resetFrom: count,
});
/** `nation`을 끄면 나머지도 하지 않는다. */
export const nationDelegationSchema = z.strictObject({
  nation: z.boolean(),
  war: z.boolean(),
  promotion: z.boolean(),
  finance: z.boolean(),
  capital: z.boolean(),
});
export type NationDelegation = z.infer<typeof nationDelegationSchema>;
const generalSchema = z.strictObject({
  domestic: traitSlotSchema.optional(),
  war: traitSlotSchema.optional(),
  // 두 턴에 걸친 장수 명령의 첫 턴 기록. 다른 명령이 성공하면 지운다.
  prepare: z.strictObject({ commandKey: z.string().min(1) }).optional(),
  // 턴 명령이 만든 장수. 인재탐색의 발견 확률과 평균 숙련을 셀 때 가른다.
  origin: z.enum(['scout', 'volunteer']).optional(),
  // 재야가 된 뒤 이 달부터 임관하거나 건국할 수 있다.
  joinFrom: count.optional(),
  // 스스로 나라를 떠났거나 쫓겨난 횟수. 다시 떠날 때 경험과 공헌이 그만큼 더 줄어든다.
  betrayals: count.max(9).optional(),
  // 마지막 등용 제안을 보낸 장수. 수락하면 이 장수도 보상을 받는다.
  invitedBy: z.number().int().positive().optional(),
  // 전에 떠난 나라. 무작위 임관이 피한다.
  formerNations: z.array(z.number().int().positive()).optional(),
  // 군주가 자리를 비웠을 때 맡길 일. 없으면 기본값이다.
  delegation: nationDelegationSchema.optional(),
});
const nationSchema = z.strictObject({
  // 이 달까지 외교 제한이 남아 원조와 초토화를 못 한다.
  diplomacyFrom: count.optional(),
  // 건국하면서 얻은 국기 변경 1회. 쓰면 지운다.
  founded: z.literal(true).optional(),
  // 황제국이 되어 얻은 국호, 국기 변경 1회를 이미 썼다.
  renamed: z.literal(true).optional(),
  recolored: z.literal(true).optional(),
  // 이번 분기에 추방 권한을 쓴 직책.
  expelled: z.strictObject({ quarter: count, levels: z.array(z.number().int().min(5).max(12)) }).optional(),
  // 원조를 준 나라마다 받은 양, 불가침으로 갚은 양, 마지막 제의의 응답 기한, 거절당한 표시.
  aid: z
    .record(
      idKey,
      z.strictObject({
        received: count,
        repaid: count.optional(),
        triedUntil: count.optional(),
        declined: z.literal(true).optional(),
      }),
    )
    .optional(),
});
// 이 칸은 nationStrategy 원장 안에 있다. 칸이 없는 기존 월드에서는 새 명령 18개가 모두 꺼져 있다.
export const basicLedgerSchema = z.strictObject({
  nations: z.record(idKey, nationSchema),
  generals: z.record(idKey, generalSchema),
});
export type BasicLedger = z.infer<typeof basicLedgerSchema>;
export type BasicGeneral = BasicLedger['generals'][string];
export type TraitSlot = z.infer<typeof traitSlotSchema>;
export const initialBasicLedger = (): BasicLedger => ({ nations: {}, generals: {} });

// 생성 자료가 없거나 꺼진 월드에는 칸을 만들지 않는다. 기존 재생 해시가 그대로 남는다.
export function basicLedgerPart(data: unknown): { basic?: BasicLedger } {
  if (data === undefined) return {};
  return basicCommandsConfigSchema.parse(data).enabled ? { basic: initialBasicLedger() } : {};
}
export function basicEnabled(view: WorldView): boolean {
  return view.nationStrategy?.basic !== undefined;
}
export function basicGeneral(state: WorldState, id: number): BasicGeneral {
  const ledger = state.nationStrategy?.basic;
  if (!ledger) throw new Error('기본 명령 원장이 없습니다.');
  return (ledger.generals[String(id)] ??= {});
}
export function basicNation(state: WorldState, id: number) {
  const ledger = state.nationStrategy?.basic;
  if (!ledger) throw new Error('기본 명령 원장이 없습니다.');
  return (ledger.nations[String(id)] ??= {});
}
/** 외교 제한이 남은 달 수. 명령과 조약이 함께 본다. 원장과 국가 기록 가운데 늦게 풀리는 쪽을 따른다. */
export function diplomacyBlockedMonths(view: WorldView, nationId: number, month: number): number {
  const from = view.nationStrategy?.basic?.nations[String(nationId)]?.diplomacyFrom ?? 0;
  return Math.max(0, from - month, diplomaticAidMonths(view.nations[nationId] ?? {}, month));
}

export const DIPLOMACY_BLOCK = { found: 72, aid: 12, scorch: 24 } as const;
/** 지금부터 그만큼 외교 제한을 더한다. 원장이 없는 월드는 국가 기록에만 남긴다. */
export function blockDiplomacy(state: WorldState, nationId: number, tick: number, months: number): void {
  const month = Math.floor(tick / TICKS_PER_MONTH);
  const until = month + diplomacyBlockedMonths(state, nationId, month) + months;
  state.nations[nationId]!.diplomaticAidUntilMonth = until;
  if (basicEnabled(state)) basicNation(state, nationId).diplomacyFrom = until;
}

export const JOIN_WAIT_MONTHS = 12;
/** 하야하거나 해산한 장수는 12턴 동안 임관하거나 건국하지 못한다. */
export function startJoinWait(state: WorldState, generalId: number, tick: number): void {
  if (basicEnabled(state))
    basicGeneral(state, generalId).joinFrom = Math.floor(tick / TICKS_PER_MONTH) + JOIN_WAIT_MONTHS;
}
export function joinWaitFailure(view: WorldView, generalId: number, tick: number): Failure | null {
  const from = view.nationStrategy?.basic?.generals[String(generalId)]?.joinFrom ?? 0;
  return from > Math.floor(tick / TICKS_PER_MONTH)
    ? { code: 'BAD_STATE', message: `재야가 된 지 ${JOIN_WAIT_MONTHS}턴이 지나야 합니다.` }
    : null;
}

/** 다른 장수 명령(휴식 포함)이 성공하면 두 턴 명령의 준비를 지운다. 실패한 턴은 준비를 남긴다. */
export function trackGeneralTurn(
  state: WorldState,
  generalId: number,
  commandKey: string,
  result: CommandResult | Failure,
): void {
  const entry = state.nationStrategy?.basic?.generals[String(generalId)];
  if (entry?.prepare && !('code' in result) && entry.prepare.commandKey !== commandKey) delete entry.prepare;
}
