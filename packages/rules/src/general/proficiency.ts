import { z } from 'zod';
import type { WorldState } from '../model/world';

export const GENERAL_PROFICIENCY_FEATURE = 'general-proficiency-v1';
const max = 2_147_483_647;
export const proficiencySchema = z.record(z.string().regex(/^[1-9][0-9]*$/), z.number().int().min(0).max(max));
export type GeneralProficiency = z.infer<typeof proficiencySchema>;
const thresholds = [
  0, 350, 1375, 3500, 7125, 12650, 20475, 31000, 44625, 61750, 82775, 108100, 138125, 173250, 213875, 260400, 313225,
  372750, 439375, 513500, 595525, 685850, 784875, 893000, 1010625, 1138150, 1275975,
];
const grades = ['F', 'E', 'D', 'C', 'B', 'A', 'S', 'Z', 'EX'].flatMap((letter) => [letter + '-', letter, letter + '+']);

const proficiencyLevel = (value: number) =>
  Math.max(
    0,
    thresholds.findLastIndex((limit) => value >= limit),
  );

export function proficiencyDamageFactor(attack: number, defense: number) {
  return 1 + (proficiencyLevel(attack) - proficiencyLevel(defense)) / 55;
}

export function proficiencyGrade(value: number) {
  const index = proficiencyLevel(value);
  const floor = thresholds[index]!;
  const next = thresholds[index + 1];
  return {
    value,
    grade: grades[index]!,
    nextGrade: grades[index + 1] ?? null,
    progress: next === undefined ? 100 : ((value - floor) * 100) / (next - floor),
    overall: Math.min(100, (value * 100) / thresholds.at(-1)!),
  };
}

export function proficiencyByArmType(armTypes: Record<string, string>, proficiency?: GeneralProficiency) {
  return Object.entries(armTypes)
    .map(([armType, name]) => ({ armType: Number(armType), name }))
    .filter(({ armType }) => armType > 0)
    .sort((a, b) => a.armType - b.armType)
    .map(({ armType, name }) => ({ armType, name, ...proficiencyGrade(proficiency?.[armType] ?? 0) }));
}

export function storedGeneralProficiency(raw: unknown) {
  if (raw == null) return {};
  return { proficiency: proficiencySchema.parse(raw) };
}

export function addGeneralProficiency(general: WorldState['generals'][number], armType: number, amount: number) {
  raiseProficiency(general, armType, Math.floor(armType === 4 || armType === 5 ? amount * 0.9 : amount));
}

/** 귀병과 차병의 감소 없이 그대로 더한다. 원작 단련이 이렇게 쌓는다. */
export function raiseProficiency(general: WorldState['generals'][number], armType: number, gain: number) {
  if (armType <= 0 || gain <= 0) return;
  // 얕게 복사한 장수도 받으므로 숙련 표를 새로 만들어 원래 상태를 지킨다.
  general.proficiency = {
    ...general.proficiency,
    [armType]: Math.min(max, (general.proficiency?.[armType] ?? 0) + gain),
  };
}

export function proficiencyConversion(source: number, target: number) {
  const cut = Math.floor(source * 0.4);
  const gain = Math.min(max - target, Math.floor(cut * 0.9));
  return { cut, gain, source: source - cut, target: target + gain };
}
