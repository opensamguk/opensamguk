import { z } from 'zod';
import { basicLedgerSchema } from '../basicCommands/state';
import { TICKS_PER_MONTH } from '../clock/constants';

export const NATION_STRATEGY_FEATURE = 'nation-strategy-v1';
export const STRATEGY_KEYS = [
  'nation_mobilize',
  'nation_rivalry',
  'nation_raid',
  'nation_desperate',
  'nation_flood',
  'nation_false_report',
  'nation_volunteers',
  'nation_tit_for_tat',
] as const;
export type StrategyKey = (typeof STRATEGY_KEYS)[number];
const month = z.number().int().nonnegative();
export const nationStrategySchema = z.strictObject({
  version: z.literal(1),
  nations: z.record(
    z
      .string()
      .regex(/^[1-9]\d*$/)
      .refine((key) => Number.isSafeInteger(Number(key))),
    z.strictObject({
      strategicUntil: month,
      commands: z.strictObject({
        nation_mobilize: month.optional(),
        nation_rivalry: month.optional(),
        nation_raid: month.optional(),
        nation_desperate: month.optional(),
        nation_flood: month.optional(),
        nation_false_report: month.optional(),
        nation_volunteers: month.optional(),
        nation_tit_for_tat: month.optional(),
      }),
    }),
  ),
  // 기본 명령 18개의 원장. 이 기능 없이 만든 월드에는 칸 자체가 없다.
  basic: basicLedgerSchema.optional(),
});
export type NationStrategyState = z.infer<typeof nationStrategySchema>;
export const initialNationStrategy = (): NationStrategyState => ({ version: 1, nations: {} });
export function strategyMonth(tick: number) {
  return Math.floor(month.parse(tick) / TICKS_PER_MONTH);
}
export function readNationStrategy(value: unknown) {
  return nationStrategySchema.parse(value);
}
