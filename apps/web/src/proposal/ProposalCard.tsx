import type { AppRouter } from '@opensamguk/server/router';
import type { inferRouterOutputs } from '@trpc/server';
import type { ReactNode } from 'react';
import styles from './Proposal.module.css';

type Outputs = inferRouterOutputs<AppRouter>['worldProposal'];
export type ProposalBoard = Outputs['list'];
export type ProposalOption = Outputs['options'][number];
export type Proposal = ProposalBoard['rows'][number];

/** 신청이 지금 어디까지 왔는지 한 줄로 말한다. */
export function proposalState(row: Proposal, threshold: number | null): string {
  if (row.status === 'RESERVED') {
    if (row.creation?.status === 'DONE') return '받아들여 새 월드를 열었습니다.';
    return row.creation?.status === 'FAILED'
      ? '받아들였지만 월드를 만들지 못했습니다.'
      : '받아들여 월드를 만들고 있습니다.';
  }
  if (row.status === 'REJECTED') return `거절됐습니다. 사유: ${row.reason ?? '없음'}`;
  if (row.status !== 'PENDING') return '기한이 지났습니다.';
  const until = new Date(row.expiresAt).toLocaleDateString('ko-KR');
  return threshold === null
    ? `추천 ${row.endorsements}명, ${until}까지 기다립니다.`
    : `추천 ${row.endorsements}/${threshold}명, ${until}까지 기다립니다.`;
}

export function ProposalCard({
  row,
  threshold,
  children,
}: {
  row: Proposal;
  threshold: number | null;
  children?: ReactNode;
}) {
  return (
    <li className={styles.card}>
      <h3>{row.name}</h3>
      <p>
        {row.scenarioTitle}, {row.turnTermMinutes}분 턴,{' '}
        {row.endYear === null ? '끝나는 해 없음' : `${row.endYear}년까지`}
      </p>
      <p>
        신청: {row.requester ?? '별명 없는 계정'}
        {row.mine ? ' (나)' : ''}, {new Date(row.createdAt).toLocaleDateString('ko-KR')}
      </p>
      <p>{proposalState(row, threshold)}</p>
      {children ? <div className={styles.actions}>{children}</div> : null}
    </li>
  );
}
