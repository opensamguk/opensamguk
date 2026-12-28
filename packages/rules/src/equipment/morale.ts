import type { WorldState, WorldView } from '../model/world';
import { MORALE_TOOL, TRAINING_TOOL, hasMoraleTool } from './config';

// Apply only to a participant in an actual battle. The command owns this cloned state.
export function useBattleTool(state: WorldState, generalId: number, force: { atmos: number; train: number }) {
  const boost = battleToolBoost(state, generalId);
  if (!boost) return;
  force.atmos = Math.min(100, force.atmos + (boost.morale ?? 0));
  force.train = Math.min(100, force.train + (boost.train ?? 0));
  consumeBattleTool(state, generalId);
}

/** 지닌 도구가 전투에서 올리는 사기나 훈련. 쓰지는 않는다. */
export function battleToolBoost(state: WorldView, generalId: number): { morale?: number; train?: number } | undefined {
  const equipment = state.equipment;
  const key = equipment?.generals[generalId]?.tool?.key;
  if (!equipment || !key) return;
  if (key === MORALE_TOOL.key && hasMoraleTool(equipment.config)) return { morale: MORALE_TOOL.morale };
  if (key === TRAINING_TOOL.key && 'fullRareEquipment' in equipment.config) return { train: TRAINING_TOOL.train };
}

export function consumeBattleTool(state: WorldState, generalId: number) {
  const equipment = state.equipment!;
  const remaining = { ...equipment.generals[generalId]! };
  delete remaining.tool;
  if (Object.keys(remaining).length > 0) equipment.generals[generalId] = remaining;
  else delete equipment.generals[generalId];
}
