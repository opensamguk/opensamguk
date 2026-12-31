import { expect, it } from 'vitest';
// eslint-disable-next-line opensamguk/no-cross-package-relative
import { contestReplay } from '../../../packages/rules/test/contestFixture';
import { troopLossNotifications, warNotifications } from './notifications';

const world = { id: 'world', name: '천하', startYear: 190 } as Parameters<typeof troopLossNotifications>[0];

it('AC-INT-32-6 싸움에서 병력을 모두 잃은 사람 장수에게 한 번만 알린다', () => {
  const { state: before } = contestReplay(2);
  before.generals[1]!.crew = 500;
  before.generals[2]!.crew = 500;
  before.generals[5]!.crew = 500;
  const next = structuredClone(before);
  next.generals[1]!.crew = next.generals[5]!.crew = 0;
  next.generals[2]!.crew = 1;
  // 수비병과 싸워 부대 둘을 잃은 장수도, 병력이 남은 장수도, NPC도 함께 넘어온다.
  const sent = troopLossNotifications(world, before, next, [1, 1, 2, 5], 100);
  expect(sent.map((row) => [row.userId, row.event])).toEqual([['user-1', 'troops.lost']]);
  expect(troopLossNotifications(world, before, next, [], 100)).toEqual([]);
});

it('AC-INT-32-6 선전포고와 급습은 당한 나라의 사람 장수에게 전쟁이 시작되는 달과 함께 알린다', () => {
  const { state: base } = contestReplay(3);
  const [actor, target, npc] = Object.values(base.generals);
  Object.assign(actor!, { nationId: 1 });
  for (const general of Object.values(base.generals)) if (general !== actor) general.nationId = null;
  Object.assign(target!, { nationId: 2, userId: 'user-target' });
  Object.assign(npc!, { nationId: 2, userId: null });
  base.nations = {
    1: { ...Object.values(base.nations)[0]!, id: 1, name: '위' },
    2: { ...Object.values(base.nations)[0]!, id: 2, name: '촉' },
    3: { ...Object.values(base.nations)[0]!, id: 3, name: '오' },
  };
  const row = (state: 'DECLARED' | 'WAR', untilTick: number, nationB = 2) => ({
    nationA: 1,
    nationB,
    state,
    untilTick,
  });
  const other = row('DECLARED', 500_000, 3);
  const send = (before: ReturnType<typeof row>[], next: ReturnType<typeof row>[], tick = 10_100) =>
    warNotifications(world, actor!.id, { ...base, diplomacies: before }, { ...base, diplomacies: next }, tick).map(
      (sent) => [sent.userId, sent.event, sent.payload.text],
    );

  expect(send([other], [row('DECLARED', 250_100), other])).toEqual([
    ['user-target', 'war.declared', '위의 선전포고를 받았습니다. 192년 3월에 전쟁이 시작됩니다.'],
  ]);
  const raided = (month: string) => [
    ['user-target', 'war.declared', `위의 급습으로 전쟁이 앞당겨졌습니다. ${month}에 전쟁이 시작됩니다.`],
  ];
  expect(send([row('DECLARED', 250_100)], [row('DECLARED', 10_100)])).toEqual(raided('190년 3월'));
  // 정산과 같은 시각에 급습하면 그 달 정산은 이미 끝났다.
  expect(send([row('DECLARED', 250_100)], [row('DECLARED', 20_000)], 20_000)).toEqual(raided('190년 4월'));
  // 이호경식은 전쟁을 늦추고, 정산은 전쟁을 시작할 뿐이다.
  expect(send([row('WAR', 10_000)], [row('DECLARED', 20_100)])).toEqual([]);
  expect(send([row('DECLARED', 20_000)], [row('DECLARED', 30_000)])).toEqual([]);
  expect(send([row('DECLARED', 20_000)], [row('WAR', 20_000)])).toEqual([]);
  expect(send([row('DECLARED', 20_000)], [])).toEqual([]);
});
