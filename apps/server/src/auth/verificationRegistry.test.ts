import { describe, expect, it } from 'vitest';
import { appRouter } from '../router';
import type { ProcedureMeta } from '../trpc';

const VERIFIED_MUTATIONS = [
  'admin.game.request',
  'admin.portrait.manage',
  'admin.release.request',
  'admin.world.requestSetting',
  'admin.notice.create',
  'admin.notice.hide',
  'admin.notice.update',
  'admin.sanction.create',
  'admin.sanction.lift',
  'admin.user.issuePasswordResetLink',
  'admin.world.create',
  'admin.world.requestClock',
  'admin.world.requestEnd',
  'admin.world.requestReset',
  'admin.worldProposal.decide',
  'admin.worldProposal.setPolicy',
  'affair.submit',
  'auction.bid',
  'auction.open',
  'auction.openUnique',
  'battle.council.set',
  'battle.plan.set',
  'battle.presence.heartbeat',
  'battle.turn.submit',
  'betting.place',
  'campaign.order',
  'campaign.relationship',
  'campaign.unit',
  'cityResources.allocate',
  'diplomaticDocuments.respond',
  'diplomaticDocuments.send',
  'diplomaticDocuments.setDelegate',
  'entry.draw',
  'entry.possess',
  'general.create',
  'general.setDefenseStance',
  'general.setPolicy',
  'governance.submit',
  'heritage.purchase',
  'heritage.specialty',
  'heritage.statReset',
  'heritage.turnTime',
  'lineage.submit',
  'logistics.submit',
  'message.markRead',
  'message.retract',
  'message.send',
  'nation.setDelegation',
  'nation.setFinanceRates',
  'nation.setNpcPolicy',
  'nation.setRestrictions',
  'nationBoard.write',
  'nationTurns.edit',
  'nationTurns.set',
  'notice.nation.markSeen',
  'notice.nation.set',
  'notice.nation.setRecruitment',
  'offers.respond',
  'operation.close',
  'operation.create',
  'personnel.appoint',
  'personnel.dismiss',
  'personnel.expel',
  'personnel.volunteer',
  'proposals.cancel',
  'proposals.create',
  'proposals.respond',
  'resourceAdmin.clone',
  'resourceAdmin.discard',
  'resourceAdmin.publish',
  'resourceAdmin.save',
  'stratagemCards.setTrap',
  'survey.close',
  'survey.comment',
  'survey.create',
  'survey.update',
  'survey.vote',
  'tournament.cancel',
  'tournament.join',
  'tournament.placeBet',
  'tournament.setAuto',
  'tournament.start',
  'treaty.break',
  'treaty.propose',
  'treaty.respond',
  'troop.update',
  'turns.edit',
  'turns.set',
] as const;
// 경로 이름은 게임 쪽이지만 운영자만 쓰므로 월드 제재 대상이 아니다.
const ADMIN_GAME_MUTATIONS: readonly string[] = [
  'survey.close',
  'survey.create',
  'survey.update',
  'tournament.cancel',
  'tournament.start',
];
const RECOVERY_MUTATIONS = [
  'account.requestPasswordReset',
  'account.resendVerification',
  'account.resetPassword',
  'account.verifyEmail',
  'account.withdraw',
  'auth.login',
  'auth.logout',
  'auth.signup',
  'legal.agree',
];
const ACCOUNT_VERIFIED_MUTATIONS = [
  'account.removePortrait',
  'account.setNickname',
  'account.setPortrait',
  'notification.push.setDate',
  'notification.push.setEvents',
  'notification.push.subscribe',
  'notification.push.unsubscribe',
  'notification.removeDiscord',
  'notification.setDiscord',
  'notification.setEvents',
  'worldProposal.act',
  'worldProposal.create',
];

describe('T3-02 AC-M3-01 이메일 인증 경계', () => {
  it('실제 라우터의 모든 변경 요청을 인증 필수 또는 계정 복구로 분류한다', () => {
    const procedures = appRouter._def.procedures as unknown as Record<
      string,
      { _def: { type: string; meta?: ProcedureMeta } }
    >;
    const mutations = Object.entries(procedures).filter(([, procedure]) => procedure._def.type === 'mutation');
    expect(mutations).toHaveLength(109);
    expect(
      mutations
        .filter(([, procedure]) => procedure._def.meta?.accountAccess === 'verified')
        .map(([path]) => path)
        .sort(),
    ).toEqual([...VERIFIED_MUTATIONS, ...ACCOUNT_VERIFIED_MUTATIONS].sort());
    expect(
      mutations
        .filter(([, procedure]) => procedure._def.meta?.accountAccess === 'recovery')
        .map(([path]) => path)
        .sort(),
    ).toEqual(RECOVERY_MUTATIONS);
    expect(mutations.filter(([, procedure]) => !procedure._def.meta?.accountAccess)).toEqual([]);
    expect(
      mutations
        .filter(([, procedure]) => procedure._def.meta?.worldSanction)
        .map(([path]) => path)
        .sort(),
    ).toEqual(
      VERIFIED_MUTATIONS.filter(
        (path) =>
          !path.startsWith('admin.') && !path.startsWith('resourceAdmin.') && !ADMIN_GAME_MUTATIONS.includes(path),
      ),
    );
  });
});
