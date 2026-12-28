import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { persistSeasonArchive } from '../apps/engine/src/seasonArchive';
import { campaignStateSchema } from '../packages/rules/src/index';
import { accountHttp, expectStatus, tinyPng, type TestUser } from './fixtures/accountHttp';

// AC-INT-32-6: 국가 게시판 그림과 지난 플레이 기록을 실제 HTTP와 PostgreSQL로 잇는다.
const http = accountHttp();
const { db, query, mutate } = http;
beforeAll(() => http.start());
afterAll(() => http.stop());

type Item = { id: string; imageId: string | null; replies: { imageId: string | null }[] };
async function board() {
  const [first, second] = [await http.user(), await http.user()];
  const worldId = await http.world({ 1: first, 2: second });
  const generals = await db.general.findMany({ where: { worldId, id: { in: [1, 2] } }, orderBy: { id: 'asc' } });
  const place = (index: number) => ({ worldId, nationId: generals[index]!.nationId!, confidential: false });
  return { worldId, first, second, generals, place };
}
const post = (image?: unknown) => ({ type: 'post', title: '작전도', body: '이 길로 갑니다.', image });

it('AC-INT-32-6 글과 댓글에 그림을 붙이고, 그 게시판을 읽는 사람만 그림을 받는다', async () => {
  const { worldId, first, second, place } = await board();
  const outsider = await http.user();
  // 두 번째 장수는 다른 나라로 옮긴다.
  const other = await db.nation.findFirstOrThrow({ where: { worldId, id: { not: place(0).nationId } } });
  await db.general.update({ where: { worldId_id: { worldId, id: 2 } }, data: { nationId: other.id, officerLevel: 1 } });

  const bad = Buffer.from('<svg onload="alert(1)">'.repeat(4)).toString('base64');
  expectStatus(await mutate('nationBoard.write', { ...place(0), content: post(bad) }, first), 400, '그림이 아님');
  expect(await db.nationBoardPost.count({ where: { worldId } })).toBe(0);
  const made = await mutate('nationBoard.write', { ...place(0), content: post(tinyPng()) }, first);
  expectStatus(made, 200, '글');
  const reply = { type: 'reply', postId: made.data!.id, body: '좋습니다.', image: tinyPng(10) };
  expectStatus(await mutate('nationBoard.write', { ...place(0), content: reply }, first), 200, '댓글');
  const list = await query('nationBoard.list', place(0), first);
  const [item] = list.data!.items as unknown as Item[];
  const ids = [item!.imageId!, item!.replies[0]!.imageId!];
  expect(new Set(ids).size).toBe(2);
  for (const id of ids) {
    const image = await http.file(`/trpc/board-image/${id}`, first);
    expect(image.headers.get('content-type')).toBe('image/png');
    expect((await image.arrayBuffer()).byteLength).toBeGreaterThan(45);
    for (const viewer of [second, outsider, undefined])
      expect((await http.file(`/trpc/board-image/${id}`, viewer)).status).toBe(404);
  }
  expect((await http.file('/trpc/board-image/..%2f..%2fetc', first)).status).toBe(404);

  // 막힌 계정은 그림만 붙일 수 없고 글은 쓴다.
  const admin = await http.user('ADMIN');
  const block = {
    expectedUserId: admin.id,
    userId: first.id,
    action: 'block',
    reason: '부적절한 그림',
    portrait: null,
    deleteBoardImages: false,
  };
  // 게시판 그림은 관리자가 고를 때만 지운다. 목록에 몇 장인지 보인다.
  expect((await mutate('admin.portrait.manage', block, admin)).data).toEqual({ changed: true });
  expect((await http.file(`/trpc/board-image/${ids[0]}`, first)).status).toBe(200);
  const listed = await query('admin.portrait.list', { before: null, blocked: true, blockedBefore: null }, admin);
  expect(listed.data!.rows).toContainEqual(
    expect.objectContaining({ userId: first.id, portrait: null, boardImages: 2 }),
  );
  const both = { ...block, deleteBoardImages: true };
  expect((await mutate('admin.portrait.manage', both, admin)).data).toEqual({ changed: true });
  expect((await http.file(`/trpc/board-image/${ids[0]}`, first)).status).toBe(404);
  expectStatus(await mutate('nationBoard.write', { ...place(0), content: post(tinyPng()) }, first), 403, '막힘');
  expectStatus(await mutate('nationBoard.write', { ...place(0), content: post() }, first), 200, '글만');
}, 60_000);

it('AC-INT-32-6 초상이 있는 계정의 게시판 그림도 지우고, 게시판 그림만 올린 계정도 목록에 나온다', async () => {
  const { first, second, place } = await board();
  const admin = await http.user('ADMIN');
  await db.accountPortrait.create({ data: { userId: first.id, png: new Uint8Array([1]) } });
  for (const [index, person] of [first, second].entries())
    expectStatus(await mutate('nationBoard.write', { ...place(index), content: post(tinyPng()) }, person), 200, '그림');
  type Row = { userId: string; portrait: { id: number; revision: number } | null; boardImages: number };
  const everyone = async () => {
    const rows: Row[] = [];
    let before: unknown = null;
    do {
      const page = await query('admin.portrait.list', { before, blocked: false, blockedBefore: null }, admin);
      expectStatus(page, 200, '목록');
      rows.push(...(page.data!.rows as unknown as Row[]));
      before = page.data!.next;
    } while (before);
    return rows;
  };
  const rows = await everyone();
  expect(new Set(rows.map((row) => row.userId)).size).toBe(rows.length);
  const { portrait } = rows.find((row) => row.userId === first.id)!;
  expect(portrait).not.toBeNull();
  expect(rows.find((row) => row.userId === second.id)).toMatchObject({ portrait: null, boardImages: 1 });
  const block = { expectedUserId: admin.id, action: 'block', reason: '부적절한 그림', deleteBoardImages: true };
  expectStatus(await mutate('admin.portrait.manage', { ...block, userId: first.id, portrait }, admin), 200, '둘 다');
  expect(await db.accountPortrait.count({ where: { userId: first.id } })).toBe(0);
  expect(await db.nationBoardImage.count({ where: { userId: first.id } })).toBe(0);
  expectStatus(
    await mutate('admin.portrait.manage', { ...block, userId: second.id, portrait: null }, admin),
    200,
    '남',
  );
  expect(await db.nationBoardImage.count({ where: { userId: second.id } })).toBe(0);
  expect((await everyone()).filter((row) => [first.id, second.id].includes(row.userId))).toEqual([]);
}, 60_000);

/** 월드를 끝난 것으로 바꾸고 마지막 모습을 남긴다. */
async function endedWorld(owner: TestUser) {
  const worldId = await http.world({ 1: owner });
  const general = await db.general.update({
    where: { worldId_id: { worldId, id: 1 } },
    data: { battleWins: 7, captures: 2, dedication: 900 },
    include: { nation: true },
  });
  await db.generalLog.create({
    data: { worldId, generalId: 1, tick: 20_000, commandKey: 'travel', kind: 'success', text: '마지막 기록' },
  });
  await db.$transaction((tx) => persistSeasonArchive(tx, worldId, 9999));
  await db.world.update({
    where: { id: worldId },
    data: {
      status: 'ENDED',
      endedAt: new Date(),
      result: {
        create: {
          reason: 'UNIFIED',
          winnerNationId: general.nationId,
          winnerName: general.nation!.name,
          winnerColor: general.nation!.color,
          endedYear: 200,
          endedMonth: 5,
          endedTick: 20_000,
          endedSequence: 1,
          remainingNations: 1,
          finalStateHash: 'test',
          endedAt: new Date(),
        },
      },
    },
  });
  return { worldId, general };
}

it('AC-INT-32-6 지난 플레이 기록은 끝난 월드의 내 장수만 보인다', async () => {
  const owner = await http.user();
  await http.world({ 1: owner }); // 진행 중인 월드는 나오지 않는다.
  const { worldId, general } = await endedWorld(owner);
  // 병력은 지휘하는 부곡에 들어 있다. 남이 지휘하는 부곡은 세지 않는다.
  const { campaignState } = await db.world.findUniqueOrThrow({ where: { id: worldId } });
  const campaign = campaignStateSchema.parse(campaignState);
  const unit = { crewType: 1100, train: 50, atmos: 50, ownerId: 1 };
  campaign.units = [
    { ...unit, id: 1, commanderId: 1, troops: 300 },
    { ...unit, id: 2, commanderId: 1, troops: 40 },
    { ...unit, id: 3, commanderId: 2, troops: 5000 },
  ];
  await db.world.update({ where: { id: worldId }, data: { campaignState: JSON.parse(JSON.stringify(campaign)) } });
  const list = await query('account.pastPlays', undefined, owner);
  expect(list.data).toEqual([
    expect.objectContaining({
      worldId,
      name: general.name,
      wins: 7,
      captures: 2,
      dedication: 900,
      won: true,
      endedYear: 200,
    }),
  ]);
  const detail = await query('account.pastPlay', { worldId }, owner);
  expect(detail.data).toMatchObject({
    stats: { leadership: general.leadership },
    crew: 340,
    items: expect.any(Array),
    logs: [{ text: '마지막 기록' }],
  });
  expect((await query('account.pastPlays', undefined, await http.user())).data).toEqual([]);
}, 60_000);

for (const route of ['account.pastPlays', 'account.pastPlay'])
  http.authz(route, async (category) => {
    const owner = await http.user();
    const { worldId } = await endedWorld(owner);
    const input = route === 'account.pastPlay' ? { worldId } : undefined;
    const sent = category === 'invalidInput' ? { ...input, unknown: true } : input;
    const reply = await query(route, sent, await http.caller(category, owner));
    if (category === 'otherUser' && route === 'account.pastPlays') {
      // 남의 기록은 어떤 경우에도 섞이지 않는다.
      expect(reply.data).toEqual([]);
      return;
    }
    const expected = { success: 200, unauthenticated: 401, sanctioned: 401, otherUser: 404, invalidInput: 400 };
    expectStatus(reply, expected[category], `${route} ${category}`);
  });

it('AC-INT-32-6 없는 월드의 지난 기록은 찾지 못한다', async () => {
  expectStatus(await query('account.pastPlay', { worldId: randomUUID() }, await http.user()), 404, '없는 월드');
});
