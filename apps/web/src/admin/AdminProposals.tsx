import { useRouteContext } from '@tanstack/react-router';
import { useId, useState } from 'react';
import { ProposalCard, type ProposalBoard } from '../proposal/ProposalCard';
import { useTRPCClient } from '../trpc';
import { serverMessage } from '../turns/apiError';
import { EmptyState, ErrorState, LoadingState } from '../ui/States';
import styles from './AdminPages.module.css';
import { usePrivateRead } from './usePrivateRead';

type Policy = ProposalBoard['policy'];

export function AdminProposals() {
  const viewerId = useRouteContext({ from: '/admin' }).adminViewerId;
  return <ProposalReview viewerId={viewerId} />;
}

/** 사용자의 새 월드 신청을 받아들이거나 거절하고, 받는 기준을 정한다. */
export function ProposalReview({ viewerId }: { viewerId: string }) {
  const client = useTRPCClient();
  const id = useId();
  const query = usePrivateRead<ProposalBoard>(viewerId);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const read = () => void query.read((signal) => client.worldProposal.list.query(undefined, { signal }));
  async function run(work: () => Promise<unknown>, done: string) {
    if (busy) return;
    setBusy(true);
    setNotice(null);
    try {
      await work();
      setNotice({ ok: true, text: done });
      read();
    } catch (error) {
      setNotice({ ok: false, text: serverMessage(error) ?? '답을 받지 못했습니다. 다시 조회해 결과를 봐 주세요.' });
    } finally {
      setBusy(false);
    }
  }
  const { decide, setPolicy } = client.admin.worldProposal;
  const text = reason.trim();
  const pending = query.data?.rows.filter((row) => row.status === 'PENDING') ?? [];
  return (
    <section>
      <h2>월드 신청</h2>
      <p>받아들이면 내 이름으로 월드 생성 요청이 들어가고 바로 새 월드가 열립니다.</p>
      <div className={styles.form}>
        <button type="button" disabled={query.pending} onClick={read}>
          신청 보기
        </button>
        <label htmlFor={id}>
          거절 사유
          <input id={id} maxLength={200} value={reason} onChange={(event) => setReason(event.target.value)} />
        </label>
      </div>
      {notice ? <p role={notice.ok ? 'status' : 'alert'}>{notice.text}</p> : null}
      {query.pending ? <LoadingState>신청 조회 중</LoadingState> : null}
      {query.error ? <ErrorState title={query.error} /> : null}
      {query.data ? (
        <>
          {pending.length === 0 ? (
            <EmptyState title="기다리는 신청이 없습니다" />
          ) : (
            <ul className={styles.worlds} aria-label="기다리는 신청">
              {pending.map((row) => (
                <ProposalCard key={row.id} row={row} threshold={query.data!.policy.endorsementThreshold}>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void run(() => decide.mutate({ id: row.id, action: 'accept', reason: text }), '받아들였습니다.')
                    }
                  >
                    받아들이기
                  </button>
                  <button
                    type="button"
                    disabled={busy || !text}
                    onClick={() =>
                      void run(() => decide.mutate({ id: row.id, action: 'reject', reason: text }), '거절했습니다.')
                    }
                  >
                    거절하기
                  </button>
                </ProposalCard>
              ))}
            </ul>
          )}
          <PolicyForm
            policy={query.data.policy}
            busy={busy}
            onSave={(policy) => void run(() => setPolicy.mutate(policy), '받는 기준을 바꿨습니다.')}
          />
        </>
      ) : null}
    </section>
  );
}

function PolicyForm({ policy, busy, onSave }: { policy: Policy; busy: boolean; onSave: (policy: Policy) => void }) {
  const [enabled, setEnabled] = useState(policy.enabled);
  const [days, setDays] = useState(String(policy.lifetimeDays));
  const [threshold, setThreshold] = useState(String(policy.endorsementThreshold ?? ''));
  return (
    <form
      className={styles.form}
      aria-label="받는 기준"
      onSubmit={(event) => {
        event.preventDefault();
        onSave({
          enabled,
          lifetimeDays: Number(days),
          endorsementThreshold: threshold === '' ? null : Number(threshold),
        });
      }}
    >
      <h3>받는 기준</h3>
      <label>
        <input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} />
        신청 받기
      </label>
      <label>
        기다리는 날수
        <input
          type="number"
          required
          min={1}
          max={365}
          value={days}
          onChange={(event) => setDays(event.target.value)}
        />
      </label>
      <label>
        저절로 받아들일 추천 수
        <input
          type="number"
          min={1}
          max={10000}
          value={threshold}
          onChange={(event) => setThreshold(event.target.value)}
        />
      </label>
      <p>비우면 관리자만 받아들입니다. 수를 적으면 추천이 모였을 때 내 이름으로 월드 생성 요청이 들어갑니다.</p>
      <button type="submit" disabled={busy}>
        기준 저장
      </button>
    </form>
  );
}
