import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useLayoutEffect, useMemo } from 'react';
import { useTRPC } from '../trpc';
import { useWorldEnded } from '../game/queries';
import { errorCode, retryUnlessClientError, serverMessage } from './apiError';
import { useSharedState } from './sharedState';
import { applyOp, applyOps, SLOT_COUNT, toSaveSlots, toTurn, type EditOp, type Turn } from './draft';
import type { DisplaySlot, TurnSource } from './source';

export { draftStorageKey } from './source';

// 화면에 모아 둔 편집. 저장은 [저장] 한 번에 칸 전체를 보낸다 (계획: 편집은 모았다가 한 번 저장).
// baseRevision은 편집을 시작한 서버 목록의 revision이다. 서버가 그 사이 바뀌었으면 STALE이 돌아온다.
export interface Draft {
  baseRevision: number;
  ops: EditOp[];
  turns: Turn[];
  // 저장 응답을 못 받고 다시 보낼 때 같은 요청임을 알린다. 서버는 번호와 내용이 모두 같을 때만 같은 요청으로 본다.
  requestId?: string | undefined;
}

const newDraft = (baseRevision: number, turns: Turn[]): Draft => ({
  baseRevision,
  ops: [],
  turns,
  requestId: crypto.randomUUID(),
});

// STALE 뒤 사용자가 고를 때까지 보관하는 내 편집.
export interface Pending {
  ops: EditOp[];
}

interface Stored {
  draft: Draft | null;
  pending: Pending | null;
  // 편집을 시작한 칸 주인 장수(목록의 actorId). 없으면 예전 초안이거나 주인을 모르는 연결이다.
  actorId?: number | undefined;
}

export type SaveNotice =
  | { kind: 'saved' }
  | { kind: 'stale' }
  | { kind: 'auth' }
  | { kind: 'error'; message: string }
  | { kind: 'reapplied' }
  | { kind: 'actor' }
  | null;

// 저장하지 않은 편집은 이 탭의 sessionStorage에 둔다. 새로고침이나 다시 로그인한 뒤에도 이어서 저장할 수 있다.
// 키는 source.storageKey다 (source.ts).

// explicit이 없는 칸은 T2-14 전에 보관한 초안이다. 그때 휴식은 빈칸으로 저장됐으므로 toTurn과 같은 규칙으로 읽는다.
function isTurn(value: unknown): value is Turn {
  if (typeof value !== 'object' || value === null) return false;
  const turn = value as Record<string, unknown>;
  return (
    typeof turn.commandKey === 'string' &&
    typeof turn.args === 'object' &&
    turn.args !== null &&
    !Array.isArray(turn.args) &&
    (turn.explicit === undefined || typeof turn.explicit === 'boolean')
  );
}

function normalizeOp(op: EditOp): EditOp {
  return 'put' in op ? { put: { ...op.put, turn: toTurn(op.put.turn) } } : op;
}

function isOp(value: unknown): value is EditOp {
  if (typeof value !== 'object' || value === null) return false;
  const op = value as Record<string, unknown>;
  if ('shift' in op) return Number.isInteger(op.shift);
  if ('repeat' in op) {
    const r = op.repeat as Record<string, unknown> | null;
    return !!r && Number.isInteger(r.from) && Number.isInteger(r.to) && Number.isInteger(r.times);
  }
  if ('put' in op) {
    const p = op.put as Record<string, unknown> | null;
    return !!p && Array.isArray(p.indices) && p.indices.every(Number.isInteger) && isTurn(p.turn);
  }
  return false;
}

export function readStored(storage: Storage | undefined, key: string, slotCount = SLOT_COUNT): Stored {
  const empty: Stored = { draft: null, pending: null };
  try {
    const raw = storage?.getItem(key);
    if (!raw) return empty;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const draft = parsed.draft as Record<string, unknown> | null;
    const pending = parsed.pending as Record<string, unknown> | null;
    const okDraft =
      !!draft &&
      Number.isInteger(draft.baseRevision) &&
      Array.isArray(draft.ops) &&
      draft.ops.every(isOp) &&
      Array.isArray(draft.turns) &&
      draft.turns.length === slotCount &&
      draft.turns.every(isTurn);
    const okPending = !!pending && Array.isArray(pending.ops) && pending.ops.every(isOp);
    const goodDraft = okDraft ? (draft as unknown as Draft) : null;
    const goodPending = okPending ? (pending as unknown as Pending) : null;
    return {
      draft: goodDraft && {
        baseRevision: goodDraft.baseRevision,
        ops: goodDraft.ops.map(normalizeOp),
        turns: goodDraft.turns.map(toTurn),
        ...(typeof goodDraft.requestId === 'string' ? { requestId: goodDraft.requestId } : {}),
      },
      pending: goodPending && { ops: goodPending.ops.map(normalizeOp) },
      ...(Number.isInteger(parsed.actorId) ? { actorId: parsed.actorId as number } : {}),
    };
  } catch {
    return empty;
  }
}

function writeStored(storage: Storage | undefined, key: string, value: Stored) {
  try {
    if (!value.draft && !value.pending) storage?.removeItem(key);
    else storage?.setItem(key, JSON.stringify(value));
  } catch {
    // 저장 공간이 막혀 있어도 화면 편집은 계속한다.
  }
}

// 저장을 보내고 답을 기다리는 칸 목록. 같은 칸을 고치는 다른 편집기도 그동안 고치거나 보내지 못한다.
const sendingKeys = new Set<string>();

const sessionStore = () => (typeof window === 'undefined' ? undefined : window.sessionStorage);

// 고른 칸도 같은 탭에 둔다. 외교실이나 작전판에 갔다 돌아와도 초안과 함께 선택이 남는다 (T2-08·T2-12 초안 보존).
export const selectionStorageKey = (draftKey: string) => `${draftKey}:selection`;

export function readSelection(storage: Storage | undefined, key: string): Set<number> {
  try {
    const parsed: unknown = JSON.parse(storage?.getItem(key) ?? '[]');
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((i): i is number => Number.isInteger(i) && i >= 0 && i < SLOT_COUNT));
  } catch {
    return new Set();
  }
}

export function writeSelection(storage: Storage | undefined, key: string, selected: ReadonlySet<number>) {
  try {
    if (selected.size === 0) storage?.removeItem(key);
    else storage?.setItem(key, JSON.stringify([...selected].sort((a, b) => a - b)));
  } catch {
    // 저장 공간이 막혀 있어도 화면 선택은 계속한다.
  }
}

export function useStoredSelection(draftKey: string) {
  const key = selectionStorageKey(draftKey);
  return useSharedState<Set<number>>(
    key,
    () => readSelection(sessionStore(), key),
    (selected) => writeSelection(sessionStore(), key, selected),
  );
}

// 칸 모양 S는 연결(source)이 정한다. 저장 결과를 같은 S로 조회 캐시에 넣어 서버가 준 칸 정보를 잃지 않는다.
export function useTurnDraft<S extends DisplaySlot>(worldId: string, source: TurnSource<S>) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const { storageKey } = source;
  const ended = useWorldEnded(worldId);
  const server = useQuery({
    queryKey: source.list.queryKey,
    queryFn: source.list.queryFn,
    select: source.list.select,
    // 엔진이 턴을 실행하면 목록이 당겨진다. 편집 중이 아니면 바로 보이도록 자주 묻는다.
    refetchInterval: ended ? false : 10_000,
    retry: retryUnlessClientError,
  });

  const [stored, setStored] = useSharedState<Stored>(
    storageKey,
    () => readStored(sessionStore(), storageKey, source.slotCount),
    (value) => writeStored(sessionStore(), storageKey, value),
  );
  // 같은 칸을 고치는 편집기가 둘 떠 있어도 저장 중인지와 그 결과를 함께 안다. 보낸 창을 닫아도 남은 편집기가 이어서 보인다.
  const [notice, setNotice] = useSharedState<SaveNotice>(
    `${storageKey}:notice`,
    () => null,
    () => undefined,
  );
  const [saving, setSaving] = useSharedState<boolean>(
    `${storageKey}:saving`,
    () => sendingKeys.has(storageKey),
    (value) => void (value ? sendingKeys.add(storageKey) : sendingKeys.delete(storageKey)),
  );
  const { draft, pending } = stored;

  // 계승으로 같은 계정의 칸 주인 장수가 바뀌면 예전 장수의 초안·충돌 편집을 새 장수 칸에 남기지 않는다 (T4-95).
  const actorId = server.data?.actorId;
  const draftActor = stored.actorId;
  const actorChanged = actorId !== undefined && draftActor !== undefined && draftActor !== actorId;
  useLayoutEffect(() => {
    if (!actorChanged) return;
    setStored({ draft: null, pending: null });
    setNotice({ kind: 'actor' });
  }, [actorChanged]);

  const serverTurns = useMemo(() => server.data?.slots.map((slot) => toTurn(slot)) ?? null, [server.data]);
  const turns = pending ? serverTurns : (draft?.turns ?? serverTurns);

  /** 편집을 초안에 넣는다. 지금 고칠 수 없어 넣지 못했으면 false다. */
  const edit = useCallback(
    (op: EditOp): boolean => {
      const data = server.data;
      if (!data || !serverTurns || pending || source.readOnly !== null || sendingKeys.has(storageKey)) return false;
      setNotice(null);
      setStored((prev) => {
        if (prev.pending) return prev;
        const base = prev.draft ?? newDraft(data.revision, serverTurns);
        return {
          draft: { ...base, ops: [...base.ops, op], turns: applyOp(base.turns, op) },
          pending: null,
          actorId: prev.draft ? prev.actorId : data.actorId,
        };
      });
      return true;
    },
    [server.data, serverTurns, pending, source.readOnly, storageKey],
  );

  const discard = useCallback(() => {
    setNotice(null);
    setStored({ draft: null, pending: null });
  }, []);

  // 충돌 뒤 [내 편집 다시 적용]: 최신 목록에 같은 편집을 같은 순서로 다시 적용한다. 저장은 사용자가 확인한 뒤 한다.
  const reapply = useCallback(() => {
    const data = server.data;
    if (!data || !serverTurns) return;
    setStored((prev) => {
      if (!prev.pending) return prev;
      const ops = prev.pending.ops;
      return {
        draft: { ...newDraft(data.revision, applyOps(serverTurns, ops)), ops },
        pending: null,
        actorId: prev.actorId,
      };
    });
    setNotice({ kind: 'reapplied' });
  }, [server.data, serverTurns]);

  const save = useMutation({
    mutationFn: source.save,
    onSuccess: (result) => {
      source.writeList(queryClient, { revision: result.revision, slots: result.slots });
      if (result.ok) {
        // 저장 중에는 편집을 막으므로 지금 초안이 곧 저장한 내용이다.
        setStored({ draft: null, pending: null });
        setNotice({ kind: 'saved' });
      } else {
        setStored((prev) => ({ draft: null, pending: { ops: prev.draft?.ops ?? [] }, actorId: prev.actorId }));
        setNotice({ kind: 'stale' });
      }
      void queryClient.invalidateQueries({ queryKey: trpc.home.get.queryKey({ worldId }) });
    },
    onError: (error) => {
      const code = errorCode(error);
      if (code === 'UNAUTHORIZED') setNotice({ kind: 'auth' });
      else if (code === 'PRECONDITION_FAILED' && source.onOfficeChanged) {
        // 본 직책과 지금 직책이 다르다. 예전 초안을 다른 칸에 다시 저장하지 않도록 바로 버린다.
        const empty: Stored = { draft: null, pending: null };
        writeStored(sessionStore(), storageKey, empty);
        setStored(empty);
        source.onOfficeChanged(serverMessage(error) ?? '직책이 바뀌었습니다. 국가 예턴을 새로 불러와 주세요.');
      } else {
        if (code === 'PRECONDITION_FAILED') void server.refetch();
        setNotice({
          kind: 'error',
          message: serverMessage(error) ?? '저장하지 못했습니다. 인터넷 연결을 살펴 주세요.',
        });
      }
    },
    onSettled: () => setSaving(false),
  });

  function send(next: Draft) {
    if (sendingKeys.has(storageKey)) return;
    setSaving(true);
    setNotice(null);
    save.mutate({
      revision: next.baseRevision,
      slots: toSaveSlots(next.turns),
      ...(next.requestId === undefined ? {} : { requestId: next.requestId }),
      ...(actorId === undefined ? {} : { expectedActorId: actorId }),
    });
  }

  function submit() {
    if (draft && !actorChanged && !ended && source.readOnly === null) send(draft);
  }

  /** 편집을 넣고 바로 저장을 보낸다. 넣지 못했으면 false다. */
  function editAndSave(op: EditOp): boolean {
    const data = server.data;
    if (
      !data ||
      !serverTurns ||
      pending ||
      actorChanged ||
      ended ||
      source.readOnly !== null ||
      sendingKeys.has(storageKey)
    )
      return false;
    const base = draft ?? newDraft(data.revision, serverTurns);
    const next = { ...base, ops: [...base.ops, op], turns: applyOp(base.turns, op) };
    setStored({ draft: next, pending: null, actorId: draft ? draftActor : data.actorId });
    send(next);
    return true;
  }

  const authLost = notice?.kind === 'auth' || (server.isError && errorCode(server.error) === 'UNAUTHORIZED');

  return {
    server,
    turns,
    serverTurns,
    draft,
    pending,
    notice,
    authLost,
    saving,
    // 다른 곳(다른 탭, 엔진의 턴 실행)에서 목록이 바뀌었는데 아직 저장하지 않은 편집이 있다.
    behind: !!draft && !!server.data && server.data.revision !== draft.baseRevision,
    edit,
    discard,
    reapply,
    submit,
    editAndSave,
  };
}

// 편집기 바깥 부품(작전 맞추기, T2-12)이 같은 초안에 편집을 넣을 때 받는 상태. 칸 모양은 편집기가 읽는 최소 모양으로 본다.
export type TurnDraftState = ReturnType<typeof useTurnDraft<DisplaySlot>>;
