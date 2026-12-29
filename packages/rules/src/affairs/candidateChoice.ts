import { z } from 'zod';

export const CANDIDATE_RULES = {
  count: 14,
  /** 같은 후보를 보여 주는 턴 수다. 지나면 새로 뽑는다. */
  validTurns: 2,
  /** 장수를 고른 뒤 다시 고를 때까지 기다리는 턴 수다. */
  waitTurns: 12,
} as const;
const integer = z.number().int().min(0).max(2_147_483_647);
export const candidateChoiceSchema = z.strictObject({
  window: integer,
  index: integer.max(CANDIDATE_RULES.count - 1),
});
export type CandidateChoice = z.infer<typeof candidateChoiceSchema>;
/** 휴가를 내면 미접속 삭제까지의 기간이 이만큼 길어진다. */
export const VACATION_FACTOR = 3;
