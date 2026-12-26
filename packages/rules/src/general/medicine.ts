import { rngFor } from '@opensamguk/shared';
import type { WorldState } from '../model/world';
import { combatSpecialty, combatSpecialtyKey } from './combatSpecialty';

const HEAL_CHANCE = 0.5;
const PATIENT_INJURY = 10;

export type Medicine = { self: boolean; patients: number[] };

// core2026 c81d304, packages/logic/src/triggers/generalTriggers/che_도시치료.ts (MIT).
// 의술 장수는 턴을 시작할 때 자신을 고치고 같은 도시 장수를 절반 확률로 고친다. 적 장수도 고친다.
export function applyPreTurnMedicine(
  state: WorldState,
  generalId: number,
  seed: string,
  tick: number,
): { state: WorldState; medicine?: Medicine } {
  const general = state.generals[generalId]!;
  if (combatSpecialty(combatSpecialtyKey(general))?.name !== '의술') return { state };
  const rng = rngFor(seed, 'medicine', tick, generalId);
  const patients = Object.values(state.generals)
    .filter(
      (other) =>
        other.id !== generalId &&
        other.removedAt === undefined &&
        other.cityKey === general.cityKey &&
        other.injury > PATIENT_INJURY &&
        (general.nationId !== null || other.nationId === null),
    )
    .sort((a, b) => a.id - b.id)
    .filter(() => rng.next() < HEAL_CHANCE)
    .map((other) => other.id);
  const self = general.injury > 0;
  if (!self && patients.length === 0) return { state };
  const next = structuredClone(state);
  for (const id of self ? [generalId, ...patients] : patients) next.generals[id]!.injury = 0;
  return { state: next, medicine: { self, patients } };
}
