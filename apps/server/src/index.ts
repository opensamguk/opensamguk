import { createMailTransport } from './mail/transport';
import { emailVerificationRequired } from './auth/verificationPolicy';
import { resourceRoot } from '@opensamguk/shared/resource-root';
import { loadLoginAuditOptions } from './config/loginAudit';
import { startDispatchLoop, startNotificationDispatcher } from './notifications/dispatcher';
import type { WebPushService } from './notifications/webPush';
import { startAccountRetention } from './auth/accountRetention';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error('DATABASE_URL이 없습니다. .env.example을 .env로 복사하세요.');
  process.exit(1);
}

const mailTransport = createMailTransport();
if (!mailTransport && emailVerificationRequired(process.env)) {
  console.error('이메일 인증을 요구하려면 메일 전송을 설정하세요.');
  process.exit(1);
}
resourceRoot();
let loginAudit: ReturnType<typeof loadLoginAuditOptions>;
try {
  loginAudit = loadLoginAuditOptions(process.env);
} catch {
  console.error('로그인 조사 키 설정을 확인하세요.');
  process.exit(1);
}
// DB 패키지를 읽는 모듈이라 메일과 조사 열쇠 설정을 확인한 뒤에 읽는다.
const { dispatchWebPushBatch, loadWebPush, pruneWebPush } = await import('./notifications/webPush');
let webPush: WebPushService | null;
try {
  webPush = await loadWebPush(process.env);
} catch {
  console.error('웹 푸시 열쇠 설정을 확인하세요.');
  process.exit(1);
}
const [{ createServerDb }, { buildServer }] = await Promise.all([import('./db'), import('./server')]);
const db = createServerDb(databaseUrl);
const port = Number(process.env.SERVER_PORT ?? 3001);
const server = await buildServer({
  db,
  webPush,
  ...(mailTransport ? { mailTransport } : {}),
  ...(loginAudit === undefined ? {} : { loginAudit }),
});
const publicOrigin = process.env.PUBLIC_ORIGIN ?? 'http://127.0.0.1:5173';
const dispatcher = startNotificationDispatcher(
  db,
  {
    publicOrigin,
    onSummary: ({ unknown }) => server.log.warn({ category: 'UNKNOWN', count: unknown }, '알림 전송 결과 불명'),
  },
  () => server.log.warn('알림 대기열 처리 실패'),
);

const service = webPush;
let prunedAt = 0;
const pushDispatcher = service
  ? startDispatchLoop(
      async (shouldStop) => {
        if (Date.now() - prunedAt > 3_600_000) {
          await pruneWebPush(db);
          prunedAt = Date.now();
        }
        return dispatchWebPushBatch(db, service, { publicOrigin, shouldStop });
      },
      () => server.log.warn('브라우저 알림 대기열 처리 실패'),
    )
  : null;

const retention = startAccountRetention(db, () => server.log.warn('탈퇴 기록 보존 기간 처리 실패'));

const shutdown = async () => {
  await Promise.all([dispatcher.stop(), pushDispatcher?.stop(), retention.stop()]);
  await server.close();
  await db.$disconnect();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

await server.listen({ host: '127.0.0.1', port });
