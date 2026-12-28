import type { WorldState } from '../model/world';

// 자기 나라 도시에 돌아와 멈춘 부곡은 원정이 끝난 것이므로 남은 원정 보급을 푼다.
// 돌아온 것이 아니라 점령해 머문 도시(returned = false)는 원작의 보급 도시처럼 수도와 이어졌을 때만 푼다.
// 관문과 전장에는 새로 실을 창고가 없어 남은 보급을 그대로 둔다.
export function endExpeditionAtHome(state: WorldState, commanderIds: Iterable<number>, returned = true): void {
  const ids = new Set(commanderIds);
  for (const unit of state.campaign?.units ?? []) {
    if (!unit.supply || !ids.has(unit.commanderId)) continue;
    const commander = state.generals[unit.commanderId]!,
      city = state.cities[commander.cityKey];
    if (
      !commander.movePath?.length &&
      city &&
      (returned || city.supplied || unit.supply.originCityKey === city.cityKey) &&
      commander.nationId !== null &&
      city.nationId === commander.nationId &&
      city.kind !== 'PASS' &&
      city.kind !== 'FIELD'
    )
      delete unit.supply;
  }
}
