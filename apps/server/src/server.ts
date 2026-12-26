import { PLAYER_PORTRAIT_MIN_ID, publicMapConfig } from '@opensamguk/shared';
import { errorDiagnostic } from '@opensamguk/shared/node';
import { transactionFailure } from './readTransaction';
import { requestGuard } from '@opensamguk/shared/request-policy';
import { randomBytes } from 'node:crypto';
import cookie from '@fastify/cookie';
import type { PrismaClient } from '@opensamguk/db';
import { fastifyTRPCPlugin, type FastifyTRPCPluginOptions } from '@trpc/server/adapters/fastify';
import fastify, { type FastifyRequest } from 'fastify';
import pino, { type DestinationStream } from 'pino';
import { z } from 'zod';
import { authenticate, SESSION_SECONDS } from './auth/session';
import { hashPassword } from './auth/password';
import { appRouter, type AppRouter } from './router';
import { createRateLimiter } from './security/rateLimit';
import { registerRealtime, type RealtimeOptions } from './realtime';
import { registerOpsHealth } from './ops/health';
import { readCapacityConfig, type CapacityMonitorConfig } from './ops/capacity';
import { registerCapacityMonitor } from './ops/monitor';
import type { MailTransport } from './mail/transport';
import { emailVerificationRequired } from './auth/verificationPolicy';
import { resolveLegalPolicy, type LegalPolicy } from './legal/policy';
import { bindLegalPolicy } from './legal/publish';
import { resolveWithdrawalPolicy, type WithdrawalPolicy } from './auth/withdrawalPolicy';
import { deviceCookieOptions, prepareLoginAudit, resolveLoginAudit, type LoginAuditOptions } from './auth/loginAudit';
import type { DiscordWebhookTransport } from './notifications/discordWebhook';
import type { WebPushService } from './notifications/webPush';
import { readBoardImage } from './routers/nationBoard';
import { resourceAdminHttpGuard } from './resourceAdmin/http';

export async function buildServer(options: {
  db: PrismaClient;
  now?: () => number;
  secureCookies?: boolean;
  logging?: boolean;
  logStream?: DestinationStream;
  publicOrigin?: string;
  production?: boolean;
  trustProxy?: boolean;
  realtime?: RealtimeOptions;
  mailTransport?: MailTransport;
  emailVerificationRequired?: boolean;
  legalPolicy?: LegalPolicy | null;
  withdrawalPolicy?: WithdrawalPolicy | null;
  capacityMonitor?: CapacityMonitorConfig | null;
  loginAudit?: LoginAuditOptions | null;
  notificationTransport?: DiscordWebhookTransport;
  webPush?: WebPushService | null;
}) {
  const requireVerifiedEmail = emailVerificationRequired(process.env, options);
  const mapConfig = publicMapConfig(process.env);
  const production = options.production ?? process.env.NODE_ENV === 'production';
  const secureCookies = options.secureCookies ?? production;
  if (production && !secureCookies) throw new Error('운영 세션 쿠키에는 Secure가 필요합니다.');
  const publicOrigin = options.publicOrigin ?? process.env.PUBLIC_ORIGIN ?? (production ? '' : 'http://127.0.0.1:5173');
  let originUrl: URL;
  try {
    originUrl = new URL(publicOrigin);
  } catch {
    throw new Error('PUBLIC_ORIGIN에 화면의 출처를 지정하세요.');
  }
  if (
    originUrl.origin !== publicOrigin ||
    !['http:', 'https:'].includes(originUrl.protocol) ||
    (production && originUrl.protocol !== 'https:')
  )
    throw new Error('PUBLIC_ORIGIN에 화면의 출처를 지정하세요.');
  const trustProxyValue = process.env.TRUST_PROXY;
  if (trustProxyValue !== undefined && trustProxyValue !== '0' && trustProxyValue !== '1')
    throw new Error('TRUST_PROXY는 0 또는 1이어야 합니다.');
  const capacityConfig =
    options.capacityMonitor === undefined ? readCapacityConfig(process.env) : options.capacityMonitor;
  const loginAuditConfig = resolveLoginAudit(process.env, production, options.loginAudit);
  const clock = options.now ?? Date.now;
  // 승인된 판은 운영 서버에만 기본으로 건다. 개발·시험은 명시한 판만 쓴다 (D-051).
  const legalPolicy = resolveLegalPolicy(
    options.legalPolicy === undefined && !production ? null : options.legalPolicy,
    clock(),
  );
  const withdrawalPolicy = resolveWithdrawalPolicy(options.withdrawalPolicy, legalPolicy);
  await bindLegalPolicy(options.db, legalPolicy);
  const rateLimiter = createRateLimiter({ now: clock });
  const requestTimes = new WeakMap<FastifyRequest, number>();
  const log = pino(
    {
      serializers: {
        req: (request: { id?: string; method?: string }) => ({ id: request.id, method: request.method }),
        res: (response: { statusCode?: number }) => ({ statusCode: response.statusCode }),
        err: () => ({ message: '요청 실패' }),
      },
      redact: ['req.headers.cookie', 'res.headers["set-cookie"]', 'password', 'token'],
    },
    options.logStream,
  );
  const server = fastify({
    trustProxy: (options.trustProxy ?? trustProxyValue === '1') ? (_address: string, hop: number) => hop === 0 : false,
    routerOptions: { maxParamLength: 5000 },
    ...(options.logging === false ? { logger: false } : { loggerInstance: log }),
  });
  server.addHook('onRequest', async (req, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'same-origin');
    reply.header('X-Frame-Options', 'DENY');
    const path = req.routeOptions.url ?? req.url.split('?')[0]!;
    if (path !== '/trpc' && !path.startsWith('/trpc/')) return;
    const denial = requestGuard(
      {
        method: req.method,
        accept: req.headers.accept,
        origin: req.headers.origin,
        secFetchSite: req.headers['sec-fetch-site'] as string | undefined,
        contentType: req.headers['content-type'],
      },
      publicOrigin,
    );
    if (denial) return reply.code(denial.status).send({ error: denial.error });
    return resourceAdminHttpGuard(req, reply);
  });
  await server.register(cookie);
  const realtime = registerRealtime(server, options.db, publicOrigin, options.realtime, clock);
  server.addHook('onSend', async (req, reply, payload) => {
    const now = requestTimes.get(req);
    // tRPC가 보낸 Web Response의 status는 Fastify가 onSend 뒤에 reply로 옮긴다.
    const status = payload instanceof Response ? payload.status : reply.statusCode;
    // 거부한 요청은 세션 만료 시각도 바꾸지 않는다. 성공 응답에서만 기존 갱신 계약을 적용한다.
    if (status === 200 && now !== undefined && req.cookies.sid) {
      try {
        const identity = await authenticate(options.db, req.cookies.sid, now);
        if (identity?.renewed)
          reply.setCookie('sid', req.cookies.sid, {
            httpOnly: true,
            sameSite: 'lax',
            secure: secureCookies,
            path: '/',
            maxAge: SESSION_SECONDS,
          });
      } catch {
        // 선택적 갱신 실패로 이미 처리한 요청의 성공 응답을 바꾸지 않는다.
        server.log.warn('세션 갱신 실패');
      }
    }
    return payload;
  });
  server.get<{ Params: { id: string } }>('/trpc/player-portrait/:id', async (req, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    const id = Number(req.params.id);
    if (!/^\d{7,10}$/.test(req.params.id) || id < PLAYER_PORTRAIT_MIN_ID || id > 2_147_483_647)
      return reply.code(404).send();
    const identity = await authenticate(options.db, req.cookies.sid, clock(), false);
    if (!identity) return reply.code(404).send();
    const portrait = await options.db.accountPortrait.findUnique({ where: { id, user: { status: 'ACTIVE' } } });
    if (!portrait) return reply.code(404).send();
    // 본인, 같은 나라 사람, 초상을 살피는 관리자만 본다.
    if (
      identity.user.id !== portrait.userId &&
      !(await options.db.user.findFirst({ where: { id: identity.user.id, role: 'ADMIN' }, select: { id: true } })) &&
      !(await options.db.general.findFirst({
        where: {
          userId: portrait.userId,
          portraitId: id,
          removedAt: null,
          nation: { generals: { some: { userId: identity.user.id, removedAt: null } } },
        },
        select: { id: true },
      }))
    )
      return reply.code(404).send();
    return reply.type('image/png').send(Buffer.from(portrait.png));
  });
  // 국가 게시판에 붙인 그림이다. 그 게시판을 읽을 수 있는 장수의 주인만 받는다.
  server.get<{ Params: { id: string } }>('/trpc/board-image/:id', async (req, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    const now = clock();
    const identity = await authenticate(options.db, req.cookies.sid, now, false);
    if (!identity || !z.uuid().safeParse(req.params.id).success) return reply.code(404).send();
    const viewer = { user: identity.user, sessionId: identity.sessionId, now };
    const png = await readBoardImage(options.db, viewer, req.params.id);
    if (!png) return reply.code(404).send();
    return reply.type('image/png').send(Buffer.from(png));
  });
  registerOpsHealth(server, options.db);
  const dummyPasswordHash = await hashPassword(randomBytes(32).toString('hex'));

  await server.register(fastifyTRPCPlugin, {
    prefix: '/trpc',
    trpcOptions: {
      router: appRouter,
      async createContext({ req, res }) {
        const now = clock();
        requestTimes.set(req, now);
        const identity = await authenticate(options.db, req.cookies.sid, now, false);
        const audit =
          loginAuditConfig && (!production || legalPolicy)
            ? prepareLoginAudit(loginAuditConfig, req.ip, req.cookies.did)
            : null;
        return {
          db: options.db,
          publicMapConfig: mapConfig,
          reply: res,
          now,
          user: identity?.user ?? null,
          sessionId: identity?.sessionId ?? null,
          secureCookies,
          dummyPasswordHash,
          ip: req.ip,
          rateLimiter,
          accountMail: options.mailTransport ? { transport: options.mailTransport, origin: publicOrigin } : undefined,
          notificationTransport: options.notificationTransport,
          webPush: options.webPush ?? null,
          emailVerificationRequired: requireVerifiedEmail,
          legalPolicy,
          legalPolicyRequired: production,
          withdrawalPolicy,
          closeSession: realtime.closeSession,
          connectedSessions: realtime.connectedSessions,
          loginAudit: audit
            ? {
                ipHash: audit.ipHash,
                deviceHash: audit.deviceHash,
                hashKeyVersion: audit.hashKeyVersion,
                setDeviceCookie: () => res.setCookie('did', audit.token, deviceCookieOptions(secureCookies)),
              }
            : undefined,
        };
      },
      onError({ error, path }) {
        server.log.error(
          {
            code: error.code,
            path: path && Object.hasOwn(appRouter._def.procedures, path) ? path : undefined,
            diagnostic: errorDiagnostic(error.cause ?? error),
            transactionFailure: transactionFailure(error.cause ?? error),
          },
          'tRPC 요청 실패',
        );
      },
    } satisfies FastifyTRPCPluginOptions<AppRouter>['trpcOptions'],
  });
  server.setErrorHandler((error, _req, reply) => {
    server.log.warn({ code: 'INVALID_REQUEST' }, '요청 처리 실패');
    const status =
      typeof error === 'object' && error !== null && 'statusCode' in error && typeof error.statusCode === 'number'
        ? error.statusCode
        : 500;
    reply.code(status).send({ error: '요청을 처리하지 못했습니다.' });
  });
  registerCapacityMonitor(server, options.db, capacityConfig);
  return server;
}
