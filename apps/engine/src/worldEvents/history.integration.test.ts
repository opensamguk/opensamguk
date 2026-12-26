import { saveFixtureWorld as saveInitialWorld } from '../../test/worldFixture';
import { afterAll, expect, it } from 'vitest';
import { createDb } from '@opensamguk/db';
import { warFixture } from '../../test/warFixture';
import { controlClock } from '../world/clock';
import { acquireLease, renewLease } from '../lease';
import { TurnLoop } from '../turnLoop';
import { exportReplay, replayArchive } from '../replay';
import { loadWorld } from '../worldLoader';

const url = process.env.TEST_DATABASE_URL;
if (!url || !new URL(url).pathname.endsWith('_test')) throw new Error('전용 테스트 DB가 필요합니다.');
const db = createDb(url);
const worlds: string[] = [];
afterAll(async () => {
  await db.world.deleteMany({ where: { id: { in: worlds } } });
  await db.$disconnect();
});

type Cast = Record<string, { nationId: number; birthYear: number }>;
/** 나라마다 처음 적은 사람이 군주다. */
async function play(startYear: number, cast: Cast, months: number) {
  const initial = await warFixture();
  delete initial.nationTurns;
  const names = Object.keys(cast);
  const template = initial.generals[0]!;
  const seated = new Set<number>();
  initial.startYear = startYear;
  initial.generals = names.map((name, index) => {
    const { nationId, birthYear } = cast[name]!;
    const ruler = !seated.has(nationId);
    seated.add(nationId);
    return {
      ...structuredClone(template),
      id: index + 1,
      userId: null,
      name,
      nationId,
      birthYear,
      activeFromYear: birthYear + 15,
      deathYear: 300,
      officerLevel: ruler ? 12 : 1,
      cityKey: initial.nations.find((row) => row.id === nationId)!.capitalCityKey!,
    };
  });
  const { worldId } = await saveInitialWorld(db, initial, {
    replayFormat: 3,
    name: '역사 사건 통합',
    turnTermMinutes: 60,
    endYear: null,
  });
  worlds.push(worldId);
  await controlClock(db, worldId, 'start');
  const lease = (await acquireLease(db, worldId))!;
  const loop = new TurnLoop(db, lease);
  for (let month = 1; month <= months; month++) {
    await renewLease(db, lease);
    await loop.advanceTo(month * 10_000);
  }
  const archive = await exportReplay(db, worldId);
  expect(replayArchive(archive, months).map((entry) => entry.stateHash)).toEqual(
    archive.months.map((row) => row.stateHash),
  );
  const news = await db.publicNationEvent.findMany({ where: { worldId, kind: 'event' } });
  const history = await db.nationHistory.findMany({ where: { worldId } });
  return {
    worldId,
    state: await loadWorld(db, worldId),
    news: news.map((row) => row.text),
    history: JSON.stringify(history.map((row) => row.data)),
    id: (name: string) => names.indexOf(name) + 1,
  };
}

it('AC-INT-32-10 나라가 넘어간 사건을 저장하고 연감에 남기고 그대로 재생한다', async () => {
  const { worldId, state, news, history, id } = await play(
    191,
    {
      원소: { nationId: 1, birthYear: 154 },
      한복: { nationId: 2, birthYear: 149 },
      순욱: { nationId: 2, birthYear: 163 },
    },
    7,
  );
  expect(state.events!.history).toContain('jizhou');
  expect(Object.keys(state.nations)).toEqual(['1']);
  expect(state.generals[id('한복')]!.nationId).toBe(1);
  expect(news.some((text) => text.startsWith('【기주를 넘긴 한복】'))).toBe(true);
  expect(news.some((text) => text.startsWith('한복: “'))).toBe(true);
  expect(history).toContain('기주를 넘긴 한복');
  const log = await db.generalLog.findFirst({ where: { worldId, generalId: id('한복'), commandKey: 'events.step' } });
  expect(log?.text).toContain('기주를 넘긴 한복');
});

it('AC-INT-32-10 군주와 장수가 죽는 사건을 저장하고 그대로 재생한다', async () => {
  const { state, history, id } = await play(
    200,
    {
      손책: { nationId: 1, birthYear: 175 },
      손권: { nationId: 1, birthYear: 182 },
      조조: { nationId: 2, birthYear: 155 },
      관우: { nationId: 2, birthYear: 162 },
    },
    5,
  );
  expect(state.events!.history).toContain('sun-ce');
  expect(state.generals[id('손권')]).toMatchObject({ nationId: 1, officerLevel: 12 });
  expect(state.lineage!.persons[id('손책')]!.exit).toMatchObject({ cause: 'DIED' });
  expect(history).toContain('손책의 죽음');
});
