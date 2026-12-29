import type { PublicMapConfig } from '@opensamguk/shared';
import type { PrismaClient } from '@opensamguk/db';
import type {} from '@fastify/cookie';
import type { FastifyReply } from 'fastify';
import type { createRateLimiter } from './security/rateLimit';
import type { MailTransport } from './mail/transport';
import type { LegalPolicy } from './legal/policy';
import type { WithdrawalPolicy } from './auth/withdrawalPolicy';
import type { LoginAuditRequest } from './auth/loginAudit';
import type { DiscordWebhookTransport } from './notifications/discordWebhook';
import type { WebPushService } from './notifications/webPush';

export interface Context {
  db: PrismaClient;
  publicMapConfig: PublicMapConfig;
  user: { id: string; email: string } | null;
  sessionId: string | null;
  reply: FastifyReply;
  now: number;
  secureCookies: boolean;
  dummyPasswordHash: string;
  ip: string;
  rateLimiter: ReturnType<typeof createRateLimiter>;
  /** 화면의 출처. 메일이나 운영자가 전하는 계정 링크를 만들 때 쓴다. */
  publicOrigin: string;
  accountMail?: MailTransport | undefined;
  emailVerificationRequired?: boolean | undefined;
  legalPolicy?: LegalPolicy | null | undefined;
  legalPolicyRequired?: boolean | undefined;
  withdrawalPolicy?: WithdrawalPolicy | null | undefined;
  closeSession?: ((sessionId: string) => void) | undefined;
  connectedSessions?: ((worldId: string) => readonly string[]) | undefined;
  loginAudit?: LoginAuditRequest | undefined;
  notificationTransport?: DiscordWebhookTransport | undefined;
  /** 웹 푸시 열쇠가 없으면 null이다. */
  webPush: WebPushService | null;
}
