import type { WorldState } from '../model/world';
import type { SuccessionMode } from '../lineage/succession';
import { availableRareEquipmentTools, rareEquipmentCatalog } from './config';
import { readEquipmentState } from './state';

// 호출자가 복제한 상태만 바꾼다. 사람의 겹치는 칸은 판매 후 다시 계승하도록 보류한다.
export function inheritEquipment(world: WorldState, fromId: number, toId: number | null, mode: SuccessionMode) {
  const state = readEquipmentState(world.equipment, world),
    from = state.generals[String(fromId)],
    to = toId === null ? undefined : state.generals[String(toId)];
  const rareEquipment = [...rareEquipmentCatalog(state.config), ...availableRareEquipmentTools(state.config)];
  const itemKey = (slots: typeof from, slot: (typeof rareEquipment)[number]['slot']) =>
    slot === 'tool' ? slots?.tool?.key : slots?.[slot];
  if (
    mode === 'HUMAN' &&
    from &&
    to &&
    Object.keys(from).some(
      (slot) =>
        Object.hasOwn(to, slot) &&
        !rareEquipment.some(
          (item) =>
            item.slot === slot && (itemKey(from, item.slot) === item.key || itemKey(to, item.slot) === item.key),
        ),
    )
  )
    return false;
  if (toId !== null && from) {
    const equipped = { ...from, ...to };
    // 후계자가 명품을 지녔으면 제 것을 모두 지키고 물려주는 이의 명품은 세상에 풀린다.
    if (rareEquipment.some(({ slot, key }) => itemKey(to, slot) === key))
      for (const { key, slot } of rareEquipment)
        if (itemKey(equipped, slot) === key && itemKey(to, slot) !== key) delete equipped[slot];
    state.generals[String(toId)] = equipped;
  }
  delete state.generals[String(fromId)];
  world.equipment = state;
  return true;
}
