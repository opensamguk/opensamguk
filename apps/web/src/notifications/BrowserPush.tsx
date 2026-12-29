import type { AppRouter } from '@opensamguk/server/router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { inferRouterOutputs } from '@trpc/server';
import { useState } from 'react';
import { useTRPC, useTRPCClient } from '../trpc';
import { serverMessage } from '../turns/apiError';
import { ErrorState, LoadingState } from '../ui/States';
import { browserHash, PushSetupError, pushSupported, subscribeBrowser, unsubscribeBrowser } from './pushSubscription';
import styles from './NotificationSettingsPage.module.css';

export type PushSettings = inferRouterOutputs<AppRouter>['notification']['push']['get'];
const FAILED = '브라우저 알림을 바꾸지 못했습니다. 잠시 뒤 다시 눌러 주세요.';

/** 브라우저 알림: 켜고 끄기, 받을 종류, 정한 연월. 디스코드 설정과 따로 저장한다. */
export function BrowserPush() {
  const trpc = useTRPC();
  const query = useQuery(trpc.notification.push.get.queryOptions());
  return (
    <section className={`${styles.section} ${styles.push}`} aria-labelledby="push-title">
      <h2 id="push-title">브라우저 알림</h2>
      <div>
        {query.data ? (
          <Settings data={query.data} />
        ) : query.isError ? (
          <ErrorState title="브라우저 알림 설정을 불러오지 못했습니다" onRetry={() => void query.refetch()} />
        ) : (
          <LoadingState />
        )}
      </div>
    </section>
  );
}

function Settings({ data }: { data: PushSettings }) {
  const trpc = useTRPC();
  const api = useTRPCClient().notification.push;
  const queries = useQueryClient();
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const { publicKey } = data;
  const hash = useQuery({
    queryKey: ['browser-push-hash', publicKey],
    queryFn: () => (publicKey === null ? null : browserHash(publicKey)),
    staleTime: 0,
    gcTime: 0,
  });
  const save = useMutation({
    mutationFn: ({ work }: { work: () => Promise<PushSettings>; done: string }) => work(),
    onMutate: () => setNotice(null),
    onSuccess: (next, { done }) => {
      queries.setQueryData(trpc.notification.push.get.queryKey(), next);
      setNotice({ ok: true, text: done });
    },
    onError: (error) =>
      setNotice({
        ok: false,
        text: error instanceof PushSetupError ? error.message : (serverMessage(error) ?? FAILED),
      }),
    onSettled: () => queries.invalidateQueries({ queryKey: ['browser-push-hash'] }),
  });
  const mine = data.browsers.find((row) => row.hash === hash.data);
  const busy = save.isPending;
  return (
    <>
      {publicKey === null ? (
        <p role="status">준비 중입니다. 서버에서 브라우저 알림을 켜면 여기서 등록할 수 있습니다.</p>
      ) : !pushSupported() ? (
        <p role="status">이 브라우저는 알림을 받을 수 없습니다. 아이폰은 홈 화면에 추가한 뒤 열어 주세요.</p>
      ) : mine ? (
        <button
          type="button"
          className={styles.secondary}
          disabled={busy}
          onClick={() =>
            save.mutate({
              work: async () => {
                await unsubscribeBrowser();
                return api.unsubscribe.mutate({ id: mine.id });
              },
              done: '이 브라우저의 알림을 껐습니다.',
            })
          }
        >
          이 브라우저에서 끄기
        </button>
      ) : (
        <button
          type="button"
          className={styles.primary}
          disabled={busy || hash.isPending}
          onClick={() =>
            save.mutate({
              work: async () => api.subscribe.mutate(await subscribeBrowser(publicKey)),
              done: '이 브라우저에서 알림을 받습니다.',
            })
          }
        >
          이 브라우저에서 받기
        </button>
      )}
      {notice ? (
        <p className={notice.ok ? styles.ok : styles.error} role={notice.ok ? 'status' : 'alert'}>
          {notice.text}
        </p>
      ) : null}
      {data.browsers.length > 0 ? (
        <>
          <ul className={styles.browsers} aria-label="알림을 받는 브라우저">
            {data.browsers.map((row) => (
              <li key={row.id}>
                <span>
                  {new Date(row.createdAt).toLocaleString('ko-KR')} 등록
                  {row.id === mine?.id ? ' (이 브라우저)' : ''}
                </span>
                {row.id === mine?.id ? null : (
                  <button
                    type="button"
                    className={styles.secondary}
                    disabled={busy}
                    onClick={() =>
                      save.mutate({
                        work: () => api.unsubscribe.mutate({ id: row.id }),
                        done: '등록한 브라우저를 지웠습니다.',
                      })
                    }
                  >
                    지우기
                  </button>
                )}
              </li>
            ))}
          </ul>
          <fieldset className={styles.events}>
            <legend>브라우저로 받을 알림</legend>
            {data.eventOptions.map(({ key, name }) => (
              <label key={key} className={styles.check}>
                <input
                  type="checkbox"
                  checked={data.events.includes(key)}
                  disabled={busy}
                  onChange={(event) => {
                    const on = event.currentTarget.checked;
                    const events = data.eventOptions
                      .map((option) => option.key)
                      .filter((option) => (option === key ? on : data.events.includes(option)));
                    save.mutate({ work: () => api.setEvents.mutate({ events }), done: '받을 알림을 저장했습니다.' });
                  }}
                />
                {name}
              </label>
            ))}
          </fieldset>
          {data.worlds.map((world) => (
            <DateForm
              key={`${world.id}:${world.date?.year}:${world.date?.month}`}
              world={world}
              busy={busy}
              onSave={(date) =>
                save.mutate({
                  work: () => api.setDate.mutate({ worldId: world.id, date }),
                  done: date ? '정한 연월에 알려 드립니다.' : '연월 알림을 지웠습니다.',
                })
              }
            />
          ))}
        </>
      ) : null}
    </>
  );
}

function DateForm({
  world,
  busy,
  onSave,
}: {
  world: PushSettings['worlds'][number];
  busy: boolean;
  onSave: (date: { year: number; month: number } | null) => void;
}) {
  const [year, setYear] = useState(String(world.date?.year ?? ''));
  const [month, setMonth] = useState(String(world.date?.month ?? 1));
  return (
    <form
      className={styles.date}
      aria-label={`${world.name} 연월 알림`}
      onSubmit={(event) => {
        event.preventDefault();
        onSave({ year: Number(year), month: Number(month) });
      }}
    >
      <span>{world.name}</span>
      <label>
        <input
          type="number"
          required
          min={1}
          max={10000}
          value={year}
          onChange={(event) => setYear(event.target.value)}
        />
        년
      </label>
      <label>
        <input
          type="number"
          required
          min={1}
          max={12}
          value={month}
          onChange={(event) => setMonth(event.target.value)}
        />
        월
      </label>
      <button type="submit" className={styles.secondary} disabled={busy}>
        이때 알리기
      </button>
      {world.date ? (
        <button type="button" className={styles.secondary} disabled={busy} onClick={() => onSave(null)}>
          지우기
        </button>
      ) : null}
    </form>
  );
}
