import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { Portrait } from '../portrait/Portrait';
import { ImageFileError, readPortraitFile } from '../portrait/readPortraitFile';
import { useTRPC, useTRPCClient } from '../trpc';
import { serverMessage } from '../turns/apiError';
import styles from './Account.module.css';

const FAILED = '저장하지 못했습니다. 잠시 뒤 다시 눌러 주세요.';
type Notice = { ok: boolean; text: string };

/** 별명과 초상. 파일을 고르는 창이 뜨면 화면이 초점을 잃으므로 계정 화면의 다른 칸과 따로 둔다. */
export function AccountProfile({ viewerId }: { viewerId: string }) {
  const trpc = useTRPC();
  const api = useTRPCClient();
  const queries = useQueryClient();
  const id = useId();
  const account = useQuery(trpc.account.get.queryOptions());
  const [draft, setDraft] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [revision, setRevision] = useState(0);
  const save = useMutation({
    mutationFn: ({ work }: { work: () => Promise<unknown>; done: string }) => work(),
    onMutate: () => setNotice(null),
    onSuccess: (_result, { done }) => {
      setNotice({ ok: true, text: done });
      setRevision((now) => now + 1);
    },
    onError: (error) =>
      setNotice({
        ok: false,
        text: error instanceof ImageFileError ? error.message : (serverMessage(error) ?? FAILED),
      }),
    onSettled: () => queries.invalidateQueries({ queryKey: trpc.account.get.queryKey() }),
  });
  const data = account.data;
  if (!data || data.userId !== viewerId) return null;
  const nickname = draft ?? data.nickname ?? '';
  const input = { expectedUserId: viewerId };
  return (
    <section className={styles.panel} aria-label="별명과 초상">
      <h2>별명과 초상</h2>
      {notice ? <p role={notice.ok ? 'status' : 'alert'}>{notice.text}</p> : null}
      <form
        className={styles.line}
        onSubmit={(event) => {
          event.preventDefault();
          const value = nickname.trim();
          if (value && value !== data.nickname)
            save.mutate(
              { work: () => api.account.setNickname.mutate({ ...input, nickname: value }), done: '별명을 정했습니다.' },
              { onSuccess: () => setDraft(null) },
            );
        }}
      >
        <label htmlFor={id}>별명</label>
        <input
          id={id}
          className="kit-input"
          maxLength={12}
          autoComplete="off"
          value={nickname}
          onChange={(event) => setDraft(event.target.value)}
        />
        <button type="submit" className="kit-button" disabled={save.isPending || !nickname.trim()}>
          별명 정하기
        </button>
        <p>
          한글, 영문, 숫자 2~12글자입니다. 다른 사람이 유산 포인트로 내 장수의 주인을 알아보면 이 별명이 보입니다. 메일
          주소는 보이지 않습니다.
        </p>
      </form>
      <div className={styles.line}>
        <Portrait key={revision} id={data.portraitId} name={data.nickname ?? '나'} variant="icon" size={64} />
        {data.portraitBlocked !== null ? (
          <p role="status">관리자가 초상 올리기를 막았습니다. 사유: {data.portraitBlocked}</p>
        ) : (
          <label className={`kit-button ${styles.file}`}>
            {data.portraitId === null ? '초상 올리기' : '초상 바꾸기'}
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
              disabled={save.isPending}
              onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = '';
                if (file)
                  save.mutate({
                    work: async () => api.account.setPortrait.mutate({ ...input, png: await readPortraitFile(file) }),
                    done: '초상을 올렸습니다. 월드의 신상 화면에서 장수에 쓸 수 있습니다.',
                  });
              }}
            />
          </label>
        )}
        {data.portraitId !== null ? (
          <button
            type="button"
            className="kit-button"
            data-kind="secondary"
            disabled={save.isPending}
            onClick={() =>
              save.mutate({ work: () => api.account.removePortrait.mutate(input), done: '초상을 지웠습니다.' })
            }
          >
            초상 지우기
          </button>
        ) : null}
        <p>긴 쪽을 256칸으로 줄여 올립니다. 같은 나라 사람과 관리자만 볼 수 있습니다.</p>
      </div>
    </section>
  );
}
