import { z } from 'zod';
import type { WorldView } from '../model/world';
import { LINEAGE_EXITED_YEAR } from '../lineage/config';
import {
  EQUIPMENT_MAX,
  availableEquipmentTools,
  availableRareEquipmentTools,
  equipmentConfigSchema,
  equippedItemKeySchema,
  rareEquipmentCatalog,
  equipmentSlotSchema,
  equipmentToolKeySchema,
  allEquipmentTools,
  equippedItem,
  type EquipmentConfig,
} from './config';

export const equipmentSlotsSchema = z
  .strictObject({
    horse: equippedItemKeySchema.optional(),
    weapon: equippedItemKeySchema.optional(),
    book: equippedItemKeySchema.optional(),
    tool: z
      .strictObject({
        key: equipmentToolKeySchema,
        charges: z.number().int().min(1),
      })
      .refine(({ key, charges }) => charges <= allEquipmentTools[key].charges, '도구 사용 횟수가 한도를 넘었습니다.')
      .optional(),
  })
  .refine(
    (slots) => Object.values(slots).length > 0 && Object.values(slots).every((key) => key !== undefined),
    '빈 장비 행과 빈 장비 칸은 저장하지 않습니다.',
  );
const generalKey = z
  .string()
  .regex(/^[1-9]\d*$/)
  .refine((id) => Number(id) <= EQUIPMENT_MAX);
const stateSchema = z.strictObject({
  version: z.literal(1),
  config: equipmentConfigSchema,
  generals: z.record(generalKey, equipmentSlotsSchema),
});
export type EquipmentState = z.infer<typeof stateSchema>;

export function initialEquipment(config: EquipmentConfig): EquipmentState {
  const parsed = equipmentConfigSchema.parse(config);
  const generals: EquipmentState['generals'] = {};
  if ('owners' in parsed)
    for (const { generalId, key } of parsed.owners) {
      const slot = equipmentSlotSchema.parse(key.split('_')[0]);
      if (generals[generalId]?.[slot]) throw new Error('명품의 시작 주인이 한 칸에 둘을 지녔습니다.');
      generals[generalId] = { ...generals[generalId], [slot]: key };
    }
  return { version: 1, config: parsed, generals };
}

export function readEquipmentState(value: unknown, world: WorldView): EquipmentState {
  // record 파서가 버리는 특수 키도 먼저 장수 번호로 검사한다.
  const generals = (value as { generals?: unknown } | null)?.generals;
  if (generals && typeof generals === 'object') for (const key of Object.keys(generals)) generalKey.parse(key);
  const state = stateSchema.parse(value);
  const rareEquipment = rareEquipmentCatalog(state.config);
  const items = new Map([...state.config.items, ...rareEquipment].map((item) => [item.key, item]));
  const rareKeys = new Set<string>(rareEquipment.map(({ key }) => key));
  const unique = new Set<string>();
  for (const [key, slots] of Object.entries(state.generals)) {
    const general = world.generals[Number(key)];
    if (!general || general.id !== Number(key)) throw new Error('장비 주인 장수가 없습니다.');
    if (general.activeFromYear === LINEAGE_EXITED_YEAR || world.lineage?.persons[key]?.exit)
      throw new Error('퇴장한 장수의 장비가 남아 있습니다.');
    for (const [slot, itemKey] of Object.entries(slots)) {
      if (slot === 'tool') {
        const tool = slots.tool!;
        if (availableRareEquipmentTools(state.config).some(({ key }) => key === tool.key)) {
          if (unique.has(tool.key)) throw new Error('명품 장비가 중복 장착됐습니다.');
          unique.add(tool.key);
        } else if (!availableEquipmentTools(state.config).some(({ key }) => key === tool.key)) {
          throw new Error('도구를 사용할 수 없는 월드입니다.');
        }
        continue;
      }
      const item = typeof itemKey === 'string' ? items.get(itemKey) : undefined;
      if (typeof itemKey === 'string' && rareKeys.has(itemKey)) {
        if (unique.has(itemKey)) throw new Error('명품 장비가 중복 장착됐습니다.');
        unique.add(itemKey);
      }
      if (!item || item.slot !== slot) throw new Error('장착한 장비의 번호와 칸이 맞지 않습니다.');
    }
  }
  return state;
}

/** 저장한 장비 상태만으로 한 장수가 지닌 물건 이름을 읽는다. 끝난 월드의 기록을 볼 때 쓴다. */
export function storedEquipmentNames(value: unknown, generalId: number): string[] {
  const { config, generals } = stateSchema.parse(value);
  const { tool, ...slots } = generals[generalId] ?? {};
  const names = Object.values(slots).flatMap((key) => equippedItem(config, key)?.name ?? []);
  return tool ? [...names, allEquipmentTools[tool.key].name] : names;
}
