import type { WorldView } from '../model/world';
import type { NpcCandidate } from '../npc';
import { isTroopLeader } from '../worldEvents/state';
import { basicStatScore } from './general';
import { presentGenerals } from './recruits';
import { basicEnabled } from './state';

const POOR_TREASURY = 5000;
// 전선에서는 도시 수비병 모집(120점)과 출병 준비를 먼저 한다.
const FRONT_LIMIT = 115;

// 원작 NPC처럼 새 명령 가운데 인재탐색, 물자조달, 견문만 고른다. 단련, 강행과 국가 전략은 사람만 쓴다(D-113).
// 실행할 수 없는 후보는 기존 chooser가 같은 명령 검사로 걸러 낸다.
// preparing은 전선에 있거나 병사를 모아 싸울 채비를 할 때다. 이때는 모병과 훈련이 인재탐색과 물자조달보다 먼저다.
export function basicGeneralNpcCandidates(
  view: WorldView,
  generalId: number,
  tick: number,
  preparing = false,
): NpcCandidate[] {
  if (!basicEnabled(view)) return [];
  const general = view.generals[generalId]!;
  // 임관할 나라가 하나도 없을 때만 고르는 낮은 점수다.
  const result: NpcCandidate[] = [
    { key: 'travel', args: {}, score: 5, reason: '달리 할 일이 없으면 세상을 둘러본다.' },
  ];
  const nation = general.nationId === null ? undefined : view.nations[general.nationId];
  if (!nation) return result;
  const score = basicStatScore(view, generalId),
    poor = Math.min(nation.gold, nation.rice) < POOR_TREASURY,
    limited = (value: number) => (preparing ? Math.min(FRONT_LIMIT, value) : value);
  result.push({
    key: 'procure',
    args: {},
    score: limited((preparing ? 10 : 50) + (poor ? 40 : 0) + score),
    reason: poor ? '국고가 비어 물자를 조달한다.' : '내정이 찬 도시에서는 물자를 조달한다.',
  });
  const members = presentGenerals(view, tick).filter(
    (row) => row.nationId === nation.id && !isTroopLeader(view, row.id),
  ).length;
  if (members < 10)
    result.push({
      key: 'scout_talent',
      args: {},
      score: limited((preparing ? 10 : 75) + score),
      reason: '장수가 모자라 인재를 찾는다.',
    });
  return result;
}
