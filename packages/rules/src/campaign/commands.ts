import { forcedMarchPath, moveStep } from '../commandPaths';
import { applyMarchSupply, previewMarchSupply, marchForce } from './supply';
import { cloneWorld } from '../model/clone';
import type { Rng } from '@opensamguk/shared';
import { applyEffects } from '../commands/effects';
import type { CommandResolver } from '../commands/resolve';
import { fail, success } from '../commands/support';
import type { Actor, CommandDef, CommandResult } from '../commands/types';
import type { WorldView } from '../model/world';
import { allegianceFailure, followAllegiance } from './allegiance';
import { campaignAttack } from './attack';
import { followCampaignCommanders } from './movement';
import {
  applyCampaignPreparation,
  campaignDrillArgs,
  campaignRecruitArgs,
  type CampaignPreparationKey,
} from './preparation';
import { readCampaignState } from './state';
import { endExpeditionAtHome } from './expedition';
import { hasCampaignOrderAuthority } from './orders';

const preparation = ['recruit', 'conscript', 'train', 'morale', 'dismiss'] as const;
const military = new Set<string>([...preparation, 'attack', 'move', 'forced_march', 'return']);
const allegiance = new Set(['join', 'join_random', 'join_general', 'found', 'uprising', 'resign', 'accept_invite']);
const stratagems = new Set(['fire_attack', 'sabotage', 'incite']);

// NPC의 순간이동은 발령처럼 행군 보급을 쓰지 않는다.
const marches = (key: string, actor: Actor) =>
  key === 'forced_march' || key === 'return' || (key === 'move' && !actor.warp);
// 귀환은 수도로 바로 가고, 이동과 강행은 이번 턴에 걷는 도시 목록을 함께 넘긴다.
function marchPlan(view: WorldView, actor: Actor, key: string, value: unknown) {
  const owner = view.generals[actor.generalId]!,
    tick = actor.tick ?? 0;
  if (key === 'return') return { destination: view.nations[owner.nationId!]?.capitalCityKey, options: {} };
  const { cityKey } = value as { cityKey: number };
  const cityPath =
    key === 'move'
      ? moveStep(view, owner.id, cityKey, tick)?.path
      : (forcedMarchPath(view, owner.id, cityKey, tick) ?? undefined);
  return { destination: cityPath?.at(-1), options: cityPath ? { cityPath } : {} };
}
function gate(view: WorldView, actor: Actor, key: string, value: unknown) {
  const general = view.generals[actor.generalId];
  if (!general) return fail('NO_ACTOR', '장수가 없습니다.');
  // 군사·소속을 건드리지 않는 후보 검사에는 휘하 조건이 없다.
  // 실제 실행의 전후 상태 검사는 아래 execute 경로에서 계속 수행한다.
  if (!military.has(key) && !allegiance.has(key)) return null;
  const campaign = readCampaignState(view.campaign, view);
  if (
    general.userId === null &&
    military.has(key) &&
    campaign.links.some((link) => link.personId === general.id) &&
    !hasCampaignOrderAuthority(view, actor, key, value)
  )
    return fail('COMMAND_DISABLED', '휘하 NPC의 군사 행동은 상관이 부곡 명령으로 내려야 합니다.');
  return allegiance.has(key) ? allegianceFailure(view, general.id, campaign) : null;
}
export { gate as checkCampaignActor };
function preparationDefinition(base: CommandDef, key: CampaignPreparationKey): CommandDef {
  const check = (view: WorldView, actor: Actor, value: unknown) => {
    const outcome = applyCampaignPreparation(view, actor, key, value);
    return outcome.ok ? null : fail(outcome.code, outcome.message);
  };
  return {
    ...base,
    args: key === 'recruit' || key === 'conscript' ? campaignRecruitArgs : campaignDrillArgs,
    check,
    precheck: check,
    execute(view, actor, value) {
      const outcome = applyCampaignPreparation(view, actor, key, value);
      if (!outcome.ok) throw new Error(outcome.message);
      return { ...success(outcome.text), effects: [{ kind: 'world', state: outcome.state }] };
    },
  };
}

// 새 프로필이 운영에 등록될 때만 사용한다. 기존 월드의 CommandDef/해시를 바꾸지 않는다.
export function createCampaignCommandResolver(base: CommandResolver): CommandResolver {
  const overrides = new Map<string, CommandDef>([['attack', campaignAttack]]);
  for (const key of preparation) overrides.set(key, preparationDefinition(base.get(key)!, key));
  function definition(key: string): CommandDef | undefined {
    const original = base.get(key);
    if (!original) return undefined;
    const def = overrides.get(key) ?? original;
    const check = (view: WorldView, actor: Actor, value: unknown) => {
      const failure = gate(view, actor, key, value) ?? def.check(view, actor, value);
      if (failure) return failure;
      if (marches(key, actor) && view.campaign?.supplyLedger) {
        const owner = view.generals[actor.generalId]!;
        const units = view.campaign.units.filter(
          (unit) =>
            unit.ownerId === owner.id &&
            unit.troops > 0 &&
            unit.supply &&
            view.generals[unit.commanderId]?.cityKey === owner.cityKey,
        );
        const { destination, options } = marchPlan(view, actor, key, value);
        if (units.length && destination != null && destination !== owner.cityKey) {
          try {
            previewMarchSupply(view, marchForce(units), destination, options);
          } catch (error) {
            return fail('BAD_TARGET', `이 길로는 행군할 수 없습니다. ${(error as Error).message}`);
          }
        }
      }
      return null;
    };
    return {
      ...def,
      check,
      precheck: (view, actor, value) =>
        key === 'move' || marches(key, actor)
          ? check(view, actor, value)
          : (gate(view, actor, key, value) ?? def.precheck(view, actor, value)),
      execute(view, actor, value, rng): CommandResult {
        const failure = check(view, actor, value);
        if (failure) throw new Error(failure.message);
        let executionView = view;
        if (marches(key, actor) && view.campaign?.supplyLedger) {
          const owner = view.generals[actor.generalId]!;
          const units = view.campaign.units.filter(
            (unit) =>
              unit.ownerId === owner.id &&
              unit.troops > 0 &&
              unit.supply &&
              view.generals[unit.commanderId]?.cityKey === owner.cityKey,
          );
          const { destination, options } = marchPlan(view, actor, key, value);
          if (units.length && destination != null && destination !== owner.cityKey) {
            const supplied = cloneWorld(view);
            if (!applyMarchSupply(supplied, units, destination, options))
              return {
                ...success('보급이 떨어져 원정 병력을 해산하고 장수들이 돌아왔습니다.'),
                effects: [{ kind: 'world', state: supplied }],
              };
            executionView = supplied;
          }
        }
        const result = def.execute(executionView, actor, value, rng);
        // 계략의 같은 장수 부상 판정을 실제 지휘 부곡에 적용한다. RNG를 추가로 소비하지 않는다.
        const affected = new Set(
          stratagems.has(key)
            ? result.effects
                .filter((effect) => effect.kind === 'general' && ['crew', 'train', 'atmos'].includes(effect.field))
                .map((effect) => (effect as { id: number }).id)
            : [],
        );
        let state = applyEffects(
          executionView,
          result.effects.filter(
            (effect) =>
              !(stratagems.has(key) && effect.kind === 'general' && ['crew', 'train', 'atmos'].includes(effect.field)),
          ),
        );
        if (affected.size) {
          const campaign = readCampaignState(state.campaign, state);
          let changed = false;
          for (const unit of campaign.units) {
            if (!affected.has(unit.commanderId)) continue;
            for (const field of ['troops', 'train', 'atmos'] as const) {
              const next = Math.round(unit[field] * 0.98);
              changed ||= next !== unit[field];
              unit[field] = next;
            }
          }
          if (changed) {
            if (campaign.revision === 2_147_483_647) throw new Error('휘하 변경 번호 한도를 넘었습니다.');
            campaign.revision++;
          }
          state.campaign = campaign;
        }
        if (allegiance.has(key)) followAllegiance(view, state, actor.generalId);
        if (state.campaign) state.campaign.units = state.campaign.units.filter((unit) => unit.troops > 0);
        state = followCampaignCommanders(view, state);
        const owner = state.generals[actor.generalId]!;
        // 출병은 전투 정산에서 푼다. 다른 명령은 자기 도시로 옮겨 왔거나 수도와 이어진 도시에 머물면 원정을 끝낸다.
        if (key !== 'attack')
          endExpeditionAtHome(
            state,
            (state.campaign?.units ?? [])
              .filter(
                (unit) => unit.ownerId === owner.id && state.generals[unit.commanderId]!.cityKey === owner.cityKey,
              )
              .map((unit) => unit.commanderId),
            owner.cityKey !== view.generals[owner.id]!.cityKey,
          );
        return { ...result, effects: [{ kind: 'world', state }] };
      },
    };
  }
  function prepare(view: WorldView, actor: Actor, key: string, value: unknown) {
    const def = definition(key);
    if (!def) return { failure: base.precheck(view, actor, key, value) ?? fail('UNKNOWN_COMMAND', '없는 명령입니다.') };
    if (def.target !== (actor.target ?? 'general'))
      return { failure: fail('BAD_ARGS', '여기서는 쓸 수 없는 명령입니다.') };
    const parsed = def.args.safeParse(value);
    return parsed.success
      ? { def, args: parsed.data }
      : { failure: fail('BAD_ARGS', '명령에 넣은 값이 맞지 않습니다.') };
  }
  return {
    get: definition,
    list: (target) => base.list(target).map((def) => definition(def.key)!),
    precheck(view, actor, key, value) {
      const parsed = prepare(view, actor, key, value);
      return parsed.failure ?? parsed.def!.precheck(view, actor, parsed.args);
    },
    run(view, actor, key, value, rng: Rng) {
      const parsed = prepare(view, actor, key, value);
      return (
        parsed.failure ??
        parsed.def!.check(view, actor, parsed.args) ??
        parsed.def!.execute(view, actor, parsed.args, rng)
      );
    },
  };
}
