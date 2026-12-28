import { commandLeadership } from '../general/combatSpecialty';
import { BALANCE } from '../balance';
import { affordableRecruits, recruitCost } from '../commands/statScores';
import type { DeepReadonly, WorldState, WorldView } from '../model/world';
import type { NpcCandidate, NpcContext } from '../npc';
import { npcNationPolicy, npcWarLimits } from '../npc/policy';
import { canLevy, hasWarCrew, populationRatio } from '../npc/war';
import { readCampaignState } from '../campaign/state';
import { readCityResourcesState } from './state';
import { missingGoodsGold, recruitGoods } from '../logistics/costs';
import { crewContext, crewTypeFailure } from '../world/crewRequirements';
import { isTroopLeader } from '../worldEvents/state';

const candidate = (key: string, args: Record<string, unknown>, score: number, reason: string): NpcCandidate => ({
  key,
  args,
  score,
  reason,
});
// 뽑은 병사를 출병 기준까지 훈련하고 사기를 올릴 만큼의 개인 금은 모병에 쓰지 않는다.
const RECRUIT_PURSE_RESERVE = BALANCE.DRILL_COST * 10;
// 도시 병사는 배속할 만큼만 가르친다. 출병 기준까지는 부곡을 받은 장수가 마저 끌어올린다.
const GARRISON_DRILL = { train: 60, morale: 70 } as const;
const garrisonDrill = ({ trainingTarget, moraleTarget }: ReturnType<typeof npcNationPolicy>) => ({
  train: Math.min(GARRISON_DRILL.train, trainingTarget),
  morale: Math.min(GARRISON_DRILL.morale, moraleTarget),
});

export function cityNpcRecruitPlan(
  view: WorldView,
  generalId: number,
  context: Pick<NpcContext, 'unitSet' | 'tick'>,
  prepared: {
    resources: DeepReadonly<NonNullable<WorldState['cityResources']>['cities'][string]>;
    army: DeepReadonly<NonNullable<WorldState['campaign']>['units'][number]> | undefined;
  },
) {
  const general = view.generals[generalId]!,
    city = view.cities[general.cityKey]!;
  const { resources, army } = prepared;
  const policy = npcNationPolicy(general.nationId === null ? undefined : view.nations[general.nationId]);
  const requirements = crewContext(view, { generalId, tick: context.tick ?? 0 });
  const preferred = context.unitSet?.crewTypes.find(
    (row) => row.id === (army?.crewType ?? general.crewType) && row.armType > 0,
  );
  const existingTroops =
    (army?.troops ?? 0) + (resources.garrison.find((row) => row.crewType === preferred?.id)?.troops ?? 0);
  const type =
    preferred && (existingTroops > 0 || !crewTypeFailure(preferred, requirements))
      ? preferred
      : context.unitSet?.crewTypes
          .filter((row) => row.armType > 0 && !crewTypeFailure(row, requirements))
          .sort((a, b) => a.id - b.id)[0];
  if (!type) return null;
  const row = resources.garrison.find((entry) => entry.crewType === type.id);
  const limits = npcWarLimits(policy);
  // 안전한 주민 비율은 국가가 정했을 때만 모집을 막는다. 후방을 고를 때는 기본 비율을 쓴다.
  const levied =
    (row?.troops ?? 0) < Math.max(1, limits.minCrew) &&
    canLevy(city, general.leadership, limits) &&
    (policy.safeRecruitPopulationPercent === undefined || populationRatio(city) >= limits.safeRecruitRatio);
  return {
    general,
    city,
    resources,
    army,
    type,
    row,
    policy,
    recruitable: crewTypeFailure(type, requirements) === null,
    // 원작 징병처럼 이끌 수 있는 만큼 한 번에 모은다. 싸울 만한 수가 이미 도시에 있거나 주민이 모자라면 모으지 않는다.
    limit: levied
      ? Math.max(
          0,
          Math.min(
            Math.min(commandLeadership(general) * BALANCE.CREW_PER_LEADERSHIP, policy.recruitTarget) -
              (row?.troops ?? 0),
            city.population,
          ),
        )
      : 0,
    limits,
  };
}

export function cityNpcPreparation(view: WorldView, generalId: number, context: NpcContext): NpcCandidate[] {
  const generalView = view.generals[generalId]!;
  const resourcesView = readCityResourcesState(view.cityResources, view).cities[String(generalView.cityKey)]!;
  const owned = readCampaignState(view.campaign, view)
    .units.filter((unit) => unit.ownerId === generalId)
    .sort((a, b) => a.id - b.id);
  const plan = cityNpcRecruitPlan(view, generalId, context, {
    resources: resourcesView,
    army: owned[0],
  });
  if (!plan) return [];
  const { general, city, resources, type, row, limit, limits, recruitable, policy } = plan;
  const drill = garrisonDrill(policy);
  const present = owned.filter(
    (unit) => unit.troops > 0 && view.generals[unit.commanderId]!.cityKey === general.cityKey,
  );
  const choices: NpcCandidate[] = [];
  if (row?.troops) {
    if (row.atmos < drill.morale)
      choices.push(
        candidate(
          'morale',
          { target: 'city', crewType: type.id },
          170,
          '배속하거나 수비하기 전에 도시 병사의 사기를 높인다.',
        ),
      );
    else if (row.train < drill.train)
      choices.push(
        candidate(
          'train',
          { target: 'city', crewType: type.id },
          160,
          '배속하거나 수비하기 전에 도시 병사를 훈련한다.',
        ),
      );
  }
  // 이미 이끄는 병력이 충분하면 더 모으지 않는다. 새 병사를 섞으면 훈련과 사기가 도로 떨어진다.
  if (recruitable && limit > 0 && !hasWarCrew(general.leadership, present, limits)) {
    const config = view.logistics?.config,
      stock = view.logistics?.cities[String(city.cityKey)];
    if (!config || !stock) throw new Error('NPC의 물류 모집 비용 또는 거점 재고가 없습니다.');
    // 모자란 물자를 사는 값까지 도시 금과 개인 금으로 낼 수 있는 가장 많은 인원을 찾는다. 훈련에 쓸 개인 금은 남긴다.
    const funds = resources.gold + Math.max(0, general.gold - RECRUIT_PURSE_RESERVE);
    const affordable = (troops: number) =>
      recruitCost(view, general, troops, type.cost, false, type.armType) +
        missingGoodsGold(config.trade, stock, recruitGoods(config, type.armType, troops)) <=
      funds;
    let amount = affordableRecruits(view, { ...general, gold: funds }, type.cost, limit, type.armType);
    if (amount > 0 && !affordable(amount)) {
      let low = 0;
      while (low + 1 < amount) {
        const middle = Math.floor((low + amount) / 2);
        if (affordable(middle)) low = middle;
        else amount = middle;
      }
      amount = low;
    }
    if (amount > 0)
      choices.push(
        candidate(
          'recruit',
          { amount, crewType: type.id },
          120,
          '부족한 도시 수비병을 도시 금으로 모집하고 모자라면 개인 금을 보탠다.',
        ),
      );
  }
  // 원작 전투 준비와 같이 함께 출병할 부곡을 모두 출병 기준까지 끌어올린다.
  const dispirited = present.find((unit) => unit.atmos < limits.morale),
    untrained = present.find((unit) => unit.train < limits.train);
  if (dispirited) choices.push(candidate('morale', { unitId: dispirited.id }, 175, '출병할 부곡의 사기를 회복한다.'));
  else if (untrained) choices.push(candidate('train', { unitId: untrained.id }, 165, '출병할 부곡을 훈련한다.'));
  return choices;
}

export function cityNpcAllocations(view: WorldView, nationId: number): NpcCandidate[] {
  const ledger = readCityResourcesState(view.cityResources, view),
    campaign = readCampaignState(view.campaign, view);
  const choices: NpcCandidate[] = [];
  const policy = npcNationPolicy(view.nations[nationId]);
  const { minLeadership } = npcWarLimits(policy),
    drill = garrisonDrill(policy);
  const targets = [
    ...campaign.units,
    ...Object.values(view.generals)
      .filter(
        (general) =>
          general.nationId === nationId &&
          general.userId === null &&
          !isTroopLeader(view, general.id) &&
          !campaign.units.some((unit) => unit.ownerId === general.id),
      )
      .flatMap((general) =>
        (ledger.cities[String(general.cityKey)]?.garrison ?? []).map((row) => ({
          id: 0,
          ownerId: general.id,
          commanderId: general.id,
          troops: 0,
          crewType: row.crewType,
        })),
      ),
  ];
  for (const unit of targets) {
    const owner = view.generals[unit.ownerId]!,
      commander = view.generals[unit.commanderId]!;
    if (owner.nationId !== nationId || commander.nationId !== nationId || owner.cityKey !== commander.cityKey) continue;
    const city = view.cities[owner.cityKey]!;
    if (city.nationId !== nationId || commander.leadership < minLeadership) continue;
    const row = ledger.cities[String(city.cityKey)]!.garrison.find((entry) => entry.crewType === unit.crewType);
    if (!row || row.train < drill.train || row.atmos < drill.morale) continue;
    const capacity = commandLeadership(commander) * BALANCE.CREW_PER_LEADERSHIP;
    const commanded = campaign.units
      .filter((entry) => entry.commanderId === commander.id)
      .reduce((sum, entry) => sum + entry.troops, 0);
    const amount = Math.min(row.troops, Math.min(capacity, policy.recruitTarget) - unit.troops, capacity - commanded);
    if (amount > 0)
      choices.push(
        candidate(
          'nation_city_allocate',
          {
            cityKey: city.cityKey,
            unitId: unit.id || 'new',
            ...(unit.id ? {} : { recipientId: owner.id }),
            crewType: unit.crewType,
            amount,
          },
          180,
          '준비를 마친 도시 병사를 모여 있는 부곡에 한 번 배속한다.',
        ),
      );
  }
  return choices;
}
