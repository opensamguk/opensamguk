// core2026 81e101f app/game-engine/src/turn/monthlyBoundaryPreHandler.ts와 scenarioSeeder.ts의 develcost를 옮겼다.
// MIT (c) 2025 devsam. resources/NOTICE.md.
import { toGameDate } from '../clock/clock';
import type { WorldView } from '../model/world';

/** 개발비에 곱하는 배수. 내정은 명령마다 costFactor가 따로 있다. */
export const DEVELOPMENT_FACTORS = {
  march: 5,
  scout: 1,
  drill: 1,
  proficiency: 1,
  stratagem: 5,
  spy: 3,
  cityUpgrade: 500,
  capital: 5,
} as const;

/** 시작 연도의 개발비는 20이고 해마다 2씩 오른다. */
export const developmentCost = (world: Pick<WorldView, 'startYear'>, tick: number): number =>
  (toGameDate(world.startYear, tick).year - world.startYear + 10) * 2;

/** 화면과 도움말에 쓰는 문구. 해마다 달라지므로 첫해 값을 함께 적는다. */
export const developmentCostText = (factor: number): string => {
  const first = developmentCost({ startYear: 0 }, 0) * factor;
  return `${first}(첫해 기준, 해마다 ${2 * factor}씩 늘어남)`;
};
