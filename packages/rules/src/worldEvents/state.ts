import { z } from 'zod';

export const WORLD_EVENTS_FEATURE = 'world-events-v1';
const integer = z.number().int().min(0).max(2_147_483_647);
const id = integer.min(1);
const ticks = z.record(z.string().regex(/^[1-9]\d*$/), integer);
const ids = z.array(id).refine((rows) => rows.every((row, index) => index === 0 || rows[index - 1]! < row));

export const worldEventsConfigSchema = z.strictObject({
  version: z.literal(1),
  /** 빈 땅에서 시작하는 시나리오다. NPC 대량 등장과 NPC 국가 등장은 이 시나리오에서만 일어난다. */
  classic: z.boolean(),
  /** 사건이 만드는 장수의 병종과 능력치 수다. */
  crewType: id,
  fiveStats: z.boolean(),
  /** 우리가 더한 특기를 장수가 스스로 익힌다. 이 값이 없는 옛 월드는 원작 특기만 뽑는다. */
  addedTraits: z.literal(true).exactOptional(),
  /** 역사 사건이 찾을 인물과 도시다. 이 값이 없는 옛 월드에는 역사 사건이 없다. */
  history: z
    .strictObject({
      version: z.literal(1),
      people: z.array(z.tuple([z.string().min(1), id])),
      cities: z.array(z.tuple([z.string().min(1), id])),
    })
    .exactOptional(),
});
export type WorldEventsConfig = z.infer<typeof worldEventsConfigSchema>;

export const INVASION_LEVELS = ['easy', 'normal', 'hard'] as const;
export type InvasionLevel = (typeof INVASION_LEVELS)[number];
const stateSchema = z.strictObject({
  version: z.literal(1),
  config: worldEventsConfigSchema,
  seed: z.string().min(1),
  /** 한 번만 일어나는 사건을 치렀는지 적는다. */
  crowd: z.boolean(),
  nations: z.boolean(),
  /** 부대만 모으는 NPC 부대장이다. 번호는 월드가 끝날 때까지 이어진다. */
  leaders: z.strictObject({ next: id, ids }),
  /** 통일한 뒤 부른 이민족이다. */
  invasion: z
    .strictObject({ level: z.enum(INVASION_LEVELS), startedTick: integer, nationIds: ids, won: z.boolean().nullable() })
    .nullable(),
  /** 무작위 유니크를 산 장수다. 다음 턴에 추첨하고 못 얻으면 산 계정에 돌려준다. */
  uniqueOrders: z.array(z.strictObject({ generalId: id, userId: z.string().min(1) })),
  /** 휴가를 낸 시각이다. 그 뒤에 활동하면 끝난다. */
  vacations: ticks,
  /** 후보에서 고른 장수를 다시 고를 수 있는 시각이다. */
  repicks: ticks,
  /** 이미 일어난 역사 사건의 번호다. */
  history: z.array(z.string().min(1)).exactOptional(),
});
export type WorldEventsState = z.infer<typeof stateSchema>;

export const initialWorldEvents = (config: WorldEventsConfig, seed: string): WorldEventsState => ({
  version: 1,
  config: worldEventsConfigSchema.parse(config),
  seed,
  crowd: false,
  nations: false,
  leaders: { next: 1, ids: [] },
  invasion: null,
  uniqueOrders: [],
  vacations: {},
  repicks: {},
  ...(config.history ? { history: [] } : {}),
});
export const readWorldEvents = (value: unknown): WorldEventsState => stateSchema.parse(value);
/** 저장한 사건 상태로 더한 특기를 쓰는 월드인지 본다. 사건이 없는 월드는 쓰지 않는다. */
export const storedAddedTraits = (value: unknown): boolean =>
  value != null && readWorldEvents(value).config.addedTraits === true;
export const isTroopLeader = (world: { events?: unknown }, generalId: number): boolean =>
  (world.events as WorldEventsState | undefined)?.leaders.ids.includes(generalId) ?? false;
