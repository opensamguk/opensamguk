import type { Rng } from '@opensamguk/shared';
import { BALANCE } from '../balance';
import { TICKS_PER_MONTH } from '../clock/constants';
import { commandRegistry } from '../commands/registry';
import { chooseCapital } from '../commands/capital';
import { DOMESTIC_SPECS } from '../commands/domestic/investment';
import { commandFiveStats, domesticStatScore } from '../commands/statScores';
import { relation } from '../commands/support';
import type { Actor } from '../commands/types';
import type { DeepReadonly, WorldView } from '../model/world';
import type { InitialGeneral } from '../world/bootstrap';
import type { CommandResolver } from '../commands/resolve';
import { readCampaignState } from '../campaign/state';
import { cityNpcAllocations, cityNpcPreparation } from '../cityResources/npc';
import { npcNationPolicy, npcWarLimits } from './policy';
export { NPC_DEFAULT_POLICY } from './policy';
import { basicGeneralNpcCandidates } from '../basicCommands/npc';
import {
  awaitingTroops,
  canLevy,
  hasWarCrew,
  NPC_WAR,
  populationRatio,
  readyToAttack,
  rearCities,
  suppliedFront,
  warFront,
  warRice,
  type WarFront,
} from './war';
import { battleBusy } from '../tactical/world';
import { isTroopLeader } from '../worldEvents/state';
import { npcAssignments } from './assignments';
import { chooseFoundingTurn } from './founding';
import { nationStrategyNpcCandidates } from '../nationStrategy/npc';

export interface NpcCandidate {
  key: string;
  args: Record<string, unknown>;
  score: number;
  reason: string;
  // 점수가 같은 후보 사이에서 뽑힐 비중이다. 없으면 모두 같다.
  weight?: number;
  // 한 번에 옮기는 NPC의 이동이다. 실행하는 쪽이 Actor에 그대로 싣는다.
  warp?: true;
}
export interface NpcDecision {
  chosen: NpcCandidate | null;
  candidates: NpcCandidate[];
}
export interface NpcContext {
  tick?: number;
  unitSet?: Actor['unitSet'];
  convergence?: boolean;
  resolver?: CommandResolver | undefined;
  worldSeed?: string | undefined;
  // 자리를 비운 사람 군주가 맡긴 국가 명령. 있으면 이 가운데서만 고른다.
  delegated?: readonly string[];
  // NPC가 자기 차례에 바로 실행할 판단이다. 지시와 조언에는 켜지 않아 길을 따라 걷는 이동만 나온다.
  warp?: true;
}
type General = DeepReadonly<InitialGeneral>;
const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function chooser(view: WorldView, general: General, context: NpcContext, target: 'general' | 'nation') {
  const candidates: NpcCandidate[] = [];
  const policy = npcNationPolicy(general.nationId === null ? undefined : view.nations[general.nationId]);
  const priority: readonly string[] | undefined = target === 'general' ? policy.generalPriority : policy.nationPriority;
  const fallback = target === 'general' ? 'rest' : 'nation_rest';
  const actor: Actor = {
    generalId: general.id,
    tick: context.tick ?? 0,
    unitSet: context.unitSet,
    target,
    worldSeed: context.worldSeed,
  };
  return {
    add(
      key: string,
      args: Record<string, unknown>,
      score: number,
      reason: string,
      extra: Pick<NpcCandidate, 'weight' | 'warp'> = {},
    ) {
      if (priority && key !== fallback && !priority.includes(key)) return;
      const command = context.resolver ? context.resolver.get(key) : commandRegistry.get(key);
      const parsed = command?.args.safeParse(args);
      if (
        command?.target === target &&
        parsed?.success &&
        !command.check(view, extra.warp ? { ...actor, warp: true } : actor, parsed.data)
      ) {
        const aggression = view.presetRules?.npc.aggression ?? 1;
        const weighted =
          aggression !== 1 && (key === 'attack' || key === 'nation_declare') ? score * aggression : score;
        candidates.push({ key, args, score: weighted, reason, ...extra });
      }
    },
    finish(): NpcCandidate[] {
      if (priority) {
        const scores = candidates.map(({ score }) => score);
        const spread = Math.max(0, ...scores) - Math.min(0, ...scores) + 1;
        for (const candidate of candidates) {
          if (candidate.key !== fallback)
            candidate.score += (priority.length - priority.indexOf(candidate.key)) * spread;
        }
      }
      candidates.sort(
        (a, b) =>
          b.score - a.score || compareText(a.key, b.key) || compareText(JSON.stringify(a.args), JSON.stringify(b.args)),
      );
      return candidates;
    },
  };
}

function decision(candidates: NpcCandidate[], rng: Rng): NpcDecision {
  const best = candidates.filter((c) => c.score === candidates[0]!.score);
  if (!best.some((c) => c.weight !== undefined))
    return { chosen: candidates.length ? rng.pick(best) : null, candidates };
  let draw = rng.next() * best.reduce((sum, c) => sum + (c.weight ?? 1), 0);
  for (const candidate of best) {
    draw -= candidate.weight ?? 1;
    if (draw < 0) return { chosen: candidate, candidates };
  }
  return { chosen: best.at(-1)!, candidates };
}

// 자기 영토의 BFS로 전선까지 한 칸을 고른다. ID 순서로 동률을 고정한다.
function frontlineSteps(view: WorldView, general: General, front: WarFront): number[] {
  const start = view.cities[general.cityKey]!;
  if (front.cities.has(start.cityKey)) return [];
  const queue = start.connections
    .filter((key) => view.cities[key]?.nationId === general.nationId)
    .sort((a, b) => a - b)
    .map((key) => ({ key, first: key, distance: 1 }));
  const seen = new Set([start.cityKey]);
  let distance = Infinity;
  const steps = new Set<number>();
  for (let i = 0; i < queue.length; i++) {
    const item = queue[i]!;
    if (item.distance > distance || seen.has(item.key)) continue;
    seen.add(item.key);
    if (front.cities.has(item.key)) {
      distance = item.distance;
      steps.add(item.first);
      continue;
    }
    for (const key of view.cities[item.key]!.connections) {
      if (!seen.has(key) && view.cities[key]?.nationId === general.nationId)
        queue.push({ key, first: item.first, distance: item.distance + 1 });
    }
  }
  return [...steps].sort((a, b) => a - b);
}

export function chooseGeneralTurn(view: WorldView, general: General, rng: Rng, context: NpcContext = {}): NpcDecision {
  if (general.removedAt !== undefined || general.userId !== null) return { chosen: null, candidates: [] };
  let candidates = generalTurnCandidates(view, general, context);
  const founding = chooseFoundingTurn(view, general, rng, context);
  if (founding !== undefined) return { chosen: founding ?? candidates.at(-1) ?? null, candidates };
  // 원작처럼 나라 군량이 바닥이면 열에 일곱은 이번 달 출병을 쉰다.
  if (
    general.nationId !== null &&
    candidates.some((candidate) => candidate.key === 'attack') &&
    warRice(view, general.nationId) < NPC_WAR.BASE_RICE &&
    rng.next() < NPC_WAR.LOW_RICE_REST
  )
    candidates = candidates.filter((candidate) => candidate.key !== 'attack');
  return decision(candidates, rng);
}

const autoplayCommands = new Set([
  ...DOMESTIC_SPECS.map(({ key }) => key),
  'recruit',
  'train',
  'morale',
  'return',
  'move',
  'attack',
  'heal',
]);

export function chooseAutoplayTurn(view: WorldView, general: General, rng: Rng, context: NpcContext) {
  return decision(
    generalTurnCandidates(view, general, context).filter(({ key }) => autoplayCommands.has(key)),
    rng,
  ).chosen;
}

// 사람 조언도 실제 소유권과 권한을 유지한 채 같은 후보 계산을 쓴다.
export function generalTurnCandidates(view: WorldView, general: General, context: NpcContext = {}): NpcCandidate[] {
  if (general.removedAt !== undefined) return [];
  const stats = commandFiveStats(view, general);
  const militaryScore = stats ? Math.max(stats.leadership, stats.strength) : 0;
  const choice = chooser(view, general, context, 'general');
  choice.add('rest', {}, 0, '실행할 명령이 없으면 쉰다.');
  const nation = general.nationId === null ? undefined : view.nations[general.nationId];
  const policy = npcNationPolicy(nation);
  if (policy.cureThreshold !== undefined && general.injury > policy.cureThreshold)
    choice.add('heal', {}, 300, '부상이 운영 기준을 넘으면 요양한다.');
  const addBasic = (preparing: boolean) => {
    for (const candidate of basicGeneralNpcCandidates(view, general.id, context.tick ?? 0, preparing))
      choice.add(candidate.key, candidate.args, candidate.score, candidate.reason);
  };
  if (general.nationId === null) {
    addBasic(false);
    for (const nation of Object.values(view.nations))
      choice.add('join', { nationId: nation.id }, 100, '재야 장수는 국가에 임관한다.');
    return choice.finish();
  }
  const limits = npcWarLimits(policy);
  const city = view.cities[general.cityKey]!;
  const ownCities = Object.values(view.cities).filter((c) => c.nationId === general.nationId);
  const war = warFront(view, general.nationId, context.tick);
  const front = war.cities.has(city.cityKey);
  const campaign = readCampaignState(view.campaign, view);
  const army = campaign
    ? campaign.units.filter(
        (unit) =>
          unit.ownerId === general.id && unit.troops > 0 && view.generals[unit.commanderId]!.cityKey === city.cityKey,
      )
    : general.crew > 0
      ? [{ troops: general.crew, train: general.train, atmos: general.atmos }]
      : [];
  if (city.nationId !== general.nationId || !city.supplied)
    choice.add('return', {}, 200, '보급이 닿는 자기 국가 수도로 돌아간다.');
  const commander = general.leadership >= limits.minLeadership;
  // 원작은 전쟁 중이면 전선에서 먼 통솔장도 병사를 모아 준비한 뒤 전선으로 옮긴다.
  const preparing = front || (commander && war.preparing);
  const armed = commander && hasWarCrew(general.leadership, army, limits);
  const npc = context.warp === true && general.userId === null;
  // 원작 NPC는 걸어서 전선에 가지 않는다. 병사를 모아 갖춘 뒤 전방워프로 간다. 걷는 길은 조언과 통솔이 모자란 장수에게만 남긴다.
  const walks = !(npc && war.preparing && commander);
  addBasic(preparing);
  for (const spec of DOMESTIC_SPECS) {
    const value = spec.field === 'tech' ? view.nations[general.nationId]!.tech : city[spec.field];
    const max =
      spec.field === 'tech' ? BALANCE.MAX_TECH : spec.field === 'trust' ? BALANCE.MAX_TRUST : city[`${spec.field}Max`];
    choice.add(
      spec.key,
      {},
      (preparing ? 10 : 70) +
        Math.round(20 * (1 - value / Math.max(1, max))) +
        (stats ? domesticStatScore(view, general, spec.key, spec.stat) : 0),
      preparing ? '도시와 국가의 부족한 내정 수치를 채운다.' : '후방에서는 전선 이동보다 부족한 내정을 먼저 채운다.',
    );
  }
  if (npc && commander && war.preparing && city.nationId === general.nationId) {
    // 원작 전방워프. 병력과 훈련을 다 갖춘 장수는 보급되는 전선 도시 한 곳으로 바로 옮긴다.
    if (armed && !front && readyToAttack(general.leadership, army, view.presetRules?.npc.aggression, limits)) {
      for (const cityKey of suppliedFront(view, war))
        if (!battleBusy(view, { cityKeys: [cityKey] }))
          choice.add('move', { cityKey }, 190, '병력을 갖춘 장수는 후방에 머물지 않고 싸울 전선으로 모인다.', {
            warp: true,
          });
    }
    // 원작 후방워프. 지금 도시의 주민이 모자라 병사를 모을 수 없으면 주민이 넉넉한 후방으로 옮긴다.
    if (
      !hasWarCrew(general.leadership, army, limits) &&
      !awaitingTroops(view, city.cityKey, limits) &&
      (populationRatio(city) < limits.safeRecruitRatio || !canLevy(city, general.leadership, limits))
    )
      for (const rear of rearCities(view, general.nationId, war, general.leadership, city.cityKey, limits))
        if (!battleBusy(view, { cityKeys: [rear.cityKey] }))
          choice.add(
            'move',
            { cityKey: rear.cityKey },
            canLevy(city, general.leadership, limits) ? 115 : 140,
            '주민이 모자란 도시를 떠나 병사를 모을 후방으로 옮긴다.',
            { weight: rear.weight, warp: true },
          );
  }
  for (const key of walks ? frontlineSteps(view, general, war) : [])
    choice.add(
      'move',
      { cityKey: key },
      (armed ? 190 : 60) + militaryScore,
      armed
        ? '병력을 갖춘 장수는 후방에 머물지 않고 싸울 전선으로 모인다.'
        : '후방에서 자기 영토를 따라 가까운 전선으로 한 칸 이동한다.',
    );
  if (preparing && city.nationId === general.nationId) {
    for (const candidate of cityNpcPreparation(view, general.id, context))
      choice.add(candidate.key, candidate.args, candidate.score, candidate.reason);
    const battleTroops = army.reduce((sum, unit) => sum + unit.troops, 0);
    if (general.rice < Math.ceil(battleTroops * BALANCE.BATTLE_RICE_PER_CREW) * 3)
      choice.add('trade_rice', { amount: Math.min(1000, general.gold), buy: true }, 115, '출병에 쓸 군량을 마련한다.');
    const assisted = context.convergence !== false && (context.tick ?? 0) >= 50 * 12 * TICKS_PER_MONTH;
    const bonus = assisted ? ownCities.length : 0;
    // 원작처럼 병력, 훈련, 사기를 갖춘 뒤에만 나서고, 갖췄으면 다른 준비보다 출병을 먼저 한다.
    if (readyToAttack(general.leadership, army, view.presetRules?.npc.aggression, limits))
      for (const key of city.connections) {
        if (!war.targets.has(view.cities[key]!.nationId)) continue;
        choice.add(
          'attack',
          { cityKey: key },
          180 + bonus + militaryScore,
          assisted ? '장기전에서는 영토가 넓은 국가의 출병 점수를 높인다.' : '준비한 병력으로 접경 도시를 공격한다.',
        );
      }
  }
  return choice.finish();
}

export function chooseNationTurn(view: WorldView, ruler: General, rng: Rng, context: NpcContext = {}): NpcDecision {
  if (ruler.nationId === null) return { chosen: null, candidates: [] };
  const { delegated } = context;
  if (delegated)
    return decision(
      nationTurnCandidates(view, ruler, context).filter(({ key }) => key === 'nation_rest' || delegated.includes(key)),
      rng,
    );
  if (ruler.userId !== null || !view.nations[ruler.nationId]?.isNpc) return { chosen: null, candidates: [] };
  return decision(nationTurnCandidates(view, ruler, context), rng);
}

export function nationTurnCandidates(view: WorldView, ruler: General, context: NpcContext = {}): NpcCandidate[] {
  const nation = ruler.nationId === null ? undefined : view.nations[ruler.nationId];
  if (ruler.removedAt !== undefined || !nation || ruler.officerLevel !== BALANCE.RULER_LEVEL) return [];
  const choice = chooser(view, ruler, context, 'nation');
  choice.add('nation_rest', {}, 0, '국가 명령이 없으면 쉰다.');
  for (const candidate of nationStrategyNpcCandidates(view, nation.id, context.tick ?? 0))
    choice.add(candidate.key, candidate.args, candidate.score, candidate.reason);
  for (const candidate of cityNpcAllocations(view, nation.id))
    choice.add(candidate.key, candidate.args, candidate.score, candidate.reason);
  const cities = Object.values(view.cities).filter((c) => c.nationId === nation.id);
  const capital = chooseCapital(view, nation.id, ruler.officerLevel);
  for (const cityKey of capital?.cityKeys ?? [])
    choice.add(
      'nation_capital',
      { cityKey },
      capital!.continuing ? 210 : 99,
      capital!.continuing ? '준비하던 천도를 이어 간다.' : '주민이 많고 영토 가운데에 가까운 쪽으로 수도를 옮긴다.',
    );
  const fighting = view.diplomacies.some(
    (d) => (d.nationA === nation.id || d.nationB === nation.id) && (d.state === 'WAR' || d.state === 'DECLARED'),
  );
  if (!fighting) {
    const neighbors = new Set(cities.flatMap((c) => c.connections.map((key) => view.cities[key]!.nationId)));
    for (const id of neighbors) {
      if (id !== null && id !== nation.id && !relation(view, nation.id, id))
        choice.add('nation_declare', { nationId: id }, 100, '교전국이 없어 접경 국가에 선전포고한다.');
    }
  }
  for (const row of npcAssignments(view, ruler, context.tick ?? 0))
    choice.add('nation_assign', { generalId: row.generalId, cityKey: row.cityKey }, row.score, row.reason, {
      weight: row.weight,
    });
  const policy = npcNationPolicy(nation);
  const members = Object.values(view.generals).filter(
    (g) =>
      g.removedAt === undefined &&
      g.nationId === nation.id &&
      !isTroopLeader(view, g.id) &&
      g.activeFromYear <= view.startYear + Math.floor((context.tick ?? 0) / (12 * TICKS_PER_MONTH)),
  );
  for (const [resource, target, reserve, surplus] of [
    ['gold', policy.rewardGoldTarget, policy.reserveGold, policy.seizeGoldAbove],
    ['rice', policy.rewardRiceTarget, policy.reserveRice, policy.seizeRiceAbove],
  ] as const) {
    const label = resource === 'gold' ? '금' : '쌀';
    const available = nation[resource] - (reserve ?? 0);
    const poorest = members.sort((a, b) => a[resource] - b[resource] || a.id - b.id)[0];
    const reward = target === undefined || !poorest ? 0 : Math.min(target - poorest[resource], available);
    const rewardAmount = Math.min(reward, policy.maxReward ?? reward);
    if (
      poorest &&
      target !== undefined &&
      nation[resource] >= target &&
      rewardAmount > 0 &&
      rewardAmount >= (policy.minReward ?? 0)
    )
      choice.add(
        'nation_reward',
        { generalId: poorest.id, resource, amount: rewardAmount },
        50,
        `국고의 ${label}을 자원이 부족한 장수에게 포상한다.`,
      );
    if (surplus === undefined || nation[resource] >= (reserve ?? 0)) continue;
    const richest = members
      .filter((general) => general.userId === null)
      .sort((a, b) => b[resource] - a[resource] || a.id - b.id)[0];
    if (!richest) continue;
    const need = (reserve ?? 0) - nation[resource];
    const seizeAmount = Math.min(richest[resource] - surplus, need, policy.maxReward ?? need);
    if (seizeAmount > 0 && seizeAmount >= (policy.minReward ?? 0))
      choice.add(
        'nation_seize',
        { generalId: richest.id, resource, amount: seizeAmount },
        55,
        `국고가 모자라 NPC 장수의 남는 ${label}을 거둔다.`,
      );
  }
  return choice.finish();
}
