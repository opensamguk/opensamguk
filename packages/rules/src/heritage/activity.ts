import { TICKS_PER_MONTH } from '../clock/constants';
import { ADMIN_CLOCK_KINDS } from '../clock/admin';
import { ADMIN_END_KIND } from '../clock/end';
import { ADMIN_RESET_KIND } from '../clock/reset';
import { ADMIN_GAME_KINDS } from '../admin/game';
import { ADMIN_SETTING_KINDS } from '../admin/settings';
import { HERITAGE_SPECIALTY_KIND } from './specialty';
import { HERITAGE_STAT_RESET_KIND } from './statReset';
import { HERITAGE_TURN_TIME_KIND } from './turnTime';
import { HERITAGE_BENEFIT_KIND } from './benefits';
import { TROOP_ACTION_KIND } from '../commands/ext/troop/actions';
import { DEFENSE_STANCE_KIND } from '../battle/defenders';
import { NPC_NATION_POLICY_KIND } from '../npc/policy';
import { NATION_DELEGATION_KIND } from '../npc/delegation';
import { NATION_FINANCE_KIND } from '../personnel/financeRates';
import { NATION_RESTRICTIONS_KIND } from '../personnel/nationRestrictions';

export const HERITAGE_DIRECT_INPUT_KINDS = [
  'turns.set',
  'nationTurns.set',
  'general.setPolicy',
  'personnel.appoint',
  'personnel.dismiss',
  'personnel.expel',
  'personnel.volunteer',
  'offer.respond',
  'treaty.propose',
  'treaty.respond',
  'treaty.break',
  'campaign.relationship',
  'campaign.unit',
  'campaign.order',
  'battle.plan',
  'battle.council',
  'battle.turn',
  'city.resources',
  'logistics.order',
  'governance.act',
  'lineage.act',
  'stratagem-cards.act',
  'tournament.join',
  'tournament.auto',
  'tournament.bet',
  'betting.place',
  'auction.open',
  'auction.bid',
  'auction.unique',
  'affair.dropItem',
  'affair.retreat',
  'affair.uprise',
  'affair.vote',
] as const;
export const HERITAGE_IGNORED_INPUT_KINDS = [
  'general.active',
  'general.create',
  'general.possess',
  'system.policy.enable',
  'proposal.record',
  'battle.step',
  DEFENSE_STANCE_KIND,
  TROOP_ACTION_KIND,
  HERITAGE_BENEFIT_KIND,
  HERITAGE_SPECIALTY_KIND,
  HERITAGE_STAT_RESET_KIND,
  HERITAGE_TURN_TIME_KIND,
  NPC_NATION_POLICY_KIND,
  NATION_DELEGATION_KIND,
  NATION_RESTRICTIONS_KIND,
  NATION_FINANCE_KIND,
  ...ADMIN_CLOCK_KINDS,
  ADMIN_END_KIND,
  ADMIN_RESET_KIND,
  ...ADMIN_GAME_KINDS,
  ...ADMIN_SETTING_KINDS,
  'tournament.start',
  'tournament.cancel',
  'contest.step',
  'events.step',
  'events.invade',
  'affair.buyUnique',
  'affair.checkOwner',
  'affair.vacation',
  'affair.leave',
  'affair.portrait',
  'affair.repick',
] as const;
const directKinds = new Set<string>(HERITAGE_DIRECT_INPUT_KINDS);

/** 엔진이 스스로 넣은 입력의 사용자 칸. 계정이 아니므로 활동과 유산에 세지 않는다. */
export const ENGINE_USER_ID = '__engine__';
export interface HeritageActivityInput {
  userId: string;
  kind: string;
  status: string;
  sequence: number | null;
  tick: number | null;
  result: unknown;
}

export function heritageActivityMonths(
  inputs: readonly HeritageActivityInput[],
  endedSequence: number,
): Map<string, number> {
  if (!Number.isSafeInteger(endedSequence) || endedSequence < 0) throw new Error('종료 입력 순번을 확인하세요.');
  const months = new Map<string, Set<number>>();
  for (const row of inputs) {
    if (row.status !== 'APPLIED' || !directKinds.has(row.kind) || row.userId === ENGINE_USER_ID) continue;
    if (row.sequence === null || !Number.isSafeInteger(row.sequence) || row.sequence < 0)
      throw new Error('직접 명령의 입력 순번이 없습니다.');
    if (row.sequence > endedSequence) continue;
    const result = row.result;
    const activeTick =
      result !== null && typeof result === 'object' && !Array.isArray(result)
        ? (result as Record<string, unknown>).activeTick
        : undefined;
    const tick = row.tick ?? activeTick;
    if (typeof tick !== 'number' || !Number.isSafeInteger(tick) || tick < 0)
      throw new Error('직접 명령의 활동 시각이 없습니다.');
    const own = months.get(row.userId) ?? new Set<number>();
    own.add(Math.floor(tick / TICKS_PER_MONTH));
    months.set(row.userId, own);
  }
  return new Map([...months].map(([userId, active]) => [userId, active.size]));
}
