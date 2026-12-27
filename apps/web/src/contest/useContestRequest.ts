import type { AffairRequestState, ContestRequestState } from '@opensamguk/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTRPC, useTRPCClient } from '../trpc';
import { errorCode, serverMessage } from '../turns/apiError';

export type ContestArea = 'tournament' | 'betting' | 'auction' | 'affair';
export type ContestNotice = { tone: 'info' | 'ok' | 'error'; text: string };
type RequestState = ContestRequestState | AffairRequestState;
export type ContestSend = (
  key: string,
  submit: (requestId: string) => Promise<RequestState>,
  done: string,
) => Promise<boolean>;

const POLL_MS = 700;
const SLOW_POLL_MS = 3_000;
const WAIT_MS = 20_000;
const SENT = '아직 진행 중입니다.';
const LATER = '처리가 늦어지고 있습니다. 결과가 나올 때까지 계속 확인합니다.';
const LOST = '답을 받지 못했습니다. 요청이 들어갔는지 확인하고 있습니다.';
const ABSENT = '요청이 들어가지 않았습니다. 다시 보내 주세요.';
const CHECKING = 'check';
const wait = (ms: number) => new Promise<void>((next) => setTimeout(next, ms));

// 결과를 아직 모르는 요청. 내용마다 하나씩 이 탭에 적어 두고, 화면을 다시 열면 그 결과부터 묻는다.
type Open = Record<string, { requestId: string; done: string }>;
const PREFIX = 'opensamguk.openRequests.v1';
function readOpen(scope: string): Open {
  try {
    const saved: unknown = JSON.parse(window.sessionStorage.getItem(scope) ?? '{}');
    if (!saved || typeof saved !== 'object') return {};
    return Object.fromEntries(
      Object.entries(saved as Record<string, unknown>).filter((entry): entry is [string, Open[string]] => {
        const row = entry[1] as Partial<Open[string]> | null;
        return typeof row?.requestId === 'string' && typeof row.done === 'string';
      }),
    );
  } catch {
    return {};
  }
}
function writeOpen(scope: string, open: Open) {
  try {
    if (Object.keys(open).length === 0) window.sessionStorage.removeItem(scope);
    else window.sessionStorage.setItem(scope, JSON.stringify(open));
  } catch {
    // 저장소가 막혀 있어도 열린 화면에서는 번호를 기억한다.
  }
}

/** 판을 아직 읽지 않았으면 undefined, 맡은 장수가 없으면 null이다. */
export const actorOf = (board: object | undefined): number | null | undefined =>
  board && ((board as { me?: { generalId: number } | null }).me?.generalId ?? null);

// 요청은 엔진이 처리한 뒤에 결과가 나온다. 같은 내용을 다시 보내면 같은 요청 번호를 써서 한 번만 적용되게 한다.
// 결과를 받고 화면을 새로 읽을 때까지 잠근다. 번호는 계정, 월드, 장수, 내용마다 따로 둔다.
export function useContestRequest(worldId: string, area: ContestArea, generalId: number | null | undefined) {
  const api = useTRPCClient();
  const trpc = useTRPC();
  const queries = useQueryClient();
  const me = useQuery({ ...trpc.auth.me.queryOptions(), retry: false });
  const account = me.data ? (me.data.user?.id ?? '') : me.isError ? '' : undefined;
  const owner = account === undefined ? null : `${PREFIX}:${account}:${worldId}:${area}`;
  const scope = owner === null || generalId === undefined ? null : `${owner}:${generalId ?? 0}`;
  const [state, setState] = useState<{
    owner: string | null;
    scope: string | null;
    busy: string | null;
    notice: ContestNotice | null;
  }>({ owner: null, scope: null, busy: null, notice: null });
  // 지금 화면의 표식. 계정이나 장수가 바뀌거나 화면을 닫으면 바뀌어, 늦게 온 답이 새 화면을 건드리지 못한다.
  const live = useRef<{ scope: string; open: Open; sending: boolean } | null>(null);

  const refresh = useCallback(async () => {
    // 신상 요청은 장수와 월드 자체를 바꾸므로 다른 화면의 값도 새로 읽는다.
    if (area === 'affair')
      for (const key of [trpc.general.pathKey(), trpc.home.pathKey(), trpc.world.pathKey()])
        void queries.invalidateQueries({ queryKey: key });
    await Promise.all([
      queries.invalidateQueries({ queryKey: trpc[area].pathKey() }),
      ...(area === 'affair' ? [queries.invalidateQueries({ queryKey: trpc.survey.pathKey() })] : []),
    ]);
  }, [area, queries, trpc]);

  // 요청 하나를 끝까지 따라간다. submit이 없으면 전에 보낸 요청의 결과만 묻는다.
  const follow = useCallback(
    async (key: string, done: string, submit?: Parameters<ContestSend>[1]) => {
      const run = live.current;
      if (!run || run.sending) return false;
      run.sending = true;
      const here = () => live.current === run;
      const show = (notice: ContestNotice | null) => {
        if (here()) setState((old) => ({ ...old, busy: key, notice }));
      };
      const requestId = run.open[key]?.requestId ?? crypto.randomUUID();
      const forget = () => {
        delete run.open[key];
        writeOpen(run.scope, run.open);
      };
      run.open[key] = { requestId, done };
      writeOpen(run.scope, run.open);
      show({ tone: 'info', text: SENT });
      let answer: RequestState | null = null;
      let result: ContestNotice | null = null;
      let lost = false;
      if (submit)
        try {
          answer = await submit(requestId);
        } catch (error) {
          const code = errorCode(error);
          // 서버가 답한 거절은 접수되지 않은 요청이다. 답이 없으면 들어갔는지부터 확인한다.
          if (code === undefined || code === 'INTERNAL_SERVER_ERROR') lost = true;
          else {
            forget();
            result = { tone: 'error', text: serverMessage(error) ?? ABSENT };
          }
        }
      const started = Date.now();
      let missing = 0;
      while (!result && here() && (!answer || answer.status === 'pending')) {
        const late = Date.now() - started >= WAIT_MS;
        show({ tone: lost ? 'error' : 'info', text: lost ? LOST : late ? LATER : SENT });
        if (submit || late || missing > 0 || lost || answer) await wait(late ? SLOW_POLL_MS : POLL_MS);
        if (!here()) break;
        try {
          answer = await api[area].request.query({ worldId, requestId });
          lost = false;
          missing = 0;
        } catch (error) {
          const code = errorCode(error);
          if (code === undefined || code === 'INTERNAL_SERVER_ERROR') lost = true;
          else if (code !== 'NOT_FOUND') result = { tone: 'error', text: serverMessage(error) ?? LOST };
          // 보낸 요청이 늦게 닿을 수 있어 한 번 더 묻는다. 번호는 남겨 같은 내용을 다시 눌러도 한 번만 처리한다.
          else if (++missing >= 2) result = { tone: 'error', text: ABSENT };
        }
      }
      if (answer && answer.status !== 'pending') {
        forget();
        result =
          answer.status === 'applied'
            ? { tone: 'ok', text: ('text' in answer ? answer.text : null) ?? done }
            : { tone: 'error', text: answer.reason };
      }
      if (!submit && missing >= 2) {
        // 다시 연 화면에서 찾지 못한 요청은 들어가지 않은 것이다. 새로 보낸 것이 없으니 알리지 않는다.
        forget();
        result = null;
      }
      show(result);
      if (submit || result) await refresh();
      run.sending = false;
      if (here()) setState((old) => ({ ...old, busy: null }));
      return result?.tone === 'ok';
    },
    [api, area, refresh, worldId],
  );

  useEffect(() => {
    if (scope === null) return;
    const run = { scope, open: readOpen(scope), sending: false };
    live.current = run;
    const waiting = Object.entries(run.open);
    // 장수를 지운 결과처럼 장수가 바뀐 뒤에 보일 안내는 남긴다. 계정이나 월드가 바뀌면 지운다.
    setState((old) => ({
      owner,
      scope,
      busy: waiting.length > 0 ? CHECKING : null,
      notice: old.owner === owner ? old.notice : null,
    }));
    void (async () => {
      for (const [key, { done }] of waiting) {
        if (live.current !== run) return;
        await follow(key, done);
      }
    })();
    return () => {
      if (live.current === run) live.current = null;
    };
  }, [follow, owner, scope]);

  const send = useCallback<ContestSend>((key, submit, done) => follow(key, done, submit), [follow]);
  const current = scope !== null && state.scope === scope;
  return {
    busy: current ? state.busy : CHECKING,
    notice: state.owner === owner ? state.notice : null,
    send,
  };
}
