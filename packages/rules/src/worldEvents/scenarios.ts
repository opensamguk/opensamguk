import type { WorldInit } from '../world/bootstrap';

// 원작에서 나라 없이 시작하지만 빈 땅 사건을 쓰지 않는 시나리오다(영웅독존, 무풍지대).
const WITHOUT_CLASSIC_EVENTS: readonly string[] = ['2060', '2070'];
/** 나라가 하나도 없이 시작하는 공백지 시나리오인지 본다. */
export const isClassicScenario = (initial: Pick<WorldInit, 'nations' | 'scenarioKey'>): boolean =>
  initial.nations.length === 0 && !WITHOUT_CLASSIC_EVENTS.includes(initial.scenarioKey);
