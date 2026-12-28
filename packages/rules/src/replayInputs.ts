import type { DeepReadonly, WorldState } from './model/world';
import type { InitialGeneral } from './world/bootstrap';
import type { QueuedTurn, RecordedInput, ReplayState } from './replay';
import { emptyQueue } from './policy';
import { validatePolicyRecordedInput } from './policy/replay';
import { assertGeneralStatProfile, FIVE_STAT_KEYS, FIVE_STAT_RULES } from './general/fiveStats';
import { validateGeneralCreation } from './general/create';
import { assertGeneralSex, knownGeneralSexSchema } from './general/sex';
import { assertHeritageCreationResult, createdHeritageStat } from './heritage/creation';
import { generalPersonalitySchema } from './general/personality';
import { candidateTraits, chosenCandidate, matchesCandidate, startRepickWait } from './affairs/candidates';

export function validatePolicyInput(input: RecordedInput, five = false, lineage = false, heritage = false): void {
  const { tick, ...legacy } = input;
  void tick;
  validatePolicyRecordedInput(legacy, true, five, lineage, heritage);
  if (input.status === 'APPLIED' && input.kind !== 'turns.set' && input.tick !== undefined && input.tick !== null) {
    if ((input.result as { activeTick?: number }).activeTick !== input.tick)
      throw new Error('활동 tick이 처리 tick과 다릅니다.');
  }
}

export const emptyTurns = (): QueuedTurn[] => Array.from({ length: 30 }, () => ({ commandKey: 'rest', args: {} }));

/** 턴 명령이나 사건이 새로 만든 장수에게 빈 예턴과 기본 방침을 준다. */
export function registerNewGenerals(before: DeepReadonly<WorldState>, next: ReplayState): void {
  for (const id of Object.keys(next.state.generals).map(Number)) {
    if (before.generals[id]) continue;
    next.turns[id] = next.policy ? emptyQueue() : emptyTurns();
    next.revisions[id] = 0;
    if (next.policy) next.policy = { ...next.policy, policies: { ...next.policy.policies, [id]: 'none' } };
  }
}

export function applyTurnsInput(replay: ReplayState, input: RecordedInput): ReplayState {
  if (replay.policy) validatePolicyInput(input, replay.lineageResources?.statRules.count === 5, true, true);
  const next = structuredClone(replay);
  const payload = input.payload as { turns?: QueuedTurn[]; revision?: number };
  const result = input.result as { revision?: number };
  const id = input.generalId;
  if (
    id === null ||
    !next.state.generals[id] ||
    payload.revision !== next.revisions[id] ||
    result.revision !== payload.revision! + 1 ||
    !Array.isArray(payload.turns) ||
    payload.turns.length !== 30 ||
    payload.turns.some((turn) => !turn || typeof turn.commandKey !== 'string' || !Object.hasOwn(turn, 'args'))
  ) {
    throw new Error('예턴 입력 기록의 장수·revision·30칸을 확인하세요.');
  }
  next.turns[id] = structuredClone(payload.turns);
  next.revisions[id] = result.revision!;
  if (next.policy && next.state.generals[id]!.userId !== null)
    next.policy.lastActiveTicks[id] = Math.max(
      next.policy.lastActiveTicks[id]!,
      (input.result as { activeTick: number }).activeTick,
    );
  return next;
}

export function applyCreationInput(replay: ReplayState, input: RecordedInput): ReplayState {
  const rules = replay.lineageResources?.statRules ?? FIVE_STAT_RULES;
  const five = rules.count === 5;
  if (replay.policy) validatePolicyInput(input, five, true, true);
  const next = structuredClone(replay);
  const general = (input.result as { general?: InitialGeneral }).general;
  if (
    !general ||
    !Number.isSafeInteger(general.id) ||
    general.id !== input.generalId ||
    next.state.generals[general.id] ||
    !next.state.cities[general.cityKey] ||
    next.state.cities[general.cityKey]?.kind === 'PASS' ||
    next.state.cities[general.cityKey]?.kind === 'FIELD' ||
    !Number.isSafeInteger(general.nextTurnTick) ||
    general.nextTurnTick < next.monthlyTick
  ) {
    throw new Error('장수 생성 결과가 올바르지 않습니다.');
  }
  assertGeneralStatProfile(general, five);
  assertHeritageCreationResult(input.payload, input.result, true, five);
  assertGeneralSex(general, true);
  const payload = input.payload as Record<string, unknown>;
  if (payload && Object.hasOwn(payload, 'personality')) {
    if (generalPersonalitySchema.parse(payload.personality) !== general.personality)
      throw new Error('성격 생성 입력과 결과가 다릅니다.');
  } else if (general.personality !== null) throw new Error('성격 생성 입력이 없습니다.');
  {
    if (knownGeneralSexSchema.parse(payload?.sex) !== general.sex) throw Error('성별 생성 입력과 결과가 다릅니다.');
    if (!next.state.lineage || Object.keys(next.state.generals).length >= next.state.lineage.config.limits.maxGenerals)
      throw Error('가문 판의 장수 정원을 넘었습니다.');
  }
  {
    const creation = validateGeneralCreation(input.payload, rules, true, true);
    if (
      !creation.ok ||
      (five ? FIVE_STAT_KEYS : FIVE_STAT_KEYS.slice(0, 3)).some(
        (key) => createdHeritageStat(creation.value, key) !== general[key],
      )
    )
      throw new Error('5능력치 생성 입력과 결과가 다릅니다.');
    const choice = creation.value.candidate;
    const candidate = choice
      ? chosenCandidate(next.state, rules, general.userId!, choice, input.tick ?? -1)
      : undefined;
    if (candidate === null || (candidate && !matchesCandidate(creation.value, candidate)))
      throw new Error('고른 후보와 생성 입력이 다릅니다.');
    const traits = candidate ? candidateTraits(candidate) : {};
    for (const key of ['proficiency', 'combatSpecial', 'heritageSpecialty'] as const)
      if (JSON.stringify(general[key]) !== JSON.stringify((traits as Partial<InitialGeneral>)[key]))
        throw new Error('고른 후보의 숙련과 특기가 생성 결과와 다릅니다.');
    if (candidate) startRepickWait(next.state, general.id, input.tick!);
  }
  next.state.generals[general.id] = structuredClone(general);
  next.turns[general.id] = next.policy ? emptyQueue() : emptyTurns();
  next.revisions[general.id] = 0;
  if (next.policy) {
    if (typeof general.userId !== 'string') throw new Error('생성한 사람 장수의 사용자가 없습니다.');
    next.policy.policies[general.id] = 'none';
    next.policy.lastActiveTicks[general.id] = (input.result as { activeTick: number }).activeTick;
  }
  return next;
}

export function applyPolicyInput(replay: ReplayState, input: RecordedInput): ReplayState {
  validatePolicyInput(input, replay.lineageResources?.statRules.count === 5, true, true);
  const next = structuredClone(replay);
  const id = input.generalId;
  if (!next.policy || id === null || !next.state.generals[id] || next.state.generals[id]!.userId === null)
    throw new Error('활동 입력의 사람 장수가 없습니다.');
  const result = input.result as { activeTick: number; policy?: import('./policy').PolicyKey };
  if (input.kind === 'general.setPolicy') next.policy.policies[id] = result.policy!;
  next.policy.lastActiveTicks[id] = Math.max(next.policy.lastActiveTicks[id]!, result.activeTick);
  return next;
}
