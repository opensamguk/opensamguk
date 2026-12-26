import type { AffairRequestState, ContestRequestState } from '@opensamguk/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTRPC, useTRPCClient } from '../trpc';
import { errorCode, serverMessage } from '../turns/apiError';

export type ContestArea = 'tournament' | 'betting' | 'auction' | 'affair';
export type ContestNotice = { tone: 'info' | 'ok' | 'error'; text: string };
export type ContestSend = (
  key: string,
  submit: (requestId: string) => Promise<ContestRequestState | AffairRequestState>,
  done: string,
) => Promise<boolean>;

const POLL_MS = 700;
const WAIT_MS = 20_000;
const LATER = '아직 진행 중입니다. 잠시 뒤 결과가 화면에 나옵니다.';
const LOST = '답을 받지 못했습니다. 다시 눌러도 같은 요청으로 보고 두 번 처리하지 않습니다.';
const wait = (ms: number) => new Promise<void>((next) => setTimeout(next, ms));

// 요청은 엔진이 처리한 뒤에 결과가 나온다. 같은 내용을 다시 보내면 같은 요청 번호를 써서 한 번만 적용되게 한다.
export function useContestRequest(worldId: string, area: ContestArea) {
  const api = useTRPCClient();
  const trpc = useTRPC();
  const queries = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<ContestNotice | null>(null);
  const unanswered = useRef(new Map<string, string>());
  const alive = useRef(true);
  const sending = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const send = useCallback<ContestSend>(
    async (key, submit, done) => {
      if (sending.current) return false;
      sending.current = true;
      const requestId = unanswered.current.get(key) ?? crypto.randomUUID();
      unanswered.current.set(key, requestId);
      setBusy(key);
      setNotice({ tone: 'info', text: '아직 진행 중입니다.' });
      let result: ContestNotice = { tone: 'info', text: LATER };
      try {
        let state = await submit(requestId);
        const deadline = Date.now() + WAIT_MS;
        while (state.status === 'pending' && alive.current && Date.now() < deadline) {
          await wait(POLL_MS);
          state = await api[area].request.query({ worldId, requestId });
        }
        if (state.status !== 'pending') unanswered.current.delete(key);
        if (state.status === 'applied') result = { tone: 'ok', text: ('text' in state ? state.text : null) ?? done };
        if (state.status === 'rejected') result = { tone: 'error', text: state.reason };
      } catch (error) {
        const message = serverMessage(error);
        // 서버가 답한 거절은 접수되지 않은 요청이다. 답이 없으면 번호를 남겨 다시 물을 수 있게 한다.
        if (errorCode(error) !== undefined && errorCode(error) !== 'INTERNAL_SERVER_ERROR')
          unanswered.current.delete(key);
        result = { tone: 'error', text: message ?? LOST };
      }
      sending.current = false;
      if (alive.current) {
        setBusy(null);
        setNotice(result);
      }
      await queries.invalidateQueries({ queryKey: trpc[area].pathKey() });
      // 신상 요청은 장수와 월드 자체를 바꾸므로 다른 화면의 값도 새로 읽는다.
      if (area === 'affair')
        for (const key of [trpc.survey.pathKey(), trpc.general.pathKey(), trpc.home.pathKey(), trpc.world.pathKey()])
          void queries.invalidateQueries({ queryKey: key });
      return result.tone === 'ok';
    },
    [api, area, queries, trpc, worldId],
  );
  return { busy, notice, send };
}
