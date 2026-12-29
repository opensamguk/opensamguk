import type { Rng } from '@opensamguk/shared';
import { z } from 'zod';
import { DOMESTIC_SPECS } from '../commands/domestic/investment';
import type { WorldState } from '../model/world';

export const STAT_UPGRADE_LIMIT = 30;
const maximumStat = 255;
const counter = z
  .number()
  .int()
  .min(0)
  .max(STAT_UPGRADE_LIMIT - 1);
const counters = z.strictObject({ leadership: counter, strength: counter, intel: counter });
export type StatExperience = z.infer<typeof counters>;
export const emptyStatExperience: Readonly<StatExperience> = Object.freeze({ leadership: 0, strength: 0, intel: 0 });

export function storedStatExperience(value: unknown) {
  return value == null ? {} : { statExperience: counters.parse(value) };
}

// core2026 c81d304, reservedTurnHandler.ts and general action definitions. MIT (c) 2025 devsam.
const militaryExperience: Record<string, { stat: keyof StatExperience; amount: number }> = Object.fromEntries([
  ...[
    'move',
    'return',
    'recruit',
    'conscript',
    'train',
    'morale',
    'spy',
    'invite',
    'donate',
    'troop_gather',
    'incite',
  ].map((key) => [key, { stat: 'leadership', amount: 1 }] as const),
  ['convert_proficiency', { stat: 'leadership', amount: 2 }],
  ['sabotage', { stat: 'strength', amount: 1 }],
  ['plunder', { stat: 'strength', amount: 1 }],
  ['fire_attack', { stat: 'intel', amount: 1 }],
]);

// 통솔, 무력, 지력을 가중치로 삼아 한 능력치를 고른다(che_군량매매, che_물자조달, che_인재탐색, che_단련).
export function pickStat(general: Readonly<Record<keyof StatExperience, number>>, rng: Rng): keyof StatExperience {
  const stats = ['leadership', 'strength', 'intel'] as const;
  let pick = rng.next() * stats.reduce((sum, stat) => sum + general[stat], 0);
  for (const stat of stats) {
    if (pick <= general[stat]) return stat;
    pick -= general[stat];
  }
  return 'intel';
}

export function growCommandStat(state: WorldState, generalId: number, command: string, rng: Rng) {
  const domestic = DOMESTIC_SPECS.find(({ key }) => key === command);
  const gain = domestic
    ? { stat: domestic.stat, amount: 1 }
    : Object.hasOwn(militaryExperience, command)
      ? militaryExperience[command]
      : command === 'trade_rice'
        ? { stat: pickStat(state.generals[generalId]!, rng), amount: 1 }
        : undefined;
  if (gain) addStatExperience(state, generalId, gain.stat, gain.amount);
}

export function addStatExperience(
  state: WorldState,
  generalId: number,
  stat: keyof StatExperience,
  amount: number,
): void {
  const general = state.generals[generalId]!;
  const experience = { ...(general.statExperience ?? emptyStatExperience) };
  experience[stat] += amount;
  if (experience[stat] >= STAT_UPGRADE_LIMIT) {
    experience[stat] -= STAT_UPGRADE_LIMIT;
    const cap = general.politics !== undefined ? 100 : maximumStat;
    if (general[stat] < cap) general[stat]++;
  }
  general.statExperience = experience;
}
