import { createServer, type Server, type Socket } from 'node:net';
import { afterEach, expect, it } from 'vitest';
import { createDb, isDatabaseUnavailable } from './index';

// 실제 드라이버가 던지는 모양을 확인하려고 PostgreSQL 대신 응답을 흉내 내는 로컬 서버를 쓴다.
const servers: Server[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) server.close();
});
const message = (type: string, body: Buffer) => {
  const head = Buffer.alloc(5);
  head.write(type, 0);
  head.writeInt32BE(body.length + 4, 1);
  return Buffer.concat([head, body]);
};
const ready = message('Z', Buffer.from('I'));
const failure = (code: string) => message('E', Buffer.from(`SFATAL\0VFATAL\0C${code}\0Mprivate-marker\0\0`));

async function failWith(respond: (socket: Socket) => void, options: Parameters<typeof createDb>[1] = {}) {
  const server = createServer((socket) => {
    let started = false;
    socket.on('error', () => {});
    socket.on('data', () => {
      if (started) return respond(socket);
      started = true;
      socket.write(Buffer.concat([message('R', Buffer.alloc(4)), ready]));
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('시험 서버의 주소가 없습니다.');
  return errors(`postgresql://unused:unused@127.0.0.1:${address.port}/unused`, options);
}
async function errors(url: string, options: Parameters<typeof createDb>[1] = {}) {
  const db = createDb(url, options);
  const settled = await Promise.allSettled([
    db.$queryRaw`SELECT 1`,
    db.world.findFirst(),
    db.$transaction((tx) => tx.$queryRaw`SELECT 1`),
  ]);
  await db.$disconnect();
  return settled.map((result) => (result.status === 'rejected' ? (result.reason as unknown) : null));
}

it('AC-INT-31-3 연결 거부, 끊김, 서버 종료와 기동 중을 DB 끊김으로 본다', async () => {
  const cases = [
    await errors('postgresql://unused:unused@127.0.0.1:1/unused'),
    await failWith((socket) => socket.end()),
    await failWith((socket) => socket.resetAndDestroy()),
    await failWith((socket) => socket.end(failure('57P01'))),
    await failWith((socket) => socket.end(failure('57P03'))),
  ];
  for (const result of cases) expect(result.map((error) => isDatabaseUnavailable(error))).toEqual([true, true, true]);
});

it('AC-INT-31-3 SQL 오류와 권한 오류, 실행 시간 초과와 일반 오류는 DB 끊김이 아니다', async () => {
  for (const code of ['42P01', '23505', '40P01', '28P01'])
    expect(
      (await failWith((socket) => socket.write(Buffer.concat([failure(code), ready])))).map((error) => [
        error !== null,
        isDatabaseUnavailable(error),
      ]),
    ).toEqual([
      [true, false],
      [true, false],
      [true, false],
    ]);
  const expired = Object.assign(new Error('A commit cannot be executed on an expired transaction.'), { code: 'P2028' });
  for (const error of [expired, new Error('규칙 오류'), new TypeError('x'), null, 'ECONNREFUSED'])
    expect(isDatabaseUnavailable(error)).toBe(false);
});

it('AC-INT-31-3 트랜잭션 연결을 얻지 못한 시간 초과와 감싼 원인을 알아본다', () => {
  const waiting = Object.assign(new Error('Transaction API error: Unable to start a transaction in the given time.'), {
    code: 'P2028',
  });
  expect(isDatabaseUnavailable(waiting)).toBe(true);
  expect(isDatabaseUnavailable(new Error('감쌈', { cause: waiting }))).toBe(true);
  const circular = new Error('순환');
  circular.cause = circular;
  expect(isDatabaseUnavailable(circular)).toBe(false);
});
