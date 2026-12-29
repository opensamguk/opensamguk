import { readFile } from 'node:fs/promises';
import { expect, it } from 'vitest';
import { portraitMapSchema } from '../../packages/rules/src/world/resources';
import ledger from '../../resources/officers/191-five-stats.json';
import map from '../../resources/portraits/191-map.json';
import { parseRegistry } from '../portrait-map/convert';

it('191년 491명의 초상이 독립 검수한 인물 ID와 나중에 더한 8명에 대응한다', async () => {
  const portraits = portraitMapSchema.parse(map).portraits;
  const registry = new Map(
    parseRegistry(await readFile(new URL('../portrait-map/registry.tsv', import.meta.url), 'utf8')).map((row) => [
      row.id,
      row,
    ]),
  );
  expect(Object.keys(portraits)).toHaveLength(491);
  // registry에 없던 여덟 명은 11001부터 번호를 받았다 (AC-INT-16).
  const added = { 소제1: 11001, 헌제: 11002, 사마휘: 11003, 우길: 11004, 화타: 11005, 길평: 11006, 교현: 11007 };
  expect(portraits).toMatchObject(added);
  for (const row of ledger.rows) {
    if (Object.hasOwn(added, row.name) || row.name === '예형') continue;
    expect(portraits[row.name]).toBe(row.officerId);
    expect(registry.has(row.officerId)).toBe(true);
  }
  expect(portraits['심영']).toBe(10527);
  expect(portraits['예형']).toBe(11008);
});
