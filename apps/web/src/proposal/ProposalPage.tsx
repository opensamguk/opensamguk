import type { AppRouter } from '@opensamguk/server/router';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import type { inferRouterInputs } from '@trpc/server';
import { useState } from 'react';
import account from '../account/Account.module.css';
import { AccountFrame } from '../account/AccountParts';
import { useTRPC, useTRPCClient } from '../trpc';
import { serverMessage } from '../turns/apiError';
import { EmptyState, ErrorState, LoadingState } from '../ui/States';
import { ProposalCard, type ProposalBoard, type ProposalOption } from './ProposalCard';
import styles from './Proposal.module.css';

type Draft = inferRouterInputs<AppRouter>['worldProposal']['create'];

/** /proposals: 새 월드를 신청하고 다른 사람의 신청을 추천한다. */
export function ProposalPage() {
  const trpc = useTRPC();
  const api = useTRPCClient().worldProposal;
  const queries = useQueryClient();
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  // 처리된 신청은 나누어 읽는다. 기다리는 신청은 어느 쪽에서나 모두 온다.
  const [before, setBefore] = useState<ProposalBoard['nextResult']>(null);
  const list = useQuery({
    ...trpc.worldProposal.list.queryOptions({ before }),
    placeholderData: keepPreviousData,
  });
  const save = useMutation({
    mutationFn: ({ work }: { work: () => Promise<unknown>; done: string }) => work(),
    onMutate: () => setNotice(null),
    onSuccess: (_result, { done }) => setNotice({ ok: true, text: done }),
    onError: (error) =>
      setNotice({ ok: false, text: serverMessage(error) ?? '처리하지 못했습니다. 잠시 뒤 다시 눌러 주세요.' }),
    onSettled: () => queries.invalidateQueries({ queryKey: trpc.worldProposal.list.queryKey() }),
  });
  if (!list.data)
    return (
      <AccountFrame title="새 월드 신청" signedIn>
        {list.isError ? (
          <ErrorState title="월드 신청을 불러오지 못했습니다" onRetry={() => void list.refetch()} />
        ) : (
          <LoadingState />
        )}
      </AccountFrame>
    );
  const { policy, rows, results, nextResult } = list.data;
  const act = (id: string, action: 'endorse' | 'withdraw', done: string) =>
    save.mutate({ work: () => api.act.mutate({ id, action }), done });
  const waiting = rows.some((row) => row.mine && row.status === 'PENDING');
  return (
    <AccountFrame title="새 월드 신청" panels signedIn>
      <section className={account.panel}>
        <h2>신청하기</h2>
        <p>
          신청은 {policy.lifetimeDays}일 동안 기다립니다.{' '}
          {policy.endorsementThreshold === null
            ? '관리자가 보고 받아들이면 새 월드가 열립니다.'
            : `추천이 ${policy.endorsementThreshold}명 모이거나 관리자가 받아들이면 새 월드가 열립니다.`}
        </p>
        {notice ? <p role={notice.ok ? 'status' : 'alert'}>{notice.text}</p> : null}
        {!policy.enabled ? (
          <p role="status">지금은 월드 신청을 받지 않습니다.</p>
        ) : waiting ? (
          <p>기다리는 신청이 있습니다. 다른 월드를 신청하려면 먼저 거두세요.</p>
        ) : (
          <ProposalForm
            busy={save.isPending}
            onSubmit={(draft) => save.mutate({ work: () => api.create.mutate(draft), done: '신청했습니다.' })}
          />
        )}
      </section>
      <section className={account.panel}>
        <h2>기다리는 신청</h2>
        {rows.length === 0 ? (
          <EmptyState title="기다리는 신청이 없습니다" />
        ) : (
          <ul className={styles.list}>
            {rows.map((row) => (
              <ProposalCard key={row.id} row={row} threshold={policy.endorsementThreshold}>
                {row.mine ? (
                  <button
                    type="button"
                    className="kit-button"
                    data-kind="secondary"
                    disabled={save.isPending}
                    onClick={() => act(row.id, 'withdraw', '신청을 거뒀습니다.')}
                  >
                    거두기
                  </button>
                ) : (
                  <button
                    type="button"
                    className="kit-button"
                    disabled={save.isPending || row.endorsed || !policy.enabled}
                    onClick={() => act(row.id, 'endorse', '추천했습니다.')}
                  >
                    {row.endorsed ? '추천함' : '추천하기'}
                  </button>
                )}
              </ProposalCard>
            ))}
          </ul>
        )}
      </section>
      {results.length > 0 || before ? (
        <section className={account.panel}>
          <h2>처리된 신청</h2>
          <ul className={styles.list}>
            {results.map((row) => (
              <ProposalCard key={row.id} row={row} threshold={policy.endorsementThreshold}>
                {row.creation?.worldId ? (
                  <Link to="/lobby" className="kit-button">
                    로비에서 보기
                  </Link>
                ) : null}
              </ProposalCard>
            ))}
          </ul>
          {before ? (
            <button type="button" className="kit-button" data-kind="secondary" onClick={() => setBefore(null)}>
              최근 결과
            </button>
          ) : null}
          {nextResult ? (
            <button
              type="button"
              className="kit-button"
              data-kind="secondary"
              disabled={list.isPlaceholderData}
              onClick={() => setBefore(nextResult)}
            >
              이전 결과
            </button>
          ) : null}
        </section>
      ) : null}
    </AccountFrame>
  );
}

function ProposalForm({ busy, onSubmit }: { busy: boolean; onSubmit: (draft: Draft) => void }) {
  const trpc = useTRPC();
  const options = useQuery(trpc.worldProposal.options.queryOptions());
  if (options.isError)
    return <ErrorState title="시나리오 목록을 불러오지 못했습니다" onRetry={() => void options.refetch()} />;
  if (!options.data) return <LoadingState />;
  if (options.data.length === 0) return <p role="status">지금 고를 수 있는 시나리오가 없습니다.</p>;
  return <Fields options={options.data} busy={busy} onSubmit={onSubmit} />;
}

function Fields({
  options,
  busy,
  onSubmit,
}: {
  options: ProposalOption[];
  busy: boolean;
  onSubmit: (draft: Draft) => void;
}) {
  const first = options[0]!;
  const [profileId, setProfileId] = useState<string>(first.id);
  const option = options.find((row) => row.id === profileId) ?? first;
  const [presetKey, setPresetKey] = useState(option.presets[0]?.key ?? '');
  const preset = option.presets.find((row) => row.key === presetKey) ?? option.presets[0];
  const [name, setName] = useState('');
  // 빈칸이면 고른 시나리오와 진행 방식의 기본값을 쓴다.
  const [term, setTerm] = useState('');
  const [endYear, setEndYear] = useState('');
  if (!preset) return <p role="status">지금 고를 수 있는 진행 방식이 없습니다.</p>;
  return (
    <form
      className={styles.form}
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit({
          profileId: option.id,
          presetKey: preset.key,
          name: name.trim(),
          turnTermMinutes: term === '' ? preset.turnTermMinutes : Number(term),
          endYear: endYear === '' ? null : Number(endYear),
        });
      }}
    >
      <label>
        시나리오
        <select className="kit-input" value={option.id} onChange={(event) => setProfileId(event.target.value)}>
          {options.map((row) => (
            <option key={row.id} value={row.id}>
              {row.title} ({row.startYear}년, 나라 {row.nations}, 장수 {row.generals})
            </option>
          ))}
        </select>
      </label>
      <label>
        진행 방식
        <select className="kit-input" value={preset.key} onChange={(event) => setPresetKey(event.target.value)}>
          {option.presets.map((row) => (
            <option key={row.key} value={row.key}>
              {row.label}
            </option>
          ))}
        </select>
      </label>
      <label>
        월드 이름
        <input
          className="kit-input"
          required
          maxLength={40}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </label>
      <label>
        턴 간격(분)
        <input
          className="kit-input"
          type="number"
          min={1}
          max={1440}
          placeholder={String(preset.turnTermMinutes)}
          value={term}
          onChange={(event) => setTerm(event.target.value)}
        />
      </label>
      <label>
        끝나는 해(비우면 통일할 때까지)
        <input
          className="kit-input"
          type="number"
          min={option.startYear + 1}
          max={10000}
          placeholder={`예: ${option.suggestedEndYear}`}
          value={endYear}
          onChange={(event) => setEndYear(event.target.value)}
        />
      </label>
      <button type="submit" className="kit-button" disabled={busy || !name.trim()}>
        신청하기
      </button>
    </form>
  );
}
