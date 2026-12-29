// 드라이버가 분류한 연결 실패. adapter-pg는 이 값을 meta.driverAdapterError.cause.kind에 남긴다.
const UNAVAILABLE_KINDS = new Set(['DatabaseNotReachable', 'ConnectionClosed', 'SocketTimeout', 'TooManyConnections']);
// Prisma의 연결 실패 코드. P2010과 P2039는 다른 DB 오류에도 쓰므로 안쪽 원인으로만 판정한다.
const UNAVAILABLE_PRISMA_CODES = new Set(['P1001', 'P1002', 'P1008', 'P1017']);
const SOCKET_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ENOTFOUND',
  'EAI_AGAIN',
  'ETIMEDOUT',
  'EPIPE',
  'EHOSTUNREACH',
  'ENETUNREACH',
]);
// pg가 코드 없이 던지는 연결 오류의 고정 문구다.
const PG_CONNECTION_MESSAGES = [
  'Connection terminated',
  'Client has encountered a connection error and is not queryable',
  'timeout expired',
];
// 08은 연결 예외, 57P01~57P03은 서버 종료와 기동 중이다.
const POSTGRES_UNAVAILABLE = /^(08\w{3}|57P0[123]|53300)$/;

const text = (value: unknown, key: string): string | undefined => {
  if (value === null || typeof value !== 'object' || !(key in value)) return undefined;
  const found = (value as Record<string, unknown>)[key];
  return typeof found === 'string' ? found : undefined;
};
const field = (value: unknown, key: string): unknown =>
  value !== null && typeof value === 'object' ? (value as Record<string, unknown>)[key] : undefined;

/** DB에 닿지 못했거나 연결이 끊겨 생긴 오류인지 본다. SQL과 규칙의 오류, 실행 시간 초과는 아니다. */
export function isDatabaseUnavailable(error: unknown, depth = 0): boolean {
  if (!(error instanceof Error) || depth > 4) return false;
  const code = text(error, 'code');
  const driver = field(field(field(error, 'meta'), 'driverAdapterError'), 'cause');
  if (UNAVAILABLE_KINDS.has(text(driver, 'kind') ?? '')) return true;
  if (POSTGRES_UNAVAILABLE.test(text(driver, 'originalCode') ?? text(driver, 'code') ?? '')) return true;
  if (code !== undefined) {
    if (UNAVAILABLE_PRISMA_CODES.has(code) || SOCKET_CODES.has(code)) return true;
    // 연결을 제때 얻지 못한 때다. 이미 연 트랜잭션의 시간 초과는 연결 문제가 아니다.
    if (code === 'P2028' && error.message.includes('Unable to start a transaction in the given time')) return true;
    if (typeof field(error, 'severity') === 'string' && POSTGRES_UNAVAILABLE.test(code)) return true;
  } else if (PG_CONNECTION_MESSAGES.some((message) => error.message.startsWith(message))) return true;
  return isDatabaseUnavailable(error.cause, depth + 1);
}
