import { z } from 'zod';
import type { RecordedInput, ReplayState } from '../replay';
import type { DeepReadonly } from '../model/world';
import type { InitialNation } from '../world/bootstrap';
import { BALANCE } from '../balance';
import { NPC_WAR, type WarLimits } from './war';

export const NPC_NATION_POLICY_FEATURE = 'npc-nation-policy-v1';
export const NPC_NATION_POLICY_KIND = 'nation.setNpcPolicy';
export const npcPolicyLimits = {
  recruitTarget: { min: 0, max: 100_000 },
  trainingTarget: { min: 20, max: 100 },
  moraleTarget: { min: 20, max: 100 },
  rewardGoldTarget: { min: 0, max: 1_000_000 },
  rewardRiceTarget: { min: 0, max: 1_000_000 },
  reserveRice: { min: 0, max: 1_000_000 },
  seizeGoldAbove: { min: 0, max: 1_000_000 },
  seizeRiceAbove: { min: 0, max: 1_000_000 },
  minRecruitPopulation: { min: 0, max: 1_000_000 },
  safeRecruitPopulationPercent: { min: 0, max: 100 },
  reserveGold: { min: 0, max: 1_000_000 },
  minReward: { min: 0, max: 1_000_000 },
  maxReward: { min: 1, max: 1_000_000 },
  minWarCrew: { min: 0, max: 100_000 },
  minNpcWarLeadership: { min: 0, max: 200 },
  cureThreshold: { min: 0, max: 100 },
} as const;
const bounded = ({ min, max }: { min: number; max: number }) => z.number().int().min(min).max(max);
export const npcGeneralCommands = [
  'join',
  'return',
  'move',
  'farm',
  'commerce',
  'security',
  'settle',
  'goodwill',
  'defence',
  'wall',
  'research',
  'form_unit',
  'recruit',
  'train',
  'morale',
  'trade_rice',
  'attack',
  'heal',
  'procure',
  'scout_talent',
  'drill',
  'forced_march',
  'travel',
] as const;
export const npcNationCommands = [
  'nation_capital',
  'nation_declare',
  'nation_reward',
  'nation_seize',
  'nation_city_allocate',
  'nation_mobilize',
  'nation_rivalry',
  'nation_raid',
  'nation_assign',
  'nation_desperate',
  'nation_volunteers',
  'nation_flood',
  'nation_false_report',
] as const;
const priority = <T extends [string, ...string[]]>(keys: readonly [...T]) =>
  z
    .array(z.enum(keys))
    .max(keys.length)
    .refine((items) => new Set(items).size === items.length);

export const npcNationPolicySchema = z
  .strictObject({
    recruitTarget: bounded(npcPolicyLimits.recruitTarget),
    trainingTarget: bounded(npcPolicyLimits.trainingTarget),
    moraleTarget: bounded(npcPolicyLimits.moraleTarget),
    rewardGoldTarget: bounded(npcPolicyLimits.rewardGoldTarget),
    rewardRiceTarget: bounded(npcPolicyLimits.rewardRiceTarget).optional(),
    reserveRice: bounded(npcPolicyLimits.reserveRice).optional(),
    seizeGoldAbove: bounded(npcPolicyLimits.seizeGoldAbove).optional(),
    seizeRiceAbove: bounded(npcPolicyLimits.seizeRiceAbove).optional(),
    minRecruitPopulation: bounded(npcPolicyLimits.minRecruitPopulation).optional(),
    safeRecruitPopulationPercent: bounded(npcPolicyLimits.safeRecruitPopulationPercent).optional(),
    reserveGold: bounded(npcPolicyLimits.reserveGold).optional(),
    minReward: bounded(npcPolicyLimits.minReward).optional(),
    maxReward: bounded(npcPolicyLimits.maxReward).optional(),
    minWarCrew: bounded(npcPolicyLimits.minWarCrew).optional(),
    minNpcWarLeadership: bounded(npcPolicyLimits.minNpcWarLeadership).optional(),
    cureThreshold: bounded(npcPolicyLimits.cureThreshold).optional(),
    generalPriority: priority(npcGeneralCommands).optional(),
    nationPriority: priority(npcNationCommands).optional(),
  })
  .refine(
    (policy) =>
      policy.minReward === undefined || policy.maxReward === undefined || policy.minReward <= policy.maxReward,
    '최소 포상 금액은 최대 포상 금액을 넘을 수 없습니다.',
  )
  .refine(
    (policy) =>
      (policy.seizeGoldAbove ?? Infinity) >= policy.rewardGoldTarget &&
      (policy.seizeRiceAbove ?? Infinity) >= (policy.rewardRiceTarget ?? 0),
    '몰수 기준은 같은 자원의 포상 기준보다 낮을 수 없습니다.',
  );
export type NpcNationPolicy = z.infer<typeof npcNationPolicySchema>;

export const NPC_DEFAULT_POLICY = {
  // core2026 c81d304, app/game-engine/src/turn/npcPolicyDefaults.ts (MIT).
  // 통솔 상한까지 한 번에 모으므로 모집 목표는 징병 특기를 가진 통솔 100 장수의 상한에 맞춘다.
  recruitTarget: 12500,
  trainingTarget: NPC_WAR.READY_DRILL,
  moraleTarget: NPC_WAR.READY_DRILL,
  rewardGoldTarget: 10000,
  minRecruitPopulation: NPC_WAR.MIN_RECRUIT_POPULATION,
  minWarCrew: NPC_WAR.MIN_CREW,
  minNpcWarLeadership: NPC_WAR.MIN_LEADERSHIP,
  cureThreshold: 10,
} as const satisfies NpcNationPolicy;

export const npcNationPolicyInput = z.strictObject({
  nationId: z.number().int().min(1).max(2_147_483_647),
  policy: npcNationPolicySchema,
});

export function storedNpcNationPolicy(raw: unknown) {
  if (raw == null) return {};
  return { npcSettings: npcNationPolicySchema.parse(raw) };
}

export function npcNationPolicy(
  nation: DeepReadonly<Pick<InitialNation, 'npcSettings'>> | undefined,
): DeepReadonly<NpcNationPolicy> {
  return nation?.npcSettings ?? NPC_DEFAULT_POLICY;
}

/** 국가 운영 기준을 전쟁 판단의 기준으로 바꾼다. 정하지 않은 값은 기본값이다. */
export function npcWarLimits(policy: DeepReadonly<NpcNationPolicy>): WarLimits {
  return {
    minCrew: policy.minWarCrew ?? NPC_WAR.MIN_CREW,
    train: policy.trainingTarget,
    morale: policy.moraleTarget,
    minLeadership: policy.minNpcWarLeadership ?? NPC_WAR.MIN_LEADERSHIP,
    minRecruitPopulation: policy.minRecruitPopulation ?? NPC_WAR.MIN_RECRUIT_POPULATION,
    safeRecruitRatio: (policy.safeRecruitPopulationPercent ?? NPC_WAR.SAFE_RECRUIT_RATIO * 100) / 100,
  };
}

export function applyNpcNationPolicy(replay: ReplayState, input: RecordedInput): ReplayState {
  const { nationId, policy } = npcNationPolicyInput.parse(input.payload);
  const result = npcNationPolicyInput.parse(input.result);
  const actor = input.generalId === null ? undefined : replay.state.generals[input.generalId];
  if (
    !actor ||
    actor.userId === null ||
    actor.removedAt !== undefined ||
    actor.nationId !== nationId ||
    actor.officerLevel !== BALANCE.RULER_LEVEL ||
    !replay.state.nations[nationId] ||
    result.nationId !== nationId ||
    JSON.stringify(policy) !== JSON.stringify(result.policy)
  )
    throw new Error('NPC 운영 기준 기록이 올바르지 않습니다.');
  const next = structuredClone(replay);
  next.state.nations[nationId]!.npcSettings = policy;
  return next;
}
