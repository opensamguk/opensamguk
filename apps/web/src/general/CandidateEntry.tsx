import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { CandidatePicker } from '../affairs/CandidatePicker';
import { useTRPC } from '../trpc';
import { serverMessage } from '../turns/apiError';
import styles from './CreateGeneralPage.module.css';

/** 직접 능력치를 나누는 대신 준비된 후보 하나로 시작한다. 고른 장수는 뒤에 신상 화면에서 다시 고를 수 있다. */
export function CandidateEntry<Created>({
  worldId,
  owner,
  onSubmitting,
  onPending,
  onFailed,
  onCreated,
}: {
  worldId: string;
  owner: string | null;
  onSubmitting: () => void;
  onPending: () => void;
  onFailed: () => void;
  onCreated: (general: Created) => void;
}) {
  const trpc = useTRPC();
  const [open, setOpen] = useState(false);
  const create = useMutation(trpc.general.create.mutationOptions());
  return (
    <section aria-label="후보에서 고르기">
      <button
        type="button"
        className="kit-button"
        data-kind="secondary"
        aria-expanded={open}
        onClick={() => setOpen((now) => !now)}
      >
        {open ? '장수 후보 접기' : '장수 후보에서 고르기'}
      </button>
      {open ? (
        <>
          <p className={styles.hint}>
            이름, 능력치, 특기, 숙련도가 정해진 후보입니다. 후보로 시작한 장수는 열두 턴 뒤부터 다시 고를 수 있습니다.
          </p>
          {create.error ? (
            <p className={styles.errorText} role="alert">
              {serverMessage(create.error) ?? '장수를 만들지 못했습니다. 잠시 뒤 다시 눌러 주세요.'}
            </p>
          ) : null}
          <CandidatePicker
            worldId={worldId}
            busy={create.isPending}
            label="이 장수로 시작"
            onPick={({ window, candidate }, personality) => {
              onSubmitting();
              create.mutate(
                {
                  worldId,
                  name: candidate.name,
                  ...candidate.stats,
                  sex: candidate.sex,
                  personality,
                  portraitId: null,
                  candidate: { window, index: candidate.index },
                  ...(owner === null ? {} : { expectedUserId: owner }),
                },
                {
                  onSuccess: (result) => {
                    if (result.status === 'created') onCreated(result.general as Created);
                    else onPending();
                  },
                  onError: onFailed,
                },
              );
            }}
          />
        </>
      ) : null}
    </section>
  );
}
