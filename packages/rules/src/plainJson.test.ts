import { expect, it, vi } from 'vitest';
import { z } from 'zod';
import { cloneCampaign, readSupplyLedger } from './campaign/supply';
import { isPlainJson, rememberParse } from './plainJson';

const schema = z.strictObject({ items: z.array(z.strictObject({ id: z.number(), note: z.string().default('없음') })) });

it('AC-INT-31-11 글자에 남지 않는 차이가 있는 값은 순수한 JSON으로 보지 않는다', () => {
  expect(isPlainJson({ a: [1, 'b', null, { c: true }] })).toBe(true);
  for (const value of [undefined, { a: undefined }, [undefined], new Array(1), NaN, -0, new Set(), new Map(), 1n])
    expect(isPlainJson(value)).toBe(false);
});

it('AC-INT-31-11 같은 값은 한 번만 검사하고 매번 섞이지 않는 새 사본을 준다', () => {
  const parse = vi.spyOn(schema, 'parse');
  const read = rememberParse(schema);
  const first = read({ items: [{ id: 1 }] });
  const second = read({ items: [{ id: 1 }] });
  expect(parse).toHaveBeenCalledTimes(1);
  expect(second).toEqual(first);
  second.items[0]!.id = 9;
  expect(read({ items: [{ id: 1 }] })).toEqual({ items: [{ id: 1, note: '없음' }] });
  expect(read({ items: [{ id: 2 }] })).toEqual({ items: [{ id: 2, note: '없음' }] });
  parse.mockRestore();
});

it('AC-INT-32-6 글자가 한 곳이라도 다르면 앞선 결과를 쓰지 않는다', () => {
  const parse = vi.fn((value: unknown) => value);
  const read = rememberParse({ parse });
  const base = { a: 0, list: [1, 2], more: { x: 'y' } };
  read(base);
  read(structuredClone(base));
  expect(parse).toHaveBeenCalledTimes(1);
  const others = [
    { list: [1, 2], a: 0, more: { x: 'y' } },
    { ...base, a: -0 },
    { ...base, a: null },
    { ...base, a: undefined },
    { ...base, list: [1, 2, 3] },
    { ...base, list: { 0: 1, 1: 2 } },
    { ...base, more: ['y'] },
    { ...base, more: new Map([['x', 'y']]) },
    { a: 0, list: [1, 2] },
  ];
  for (const other of others) read(other);
  expect(parse).toHaveBeenCalledTimes(1 + others.length);
});

it('AC-INT-31-11 통과하지 못한 값은 기억하지 않고 매번 거부한다', () => {
  const read = rememberParse(schema);
  read({ items: [{ id: 1 }] });
  for (let i = 0; i < 2; i++) {
    expect(() => read({ items: [{ id: '1' }] })).toThrow();
    expect(() => read({ items: [{ id: 1 }], extra: undefined })).toThrow();
  }
});

it('AC-INT-31-11 행군 원장은 한 벌만 두고 얼려서 함께 쓴다', () => {
  const ledger = () => ({
    version: 1,
    cellSize: 16,
    routes: [
      {
        routeId: 'r',
        from: 1,
        to: 2,
        segments: [
          {
            routeId: 'r',
            mode: 'LAND',
            cells: [0, 1].map((index) => ({
              cellId: `c${index}`,
              pathCellIndex: index,
              x: index,
              y: 0,
              mountain: false,
              remote: false,
              ownerAnchorKey: null,
            })),
          },
        ],
      },
    ],
  });
  const first = readSupplyLedger(ledger());
  expect(readSupplyLedger(ledger())).toBe(first);
  expect(first).toEqual(ledger());
  expect(() => first.routes.pop()).toThrow();
  const broken = ledger();
  broken.routes[0]!.to = 0;
  expect(() => readSupplyLedger(broken)).toThrow();

  // 복사해도 표는 그대로 함께 쓰고, 나머지 칸과 칸 순서는 따로 갖는다.
  const campaign = { seed: 's', units: [{ id: 1 }], supplyLedger: first, tactical: { on: true } };
  const copy = cloneCampaign(campaign);
  expect(copy.supplyLedger).toBe(first);
  expect(copy.units).not.toBe(campaign.units);
  expect(JSON.stringify(copy)).toBe(JSON.stringify(campaign));
  // 얼리지 않은 표는 전처럼 통째로 복사한다.
  const loose = { units: [], supplyLedger: ledger() };
  expect(cloneCampaign(loose).supplyLedger).not.toBe(loose.supplyLedger);
});
