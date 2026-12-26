import type { AppRouter } from '@opensamguk/server/router';
import type { QueryClient, QueryFunction, QueryKey } from '@tanstack/react-query';
import type { inferRouterOutputs } from '@trpc/server';
import { trpcClient, type Trpc } from '../trpc';
import type { CommandInfo, GeneralChoice } from './CommandPicker';
import type { SlotTargets } from './args';
import { SLOT_COUNT, type Turn } from './draft';

// 예턴 편집기가 읽고 쓰는 칸 목록. 개인 30칸(turns.*)과 국가 직책 12칸(nationTurns.*, T2-06)이 같은 편집기를 쓴다.
// 편집기는 칸 수와 조회·저장 함수를 여기서만 받는다. 개인 칸은 personalSource가 지금 연결을 그대로 넘긴다.

// 편집기가 칸에서 읽는 최소 모양. 연결마다 칸 모양 S는 그 API가 준 그대로 두고 조회 캐시와 저장 결과에 같은 S를 쓴다.
export interface DisplaySlot {
  commandKey: string;
  args?: unknown;
  name: string;
  // 인자가 가리키는 도시·국가·장수 이름 (turns.get, INT-26). 국가 칸은 아직 싣지 않는다.
  targets?: SlotTargets | undefined;
}

// 개인 칸은 AppRouter의 turns.get 칸 모양이다. 서버가 explicit을 실으면 캐시와 저장 결과에도 그대로 남는다.
export type PersonalSlot = inferRouterOutputs<AppRouter>['turns']['get']['slots'][number];

export interface TurnList<S extends DisplaySlot = DisplaySlot> {
  revision: number;
  slots: S[];
  // 칸 주인 장수(서버 actorId). 계승으로 바뀌면 편집기가 예전 장수의 초안을 버린다 (T4-95).
  actorId?: number | undefined;
}

export type SaveSlots = Array<{ commandKey: string; args: Record<string, unknown> } | null>;

export type SaveResult<S extends DisplaySlot = DisplaySlot> =
  { ok: true; revision: number; slots: S[] } | { ok: false; reason: 'STALE'; revision: number; slots: S[] };

type PersonalCheck = inferRouterOutputs<AppRouter>['turns']['precheck'];
type CommandStatPreview = Extract<PersonalCheck, { preview?: unknown }>['preview'];
// note는 고른 인자로 걸리는 턴과 국고 조건을 서버가 적은 문장이다.
export type Check = ({ ok: true; note?: string } | { ok: false; message: string }) & { preview?: CommandStatPreview };

export interface SourceQuery<T> {
  queryKey: QueryKey;
  queryFn: QueryFunction<unknown>;
  select: (data: unknown) => T;
}

export interface TurnSource<S extends DisplaySlot = DisplaySlot> {
  slotCount: number;
  // 저장하지 않은 편집을 두는 sessionStorage 키. 계정·월드(국가 칸은 본 직책까지)가 다르면 다른 키다.
  storageKey: string;
  gridLabel: string;
  list: SourceQuery<TurnList<S>>;
  // 저장 뒤 받은 칸을 조회 캐시에 넣는다.
  writeList: (queryClient: QueryClient, list: TurnList<S>) => void;
  save: (input: {
    revision: number;
    slots: SaveSlots;
    requestId?: string;
    expectedActorId?: number;
  }) => Promise<SaveResult<S>>;
  commands: SourceQuery<CommandInfo[]>;
  precheck: (turn: Turn) => SourceQuery<Check>;
  // 서버 목록이 바뀌면 이 키 아래 사전 검사를 다시 받는다.
  precheckRoot: QueryKey;
  // 실행 시기를 셀 수 있는 칸인가. 국가 칸은 내 직책 칸만 내 턴에 실행된다.
  timed: boolean;
  // timed가 아닌 칸(남의 직책 칸)의 주인 장수 다음 턴 시각. 있으면 그 시각 + 칸 번호 × 턴 간격으로 시:분을 적는다.
  // null은 서버가 시각을 주지 않은 경우(멈춘 월드·가속), undefined는 모르는 경우다 (INT-25).
  nextTurnAt?: string | null | undefined;
  // 편집할 수 없는 칸이면 서버가 준 이유. null이면 편집할 수 있다.
  readOnly: string | null;
  // 대상 장수 인자(generalId)를 이름으로 고를 장수 목록. 없으면 번호로 넣는다.
  // 소재 도시·유저 여부가 있으면 인자 입력 화면의 후보 줄에 적는다 (INT-25).
  generals?: GeneralChoice[] | undefined;
  // 'nation'이면 인자 입력 화면과 편집기 위에 내 금·쌀 대신 국고를 적는다 (국가 예턴, INT-25).
  walletKind?: 'general' | 'nation' | undefined;
  // 서버가 본 직책과 지금 직책이 다르다고 저장을 거부했을 때(국가 칸). 초안은 편집기가 버린다.
  onOfficeChanged?: (message: string) => void;
}

export interface SourceContext {
  trpc: Trpc;
  userId: string;
  worldId: string;
}

export type TurnSourceFactory<S extends DisplaySlot = DisplaySlot> = (context: SourceContext) => TurnSource<S>;

const STORAGE_PREFIX = 'opensamguk.turnDraft.v1';

// 키에 계정 ID를 넣어 다른 계정으로 로그인하면 보이지 않게 한다.
export const draftStorageKey = (userId: string, worldId: string) => `${STORAGE_PREFIX}:${userId}:${worldId}`;

// 개인 30칸. T1-15 연결 그대로다.
export const personalSource: TurnSourceFactory<PersonalSlot> = ({ trpc, userId, worldId }) => {
  const get = trpc.turns.get.queryOptions({ worldId });
  const commands = trpc.commands.list.queryOptions({ worldId });
  return {
    slotCount: SLOT_COUNT,
    storageKey: draftStorageKey(userId, worldId),
    gridLabel: `예턴 ${SLOT_COUNT}칸`,
    // 개인 칸은 장수 지갑이다. 편집기는 이 값으로 내 부곡(campaign.get)을 받아 모병, 훈련, 사기의 부곡 칸을 채운다.
    walletKind: 'general',
    list: {
      queryKey: get.queryKey,
      queryFn: get.queryFn as QueryFunction<unknown>,
      select: (data) => data as TurnList<PersonalSlot>,
    },
    // 조회 값의 actorId는 그대로 두고 저장 결과의 revision·칸만 바꾼다.
    writeList: (queryClient, list) =>
      queryClient.setQueryData(get.queryKey, (old) => old && { ...old, revision: list.revision, slots: list.slots }),
    save: ({ revision, slots, requestId, expectedActorId }) =>
      trpcClient.turns.set.mutate({
        worldId,
        revision,
        slots,
        ...(requestId === undefined ? {} : { requestId }),
        expectedUserId: userId,
        expectedActorId,
      }),
    commands: {
      queryKey: commands.queryKey,
      queryFn: commands.queryFn as QueryFunction<unknown>,
      select: (data) => data as CommandInfo[],
    },
    precheck: (turn) => {
      const options = trpc.turns.precheck.queryOptions({ worldId, commandKey: turn.commandKey, args: turn.args });
      return {
        queryKey: options.queryKey,
        queryFn: options.queryFn as QueryFunction<unknown>,
        select: (data) => data as Check,
      };
    },
    precheckRoot: trpc.turns.precheck.pathKey(),
    timed: true,
    readOnly: null,
  };
};
