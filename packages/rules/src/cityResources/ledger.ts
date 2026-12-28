import { z } from 'zod';
import { campaignUnitSchema, type CampaignUnitState } from '../campaign/state';
import { mixDrill } from '../commands/statScores';
import type { DeepReadonly } from '../model/world';
import { addForce, takeForce } from './exempt';
import { CITY_RESOURCE_MAX, cityResourceSchema, type CityResourceState } from './state';

const positive = z.number().int().min(1).max(CITY_RESOURCE_MAX);

function checkTroops(current: number, amount: number): void {
  if (current + amount > CITY_RESOURCE_MAX) throw new RangeError('병력 수량 한도를 넘었습니다.');
}

// 비용·인구·소속·상한 검사는 호출자가 같은 상태 변경 경계에서 수행한다.
export function recruitCityGarrison(
  value: DeepReadonly<CityResourceState>,
  crewType: number,
  amount: number,
  drill: number,
  exempt = 0,
): CityResourceState {
  positive.parse(crewType);
  positive.parse(amount);
  const city = cityResourceSchema.parse(value);
  const row = city.garrison.find((entry) => entry.crewType === crewType);
  if (row) {
    checkTroops(row.troops, amount);
    for (const field of ['train', 'atmos'] as const) row[field] = mixDrill(row.troops, row[field], amount, drill);
    addForce(row, amount, exempt);
  } else
    city.garrison.push({
      crewType,
      troops: amount,
      train: drill,
      atmos: drill,
      ...(exempt > 0 ? { exempt } : {}),
    });
  city.garrison = city.garrison.filter((entry) => entry.troops > 0);
  return cityResourceSchema.parse(city);
}

export function allocateCityGarrison(
  cityValue: DeepReadonly<CityResourceState>,
  unitValue: DeepReadonly<CampaignUnitState>,
  crewType: number,
  amount: number,
): { city: CityResourceState; unit: CampaignUnitState } {
  positive.parse(crewType);
  positive.parse(amount);
  const city = cityResourceSchema.parse(cityValue);
  const unit = campaignUnitSchema.parse(unitValue);
  const row = city.garrison.find((entry) => entry.crewType === crewType);
  if (!row || row.troops < amount) throw new RangeError('배속할 도시 병력이 부족합니다.');
  if (unit.crewType !== crewType) throw new Error('도시 병사와 부곡의 병종이 다릅니다.');
  checkTroops(unit.troops, amount);
  for (const field of ['train', 'atmos'] as const) unit[field] = mixDrill(unit.troops, unit[field], amount, row[field]);
  addForce(unit, amount, takeForce(row, amount));
  city.garrison = city.garrison.filter((entry) => entry.troops > 0);
  return { city: cityResourceSchema.parse(city), unit: campaignUnitSchema.parse(unit) };
}
