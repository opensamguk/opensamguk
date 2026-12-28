import type { z } from 'zod';
import type { LogPart, Rng } from '@opensamguk/shared';
import type { WorldView } from '../model/world';
import type { Effect } from './effects';
import type { UnitSetResource } from '../world/resources';
import type { DeepReadonly } from '../model/world';
export interface Actor {
  generalId: number;
  target?: 'general' | 'nation';
  tick?: number;
  unitSet?: DeepReadonly<UnitSetResource> | undefined;
  authority?: 'office';
  campaignOrderId?: number;
  recordBattleStats?: true;
  worldSeed?: string | undefined;
  // 원작 NPC능동의 순간이동이다. 엔진이 NPC 판단을 실행할 때만 켜며 사람의 입력에는 없다.
  warp?: true;
}
export interface Failure {
  clearPreparation?: boolean;
  code:
    | 'NO_ACTOR'
    | 'NOT_NATION'
    | 'NOT_OWN_CITY'
    | 'NO_SUPPLY'
    | 'NO_GOLD'
    | 'NO_GOODS'
    | 'NO_SCHEME_CARD'
    | 'AT_MAX'
    | 'BAD_ARGS'
    | 'UNKNOWN_COMMAND'
    | 'NO_RICE'
    | 'NO_CREW'
    | 'NOT_RULER'
    | 'BAD_TARGET'
    | 'NOT_ADJACENT'
    | 'BLOCKED_BY_COUNTY'
    | 'NOT_WAR'
    | 'BAD_STATE'
    | 'STALE_SUPPLY_PREVIEW'
    | 'NO_POPULATION'
    | 'NO_OFFER'
    | 'NO_UNIT_SET'
    | 'COMMAND_DISABLED'
    | 'VASSAL_BOUND'
    | 'PROTECTED'
    | 'BATTLE_BUSY';
  message: string;
}
export interface LogEntry {
  kind: 'success' | 'failure';
  text: string;
  parts?: LogPart[];
}
export interface CommandResult {
  effects: Effect[];
  cityResize?: import('../cityUpgrade/upgrade').CityResize;
  logs: LogEntry[];
  reports?: {
    generalId: number;
    text: string;
    parts?: LogPart[];
    defenderId?: number;
    cityKey?: number;
    phases?: import('../battle/simulate').BattlePhase[];
  }[];
  // 실제로 해결한 공격의 점령 전 대상이다. 알림·보고용이며 상태에는 넣지 않는다.
  attackTarget?: { cityKey: number; defendingNationId: number | null };
  cityTransfer?: { cityKey: number; fromNationId: number; toNationId: number };
  history?: { nationId: number; text: string; parts?: LogPart[]; kind?: 'intel' }[];
  // 순위용 집계 이벤트다. 승리 수는 무쌍 특기가 쓰므로 장수 상태의 battleWins에도 함께 쌓인다.
  battleAwards?: { generalId: number; wins: number; captures: number }[];
  stratagemSucceeded?: true;
  // NPC 군주가 정한 불가침 제의. 엔진이 조약 입력으로 이어서 넣는다.
  pactOffer?: { toNationId: number; months: number };
  battleOutcomes?: { winnerId: number; loserId: number }[];
  generalEngagements?: {
    attackerId: number;
    defenderId: number;
    attackerLoss: number;
    defenderLoss: number;
    winnerId: number | null;
  }[];
  // 싸움에서 병력이 줄어든 부대의 주인들이다. 상대가 장수가 아닌 수비병이나 성벽이어도 들어간다. 전멸 알림이 쓴다.
  battleLossOwnerIds?: number[];
}
export const COMMAND_CATEGORIES = ['domestic', 'military', 'strategy', 'personal', 'nation'] as const;
export type CommandCategory = (typeof COMMAND_CATEGORIES)[number];
export interface CommandDef<Args = unknown> {
  key: string;
  name: string;
  category: CommandCategory;
  target: 'general' | 'nation';
  args: z.ZodType<Args>;
  precheck(view: WorldView, actor: Actor, args: Args): Failure | null;
  check(view: WorldView, actor: Actor, args: Args): Failure | null;
  execute(view: WorldView, actor: Actor, args: Args, rng: Rng): CommandResult;
}
