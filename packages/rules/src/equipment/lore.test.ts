import { expect, it } from 'vitest';
import { contestInitial } from '../../test/contestFixture';
import { toWorldState } from '../model/world';
import { providedRuleData } from '../providedRuleData';
import { initialReplayState } from '../replay';
import { equipmentBattleEffects } from './battle';
import { equipmentConfigSchema, rareEquipmentCatalog, rareEquipmentKeySchema } from './config';
import { loreRareEquipment, startingOwners } from './loreCatalog';
import { initialEquipment, readEquipmentState } from './state';
import { equipmentBonus } from './stats';

function named(startYear = 201) {
  const initial = contestInitial(6);
  initial.startYear = startYear;
  const cast = [
    ['유비', 161],
    ['조조', 155],
    ['관우', 162],
    ['손권', 182],
    ['여포', 156],
    ['제갈량', 181],
  ] as const;
  for (const [index, [name, birthYear]] of cast.entries())
    Object.assign(initial.generals[index]!, { name, birthYear, activeFromYear: birthYear + 15 });
  return initial;
}

it('AC-INT-32-8 더한 명품은 번호가 겹치지 않고 등급과 설명이 맞는다', () => {
  const config = equipmentConfigSchema.parse(providedRuleData(contestInitial(), 60)['equipment-v1']);
  const catalog = rareEquipmentCatalog(config);
  expect(loreRareEquipment()).toHaveLength(50);
  expect(catalog).toHaveLength(60 + 50);
  expect(new Set(catalog.map((row) => row.key)).size).toBe(catalog.length);
  expect(new Set(catalog.map((row) => row.name)).size).toBe(catalog.length);
  for (const item of loreRareEquipment()) {
    expect(rareEquipmentKeySchema.safeParse(item.key).success).toBe(true);
    expect(item.bonus).toBeGreaterThanOrEqual(7);
    expect(item.bonus).toBeLessThanOrEqual(15);
    expect(item.description).toContain(`+${item.bonus}.`);
  }
});

it('AC-INT-32-8 시작 해에 맞는 사람이 명품을 지니고 시작한다', () => {
  const initial = named();
  const owners = startingOwners(initial);
  const of = (id: number) => owners.filter((row) => row.generalId === id).map((row) => row.key);
  expect(of(1)).toEqual(['horse_13_적로', 'weapon_13_자웅일대검']);
  expect(of(3)).toEqual(['book_12_춘추좌씨전', 'horse_15', 'weapon_14_언월도']);
  expect(of(4)).toEqual(['book_15', 'weapon_12_백홍검']);
  // 여포는 198년에 죽었고 제갈량은 아직 세상에 나오지 않았다.
  expect(of(5)).toEqual([]);
  expect(of(6)).toEqual([]);
  expect(startingOwners(named(191)).find((row) => row.key === 'horse_15')?.generalId).toBe(5);
  const { state } = initialReplayState(initial, providedRuleData(initial, 60));
  expect(state.equipment!.generals[3]).toEqual({
    book: 'book_12_춘추좌씨전',
    horse: 'horse_15',
    weapon: 'weapon_14_언월도',
  });
  expect(equipmentBonus(state, 3)).toEqual({ leadership: 15, strength: 14, intel: 12 });
  // 같은 물건을 둘에게 줄 수 없다.
  const config = structuredClone(state.equipment!.config);
  if (!('owners' in config)) throw new Error('시작 주인이 없습니다.');
  config.owners.push({ generalId: 1, key: 'book_15' });
  expect(() => readEquipmentState(initialEquipment(config), toWorldState(initial))).toThrow('중복');
});

it('AC-INT-32-8 옛 설정은 명품 60종과 빈 장착 상태를 지킨다', () => {
  const initial = named();
  const data = providedRuleData(initial, 60);
  const old = { ...(data['equipment-v1'] as Record<string, unknown>) };
  delete old.loreEquipment;
  delete old.owners;
  const config = equipmentConfigSchema.parse(old);
  expect(rareEquipmentCatalog(config)).toHaveLength(60);
  expect(initialEquipment(config).generals).toEqual({});
});

it('AC-INT-32-8 더한 명품의 전투 효과를 쓴다', () => {
  const initial = named();
  const { state } = initialReplayState(initial, providedRuleData(initial, 60));
  state.equipment!.generals[2] = { weapon: 'weapon_12_원융노', book: 'book_14_팔진도' };
  expect(equipmentBattleEffects(state, 2)).toEqual({
    snipe: { chance: 0.2, morale: 20, injury: [20, 40] },
    opposingTacticsSuccess: -0.1,
  });
});
