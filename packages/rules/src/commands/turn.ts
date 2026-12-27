import { canExecuteBasicNationCommand } from '../basicCommands/nation';
import { trackGeneralTurn } from '../basicCommands/state';
import { canExecuteCityUpgradeCommand, shiftCityLandTurns } from '../cityUpgrade/upgrade';
import type { CommandResolver } from './resolve';
import { rngFor } from '@opensamguk/shared';
import { BALANCE } from '../balance';
import { applyLastNationRecruitmentLock } from './recruitmentLock';
import type { DeepReadonly, WorldState, WorldView } from '../model/world';
import type { Actor, CommandResult, Failure } from './types';
import { applyEffects } from './effects';
import { commandRegistry, runCommand } from './registry';
import { ownCity } from './support';
import { chooseAutoplayTurn, chooseGeneralTurn, chooseNationTurn, type NpcContext } from '../npc';
import { runPolicyCommand } from '../policy/execute';
import { applyPersonalityProgress } from '../general/personality';
import { growCommandStat } from '../general/statGrowth';
import { isAutoplayTurn, type PolicyKey } from '../policy';
import { runRulerAffairs, type RulerActivity } from '../npc/affairs';
import { choosePact, offerPact } from '../npc/pact';
import { delegatedNationCommands, nationDelegation } from '../npc/delegation';
import { runOfficeAssign, takeOfficeTurn } from '../personnel/officeTurn';
import { canExecuteNationCommand } from '../personnel/permissions';
import type { OfficeRevisions } from '../personnel/offices';
import { assertTick, PersonnelInvariantError, type ClosedOffer, type PersonnelLog } from '../personnel/types';
import { canExecuteCityNationCommand } from '../cityResources/commands';
import { takeCampaignOrder, finishCampaignOrder } from '../campaign/orders';
import { canExecuteResearchNationCommand } from '../nationResearch/commands';
import { trackNationTurn } from '../preparedTurns/withPrepare';
import { applyPreTurnTreatment } from '../equipment/treatment';
import { affairEffects, hasAffairEffects, type AffairEffects } from '../affairs/effects';
import { drawAfterCommand } from '../affairs/lottery';
import { isTroopLeader } from '../worldEvents/state';
import { readTroops } from './ext/troop/state';
import { applyPreTurnMedicine, type Medicine } from '../general/medicine';

function leaderTurn(view: WorldView, actor: Actor) {
  if (!readTroops(view)?.troops[actor.generalId]?.members.length) return null;
  if (!ownCity(view, actor)) return { key: 'troop_gather', args: {} };
  return commandRegistry.get('return')!.check(view, actor, {}) ? null : { key: 'return', args: {} };
}

export type PersonnelTurnInput = Readonly<{ offices: DeepReadonly<OfficeRevisions> }>;
export type PersonnelTurnChange = Readonly<{
  offices: OfficeRevisions;
  closedOffers: ClosedOffer[];
  logs: PersonnelLog[];
}>;

export function runGeneralTurn(
  state: WorldState,
  actor: Actor,
  command: { commandKey: string; args: unknown; explicit?: boolean },
  seed: string,
  options: Pick<NpcContext, 'convergence'> & {
    policy?: PolicyKey;
    turnRevision?: number;
    activity?: { lastActiveTick: number; turnTermMinutes: number };
    // 같은 나라 사람 장수들의 마지막 활동. 군주가 수뇌를 뽑을 때 쓴다.
    court?: RulerActivity;
  } = {},
  resolver?: CommandResolver,
  personnel?: PersonnelTurnInput,
): {
  state: WorldState;
  result: CommandResult | Failure;
  nation: { commandKey: string; result: CommandResult | Failure; nationId: number } | undefined;
  commandKey: string;
  personnel?: PersonnelTurnChange;
  treatment?: true;
  medicine?: Medicine;
  affairs?: AffairEffects;
} {
  const healed = applyPreTurnMedicine(state, actor.generalId, seed, actor.tick ?? 0);
  state = healed.state;
  const treated = applyPreTurnTreatment(state, actor.generalId);
  const treatment = {
    ...(healed.medicine ? { medicine: healed.medicine } : {}),
    ...(treated === state ? {} : { treatment: true as const }),
  };
  state = treated;
  actor = { ...actor, worldSeed: seed };
  if (personnel !== undefined) {
    if (Object.hasOwn(state, 'nationTurns'))
      throw new PersonnelInvariantError('인사 기능을 켠 월드에 국가 예턴이 있습니다.');
    assertTick(actor.tick as number);
  }
  const affairs = affairEffects();
  const drawn = () => (hasAffairEffects(affairs) ? { affairs } : {});
  const pendingMove = state.generals[actor.generalId]?.movePath;
  if (pendingMove?.length) command = { commandKey: 'move', args: { cityKey: pendingMove.at(-1)! }, explicit: true };
  const take = personnel === undefined ? null : takeOfficeTurn(state, personnel.offices, actor.generalId);
  const personnelChange: PersonnelTurnChange | undefined =
    personnel === undefined
      ? undefined
      : {
          offices: take?.offices ?? (structuredClone(personnel.offices) as OfficeRevisions),
          closedOffers: [],
          logs: [],
        };
  const run = resolver ? resolver.run.bind(resolver) : runCommand;
  const general = state.generals[actor.generalId]!;
  const nationId = general.nationId;
  let next = state;
  let nation: { commandKey: string; result: CommandResult | Failure; nationId: number } | undefined;
  // 국가 예턴은 턴 시작 시 군주가 한 번만 실행한다. 국가 명령 뒤 장수 명령을 재검사한다.
  const npcNation = general.userId === null && nationId !== null && state.nations[nationId]?.isNpc;
  const context = { ...options, tick: actor.tick ?? 0, unitSet: actor.unitSet, worldSeed: actor.worldSeed, resolver };
  if (personnelChange) {
    if (take) {
      const away =
        general.userId !== null &&
        options.activity !== undefined &&
        isAutoplayTurn(options.activity.lastActiveTick, actor.tick!, options.activity.turnTermMinutes);
      const delegation = away && take.officerLevel === BALANCE.RULER_LEVEL ? nationDelegation(next, general.id) : null;
      if (npcNation || delegation?.nation) {
        const affairs = runRulerAffairs(
          next,
          general.id,
          actor.tick!,
          seed,
          delegation ?? { promotion: true, finance: true },
          options.court,
        );
        next = affairs.state;
        personnelChange.logs.push(...affairs.logs);
      }
      let slot = take.slot;
      const pact =
        npcNation && take.officerLevel === BALANCE.RULER_LEVEL && slot.commandKey === 'nation_rest'
          ? choosePact(next, take.nationId, actor.tick!)
          : null;
      if (pact) slot = { commandKey: 'nation_pact', args: { nationId: pact.toNationId } };
      else if (
        (npcNation || delegation?.nation) &&
        slot.commandKey === 'nation_rest' &&
        commandRegistry.get('nation_rest')!.args.safeParse(slot.args).success
      ) {
        const decision = chooseNationTurn(
          next,
          next.generals[general.id]!,
          rngFor(seed, 'npc-nation', actor.tick!, take.nationId),
          delegation ? { ...context, delegated: delegatedNationCommands(delegation) } : context,
        );
        if (decision.chosen) slot = { commandKey: decision.chosen.key, args: decision.chosen.args };
      }
      if (
        !canExecuteNationCommand(take.officerLevel, slot.commandKey) &&
        !canExecuteCityNationCommand(next, take.officerLevel, slot.commandKey) &&
        !canExecuteCityUpgradeCommand(next, take.officerLevel, slot.commandKey) &&
        !canExecuteBasicNationCommand(next, take.officerLevel, slot.commandKey) &&
        !canExecuteResearchNationCommand(next, take.officerLevel, slot.commandKey)
      )
        throw new PersonnelInvariantError('직책 칸 명령과 인자가 올바르지 않습니다.');
      let result: CommandResult | Failure;
      if (pact) result = offerPact(next, take.nationId, actor.tick!, pact);
      else if (slot.commandKey === 'nation_assign') {
        const assigned = runOfficeAssign(next, actor, slot.args, actor.tick!);
        result = assigned.result;
        personnelChange.closedOffers.push(...assigned.closedOffers);
        personnelChange.logs.push(...assigned.logs);
      } else {
        result = run(
          next,
          { ...actor, target: 'nation', authority: 'office' },
          slot.commandKey,
          slot.args,
          rngFor(seed, 'nation-turn', actor.tick!, take.nationId),
        );
      }
      next = applyEffects(next, 'code' in result ? [] : result.effects);
      next = trackNationTurn(
        next,
        { nationId: take.nationId, officerLevel: take.officerLevel },
        slot.commandKey,
        result,
      );
      if (next.nations[take.nationId] && take.queue) {
        next.officeTurns ??= {};
        (next.officeTurns[take.nationId] ??= {})[take.officerLevel] = take.queue;
      }
      nation = { commandKey: slot.commandKey, result, nationId: take.nationId };
    }
  } else if (
    nationId !== null &&
    general.officerLevel === BALANCE.RULER_LEVEL &&
    (state.nationTurns?.[nationId] || npcNation)
  ) {
    const queue = state.nationTurns?.[nationId];
    let slot = queue?.[0] ?? { commandKey: 'nation_rest', args: {} };
    if (
      npcNation &&
      slot.commandKey === 'nation_rest' &&
      commandRegistry.get('nation_rest')!.args.safeParse(slot.args).success
    ) {
      const decision = chooseNationTurn(next, general, rngFor(seed, 'npc-nation', actor.tick ?? 0, nationId), context);
      if (decision.chosen) slot = { commandKey: decision.chosen.key, args: decision.chosen.args };
    }
    const result = run(
      next,
      { ...actor, target: 'nation' },
      slot.commandKey,
      slot.args,
      rngFor(seed, 'nation-turn', actor.tick ?? 0, nationId),
    );
    next = applyEffects(next, 'code' in result ? [] : result.effects);
    if (queue && next.nations[nationId]) {
      next.nationTurns ??= {};
      next.nationTurns[nationId] = Array.from(
        { length: 30 },
        (_, slot) => queue[slot + 1] ?? { commandKey: 'nation_rest', args: {} },
      );
    }
    nation = { commandKey: slot.commandKey, result, nationId };
  }
  const resize = nation && !('code' in nation.result) ? nation.result.cityResize : undefined;
  if (resize && state.generals[actor.generalId]?.cityKey === resize.cityKey) {
    const shifted = structuredClone(command);
    shiftCityLandTurns([shifted], resize);
    command = shifted;
  }
  const instructed = pendingMove?.length
    ? { state: next, order: undefined }
    : takeCampaignOrder(next, actor.generalId, options.turnRevision, command, actor.tick ?? 0);
  next = instructed.state as WorldState;
  let warp = false;
  let selected = instructed.order ? { ...instructed.order.command, explicit: true } : command;
  const emptyHumanTurn = !instructed.order && general.userId !== null && command.explicit === false;
  const tick = actor.tick ?? 0;
  // 명령 난수와 섞이지 않게 능력치 경험은 따로 굴린다.
  const growthRng = rngFor(seed, 'stat-growth', tick, actor.generalId);
  let autoplay;
  if (
    emptyHumanTurn &&
    options.activity &&
    isAutoplayTurn(options.activity.lastActiveTick, tick, options.activity.turnTermMinutes)
  )
    autoplay = chooseAutoplayTurn(
      next,
      next.generals[actor.generalId]!,
      rngFor(seed, 'player-autoplay', tick, actor.generalId),
      context,
    );
  if (autoplay) selected = { commandKey: autoplay.key, args: autoplay.args };
  if (emptyHumanTurn && !autoplay && options.policy !== undefined) {
    const policy = runPolicyCommand(next, { ...actor, target: 'general' }, options.policy, seed, resolver);
    const before = next.generals[actor.generalId]!;
    next = applyEffects(next, policy.result.effects);
    applyPersonalityProgress(next.generals[actor.generalId]!, before);
    if (!('code' in policy.result)) growCommandStat(next, actor.generalId, policy.commandKey, growthRng);
    trackGeneralTurn(next, actor.generalId, policy.commandKey, policy.result);
    if (!('code' in policy.result)) drawAfterCommand(next, actor.generalId, policy.commandKey, tick, affairs);
    applyLastNationRecruitmentLock(
      next,
      'code' in policy.result ? undefined : policy.result.attackTarget?.defendingNationId,
      actor.tick ?? 0,
    );
    return {
      state: next,
      result: policy.result,
      nation,
      commandKey: policy.commandKey,
      ...drawn(),
      ...treatment,
      ...(personnelChange === undefined ? {} : { personnel: personnelChange }),
    };
  }
  if (
    !instructed.order &&
    general.userId === null &&
    command.commandKey === 'rest' &&
    commandRegistry.get('rest')!.args.safeParse(command.args).success
  ) {
    // 사건이 붙인 부대장은 부대원을 모으기만 한다. 있던 도시를 빼앗겼으면 수도로 돌아가 다시 모은다.
    const decision = isTroopLeader(next, actor.generalId)
      ? { chosen: leaderTurn(next, { ...actor, target: 'general' }) }
      : chooseGeneralTurn(
          next,
          next.generals[actor.generalId]!,
          rngFor(seed, 'npc', actor.tick ?? 0, actor.generalId),
          { ...context, warp: true },
        );
    if (decision.chosen) {
      selected = { commandKey: decision.chosen.key, args: decision.chosen.args };
      warp = 'warp' in decision.chosen && decision.chosen.warp === true;
    }
  }
  const before = next.generals[actor.generalId]!;
  const result = run(
    next,
    {
      ...actor,
      target: 'general',
      ...(instructed.order ? { campaignOrderId: instructed.order.id } : {}),
      ...(warp ? { warp } : {}),
    },
    selected.commandKey,
    selected.args,
    rngFor(seed, 'turn', actor.tick ?? 0, actor.generalId),
  );
  next = applyEffects(next, 'code' in result ? [] : result.effects);
  applyPersonalityProgress(next.generals[actor.generalId]!, before);
  if (!('code' in result)) growCommandStat(next, actor.generalId, selected.commandKey, growthRng);
  trackGeneralTurn(next, actor.generalId, selected.commandKey, result);
  if (!('code' in result)) drawAfterCommand(next, actor.generalId, selected.commandKey, tick, affairs);
  applyLastNationRecruitmentLock(
    next,
    'code' in result ? undefined : result.attackTarget?.defendingNationId,
    actor.tick ?? 0,
  );
  if (instructed.order)
    next = finishCampaignOrder(
      next,
      instructed.order.id,
      actor.tick ?? 0,
      'code' in result,
      'code' in result
        ? `${result.code}: ${result.message}`
        : result.logs.map((log) => log.text).join('\n') || '명령을 실행했습니다.',
    );
  return {
    state: next,
    result,
    nation,
    commandKey: selected.commandKey,
    ...drawn(),
    ...treatment,
    ...(personnelChange === undefined ? {} : { personnel: personnelChange }),
  };
}
