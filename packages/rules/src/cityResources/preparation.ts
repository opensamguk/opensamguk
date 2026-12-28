import { z } from 'zod';
import { addGeneralProficiency } from '../general/proficiency';
import { BALANCE } from '../balance';
import { ownCity } from '../commands/support';
import { drillGain, mixDrill, recruitCost } from '../commands/statScores';
import { commandLeadership, recruitedForce } from '../general/combatSpecialty';
import type { Actor, Failure } from '../commands/types';
import { cloneWorld } from '../model/clone';
import type { WorldView } from '../model/world';
import { readCampaignState } from '../campaign/state';
import { addForce } from './exempt';
import { recruitCityGarrison } from './ledger';
import { CITY_RESOURCE_MAX, readCityResourcesState } from './state';
import { consumeCityGoods, recruitGoods } from '../logistics/consumption';
import { crewContext, crewTypeFailure } from '../world/crewRequirements';
import { campaignRecruitArgs } from '../campaign/preparation';

const positive = z.number().int().min(1).max(1_000_000);
export const cityRecruitArgs = z.strictObject({ amount: positive, crewType: positive });
export const cityDrillArgs = z.strictObject({ target: z.literal('city'), crewType: positive });
export type CityPreparationKey = 'recruit' | 'conscript' | 'train' | 'morale';

export function applyCityUnitRecruitment(view: WorldView, actor: Actor, key: 'recruit' | 'conscript', value: unknown) {
  const fail = (code: Failure['code'], message: string) => ({ ok: false as const, code, message });
  const parsed = campaignRecruitArgs.safeParse(value);
  if (!parsed.success || parsed.data.unitId === undefined) return fail('BAD_ARGS', '모집할 부곡을 선택하세요.');
  const args = parsed.data;
  const owner = view.generals[actor.generalId];
  if (!owner) return fail('NO_ACTOR', '장수가 없습니다.');
  const campaign = readCampaignState(view.campaign, view);
  let unit =
    args.unitId === 'new'
      ? undefined
      : campaign.units.find((row) => row.id === args.unitId && row.ownerId === owner.id);
  if (args.unitId !== 'new' && !unit) return fail('BAD_TARGET', '자기 부곡을 선택하세요.');
  if (unit?.supply) return fail('BAD_STATE', '귀환을 마친 뒤 부곡 병력을 보충하세요.');
  if (unit && unit.crewType !== args.crewType) return fail('BAD_ARGS', '같은 병종을 선택하세요.');
  const commander = view.generals[unit?.commanderId ?? owner.id]!;
  if (commander.cityKey !== owner.cityKey) return fail('BAD_STATE', '지휘관과 같은 거점에 모여야 합니다.');
  const commanded = campaign.units
    .filter((row) => row.commanderId === commander.id)
    .reduce((sum, row) => sum + row.troops, 0);
  if (commanded + args.amount > commandLeadership(commander) * BALANCE.CREW_PER_LEADERSHIP)
    return fail('AT_MAX', '지휘관이 거느릴 수 있는 병력을 넘습니다.');
  if (campaign.revision === CITY_RESOURCE_MAX || (!unit && campaign.nextUnitId === CITY_RESOURCE_MAX))
    return fail('BAD_STATE', '부곡 변경 번호 한도를 넘었습니다.');
  const recruited = applyCityPreparation(view, actor, key, { amount: args.amount, crewType: args.crewType });
  if (!recruited.ok) return recruited;
  // 모집 비용·인구·물자는 도시 준비 규칙을 쓰고 새 병력만 선택 부곡으로 직접 보낸다.
  recruited.state.cityResources!.cities[String(owner.cityKey)]!.garrison = structuredClone(
    view.cityResources!.cities[String(owner.cityKey)]!.garrison,
  ) as NonNullable<typeof recruited.state.cityResources>['cities'][string]['garrison'];
  if (!unit) {
    unit = {
      id: campaign.nextUnitId++,
      ownerId: owner.id,
      commanderId: owner.id,
      troops: 0,
      crewType: args.crewType,
      train: 0,
      atmos: 0,
    };
    campaign.units.push(unit);
  }
  const { drill, usesPopulation } = recruitedForce(owner, key === 'conscript');
  for (const field of ['train', 'atmos'] as const) unit[field] = mixDrill(unit.troops, unit[field], args.amount, drill);
  addForce(unit, args.amount, usesPopulation ? 0 : args.amount);
  campaign.revision++;
  recruited.state.campaign = readCampaignState(campaign, recruited.state);
  return {
    ...recruited,
    text: `부곡${unit.id} ${key === 'conscript' ? '징병' : '모병'} ${args.amount}명${recruited.costNote}`,
  };
}

const ownGoldNote = (own: number) => (own > 0 ? `, 개인 금 ${own.toLocaleString('ko-KR')} 보탬` : '');

export function applyCityPreparation(view: WorldView, actor: Actor, key: CityPreparationKey, value: unknown) {
  const fail = (code: Failure['code'], message: string) => ({ ok: false as const, code, message });
  const armyTypes = actor.unitSet?.crewTypes.filter((row) => row.armType > 0).map((row) => row.id);
  const ledger = readCityResourcesState(view.cityResources, view, armyTypes);
  readCampaignState(view.campaign, view);
  if (Object.values(view.generals).some((general) => general.crew !== 0))
    throw new Error('도시·부곡 원장 밖에 중복된 장수 병력이 있습니다.');
  const recruiting = key === 'recruit' || key === 'conscript';
  const parsed = (recruiting ? cityRecruitArgs : cityDrillArgs).safeParse(value);
  if (!parsed.success) return fail('BAD_ARGS', '도시 군사 명령에 넣은 값을 다시 봐 주세요.');
  const failure = ownCity(view, actor);
  if (failure) return { ok: false as const, ...failure };
  const general = view.generals[actor.generalId]!;
  if (view.cities[general.cityKey]!.kind === 'FIELD')
    return fail('BAD_TARGET', '전장에서는 도시 병력을 준비할 수 없습니다.');
  const crewType = actor.unitSet?.crewTypes.find((row) => row.id === parsed.data.crewType && row.armType > 0);
  if (!crewType) return fail('NO_UNIT_SET', '모집하거나 준비할 수 없는 병종입니다.');
  if (recruiting) {
    const requirement = crewTypeFailure(crewType, crewContext(view, actor));
    if (requirement) return { ok: false as const, ...requirement };
  }
  const state = cloneWorld(view);
  state.cityResources = ledger;
  const city = state.cities[general.cityKey]!,
    resource = ledger.cities[String(general.cityKey)]!;
  let text: string,
    costNote = '';
  if (recruiting) {
    const { amount } = cityRecruitArgs.parse(value);
    const { drill, usesPopulation } = recruitedForce(general, key === 'conscript');
    if (usesPopulation && city.population < amount) return fail('NO_POPULATION', '도시 인구가 부족합니다.');
    const cost = recruitCost(view, general, amount, crewType.cost, key === 'conscript', crewType.armType);
    // 도시 금을 먼저 쓰고 모자란 만큼은 명령한 장수의 개인 금으로 보탠다(D-117).
    const funds = resource.gold + general.gold;
    if (funds < cost) return fail('NO_GOLD', '도시 금과 개인 금을 합쳐도 모집 비용이 모자랍니다.');
    const troops = resource.garrison.reduce((total, row) => total + row.troops, 0);
    if (amount > CITY_RESOURCE_MAX - troops) return fail('AT_MAX', '도시에 둘 수 있는 병력을 넘었습니다.');
    if (!view.logistics) throw new Error('물류 판의 재고가 없습니다.');
    const goods = recruitGoods(view.logistics.config, crewType.armType, amount);
    const spent = consumeCityGoods(view, city.cityKey, goods, funds - cost);
    if (!spent.ok) return spent;
    state.logistics = spent.logistics;
    const total = cost + spent.gold,
      own = Math.max(0, total - resource.gold);
    state.generals[general.id]!.gold -= own;
    const recruited = recruitCityGarrison(resource, crewType.id, amount, drill, usesPopulation ? 0 : amount);
    recruited.gold -= total - own;
    ledger.cities[String(general.cityKey)] = recruited;
    if (usesPopulation) city.population -= amount;
    if (key === 'conscript') {
      city.trust = Math.max(0, city.trust - BALANCE.CONSCRIPT_TRUST_LOSS);
      addGeneralProficiency(state.generals[general.id]!, crewType.armType, amount);
    }
    costNote = `${spent.gold > 0 ? `, 모자란 물자 구입에 금 ${spent.gold.toLocaleString('ko-KR')}` : ''}${ownGoldNote(own)}`;
    text = `${key === 'conscript' ? '징병' : '모병'}: 도시 수비병 ${amount}명 모집${costNote}`;
  } else {
    const row = resource.garrison.find((entry) => entry.crewType === crewType.id);
    if (!row || row.troops === 0) return fail('NO_CREW', '준비할 도시 수비병이 없습니다.');
    const field = key === 'morale' ? 'atmos' : 'train';
    if (row[field] >= 100) return fail('AT_MAX', '이미 최대치입니다.');
    // 모집과 같이 도시 금을 먼저 쓰고 모자란 만큼은 명령한 장수의 개인 금으로 보탠다(D-127).
    const own = Math.max(0, BALANCE.DRILL_COST - resource.gold);
    if (general.gold < own) return fail('NO_GOLD', '도시 금과 개인 금을 합쳐도 비용이 모자랍니다.');
    resource.gold -= BALANCE.DRILL_COST - own;
    state.generals[general.id]!.gold -= own;
    const before = row[field];
    row[field] = Math.min(100, before + drillGain(view, general, key === 'morale', row.troops));
    addGeneralProficiency(state.generals[general.id]!, crewType.armType, row[field] - before);
    text = `도시 수비병 ${key === 'morale' ? '사기진작' : '훈련'}: ${row[field]}${ownGoldNote(own)}`;
  }
  readCityResourcesState(ledger, state, armyTypes);
  return { ok: true as const, state, text, costNote };
}
