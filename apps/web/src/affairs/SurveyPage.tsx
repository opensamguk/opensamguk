import type { SurveyBoard } from '@opensamguk/shared';
import { publicImageUrl } from '@opensamguk/shared/public-images';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getRouteApi } from '@tanstack/react-router';
import { useState } from 'react';
import styles from '../contest/Contest.module.css';
import { actorOf, useContestRequest, type ContestNotice } from '../contest/useContestRequest';
import { retryUnlessClientError } from '../game/errors';
import { useTRPC, useTRPCClient } from '../trpc';
import { serverMessage } from '../turns/apiError';
import { ErrorState, LoadingState } from '../ui/States';
import { SurveyView, type SurveyDraft } from './SurveyView';

const route = getRouteApi('/w/$worldId/survey');
const icon = publicImageUrl('apps/web/src/art/ui/han/icon-survey.webp');
const FAILED = '저장하지 못했습니다. 화면을 다시 불러와 저장됐는지 봐 주세요.';

export function SurveyPage() {
  const { worldId } = route.useParams();
  const trpc = useTRPC();
  const api = useTRPCClient();
  const queries = useQueryClient();
  const query = useQuery({
    ...trpc.survey.list.queryOptions({ worldId }),
    retry: retryUnlessClientError,
    refetchInterval: 60_000,
  });
  const [picked, setPicked] = useState<number | null>(null);
  const [saved, setSaved] = useState<ContestNotice | null>(null);
  const { busy, notice, send } = useContestRequest(worldId, 'affair', actorOf(query.data));
  const surveyId = picked ?? query.data?.rows[0]?.id ?? null;
  const comments = useQuery({
    ...trpc.survey.comments.queryOptions({ worldId, surveyId: surveyId ?? 0 }),
    enabled: surveyId !== null,
    retry: retryUnlessClientError,
  });
  const save = useMutation({
    mutationFn: async ({ work }: { work: () => Promise<unknown>; done: string }) => work(),
    onMutate: () => setSaved(null),
    onSuccess: (_result, { done }) => setSaved({ tone: 'ok', text: done }),
    onError: (error) => setSaved({ tone: 'error', text: serverMessage(error) ?? FAILED }),
    onSettled: () => queries.invalidateQueries({ queryKey: trpc.survey.pathKey() }),
  });
  const run = (work: () => Promise<unknown>, done: string) =>
    save.mutateAsync({ work, done }).then(
      () => true,
      () => false,
    );
  return (
    <div className={styles.page}>
      <header className={styles.head}>
        <img src={icon} alt="" width={48} height={48} />
        <h1>설문</h1>
      </header>
      {query.data === undefined ? (
        query.isError ? (
          <ErrorState title="설문을 불러오지 못했습니다" onRetry={() => void query.refetch()} />
        ) : (
          <LoadingState />
        )
      ) : (
        <SurveyView
          key={surveyId ?? 0}
          board={query.data}
          surveyId={surveyId}
          comments={comments.data?.rows ?? null}
          busy={busy !== null || save.isPending}
          notice={saved ?? notice}
          onPick={(id) => {
            setPicked(id);
            setSaved(null);
          }}
          actions={{
            vote: (id, revision, choices) => {
              const me = (query.data as SurveyBoard).me;
              if (!me) return;
              setSaved(null);
              void send(
                `vote:${id}:${revision}:${choices.join('-')}`,
                (requestId) =>
                  api.survey.vote.mutate({
                    worldId,
                    surveyId: id,
                    revision,
                    requestId,
                    expectedGeneralId: me.generalId,
                    choices,
                  }),
                '투표했습니다.',
              );
            },
            comment: (id, text) =>
              run(() => api.survey.comment.mutate({ worldId, surveyId: id, text }), '의견을 남겼습니다.'),
            create: (draft: SurveyDraft, closePrevious) =>
              run(async () => {
                const made = await api.survey.create.mutate({ worldId, ...draft, closePrevious });
                setPicked(made.id);
              }, '설문을 열었습니다.'),
            update: (id, revision, draft: SurveyDraft) =>
              run(() => api.survey.update.mutate({ worldId, surveyId: id, revision, ...draft }), '설문을 고쳤습니다.'),
            close: (id) => void run(() => api.survey.close.mutate({ worldId, surveyId: id }), '설문을 끝냈습니다.'),
          }}
        />
      )}
    </div>
  );
}
