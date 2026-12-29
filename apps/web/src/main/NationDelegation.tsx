import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { NationView } from '../game/types';
import { useTRPC } from '../trpc';

type Delegation = NonNullable<NationView['delegation']>['value'];
const DUTIES = [
  { key: 'war', label: '선전포고' },
  { key: 'promotion', label: '수뇌 임명' },
  { key: 'finance', label: '세율과 지급률 조정' },
  { key: 'capital', label: '천도' },
] as const satisfies readonly { key: keyof Delegation; label: string }[];

/** 군주가 오래 접속하지 못했을 때 대신 할 국가 업무를 고른다. */
export function NationDelegation({ worldId, nation }: { worldId: string; nation: NationView }) {
  const trpc = useTRPC();
  const client = useQueryClient();
  const [draft, setDraft] = useState<Partial<Delegation>>({});
  const save = useMutation(
    trpc.nation.setDelegation.mutationOptions({
      onSuccess: async () => {
        await client.invalidateQueries({ queryKey: trpc.nation.get.queryKey({ worldId, nationId: nation.id }) });
        setDraft({});
      },
    }),
  );
  const editor = nation.delegation;
  if (!editor) return null;
  const value = { ...(editor.pending ?? editor.value), ...draft };
  const box = (key: keyof Delegation, label: string, disabled = false) => (
    <label key={key}>
      <input
        type="checkbox"
        checked={value[key]}
        disabled={disabled}
        onChange={(event) => {
          const { checked } = event.currentTarget;
          setDraft((previous) => ({ ...previous, [key]: checked }));
        }}
      />{' '}
      {label}
    </label>
  );
  return (
    <details>
      <summary>군주 업무 위임</summary>
      <p>
        군주가 14일 넘게 들어오지 않으면 28일까지 아래에서 고른 업무를 대신 봅니다. 국가 예턴에 넣어 둔 명령은 그대로
        실행하고 빈 칸만 대신 고릅니다.
      </p>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!editor.pending) save.mutate({ worldId, nationId: nation.id, delegation: value });
        }}
      >
        <fieldset disabled={save.isPending || editor.pending !== null}>
          <legend>맡길 업무</legend>
          {box('nation', '국가 업무를 맡깁니다 (포상과 발령 포함)')}
          {DUTIES.map(({ key, label }) => box(key, label, !value.nation))}
          <button type="submit" disabled={Object.keys(draft).length === 0}>
            저장
          </button>
        </fieldset>
      </form>
      {editor.pending ? <p role="status">바꾼 업무 위임을 적용하고 있습니다.</p> : null}
      {save.error ? <p role="alert">{save.error.message}</p> : null}
    </details>
  );
}
