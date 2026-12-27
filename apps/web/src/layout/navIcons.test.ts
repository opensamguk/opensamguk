import { expect, it } from 'vitest';
import { hanImage } from '../ui/kit';
import source from './GameNavigation.tsx?raw';

it('AC-INT-32-6 메뉴의 그림은 모두 승인 목록에 있어 빈 자리로 보이지 않는다', () => {
  const names = [...source.matchAll(/(navIcon|hanImage)\('([a-z-]+)'\)/g)].map(([, by, name]) =>
    by === 'navIcon' ? `icon-${name}` : name!,
  );
  expect(names.length).toBeGreaterThan(15);
  expect(names.filter((name) => hanImage(name) === undefined)).toEqual([]);
});
