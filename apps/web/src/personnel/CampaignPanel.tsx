import type { AppRouter } from '@opensamguk/server/router';
import type { inferRouterInputs, inferRouterOutputs } from '@trpc/server';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { displayName, distinctNames } from '../game/names';
import { useTRPC } from '../trpc';
import { errorCode, serverMessage } from '../turns/apiError';
import { Portrait } from '../portrait/Portrait';
import { ErrorState, LoadingState } from '../ui/States';
import styles from './CampaignPanel.module.css';
import { OfficeNoteText } from './OfficeNoteText';

type Inputs = inferRouterInputs<AppRouter>['campaign'];
type Board = inferRouterOutputs<AppRouter>['campaign']['get'];
type Pending = { requestId: string } & (
  | { kind: 'campaign.relationship'; payload: Inputs['relationship']['payload'] }
  | { kind: 'campaign.unit'; payload: Inputs['unit']['payload'] }
);
const relations = { STAFF: '가신', LIEUTENANT: '부장', GUEST: '식객' } as const;
// 받은 제안함(INT-20)도 같은 이름을 쓴다.
export const CAMPAIGN_RELATIONS = relations;
function remember(key: string, pending: Pending | null) {
  try {
    if (pending) sessionStorage.setItem(key, JSON.stringify(pending));
    else sessionStorage.removeItem(key);
  } catch {
    /* 저장 공간을 쓸 수 없어도 현재 화면의 접수 상태는 유지한다. */
  }
}
function recover(key: string): Pending | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(key) ?? 'null') as Pending | null;
    return value &&
      typeof value.requestId === 'string' &&
      ['campaign.relationship', 'campaign.unit'].includes(value.kind) &&
      value.payload &&
      typeof value.payload === 'object' &&
      !(value.kind === 'campaign.unit' && value.payload.type !== 'command')
      ? value
      : null;
  } catch {
    return null;
  }
}

export function CampaignPanel({ worldId }: { worldId: string }) {
  const trpc = useTRPC();
  const me = useQuery(trpc.auth.me.queryOptions());
  const userId = me.data?.user?.id;
  const previous = useRef({ worldId, userId });
  // 계정 key가 바뀌면 Board의 요청 상태는 버리되 공개 안내는 남긴다.
  const [accountChange, setAccountChange] = useState<{ worldId: string; userId: string } | null>(null);
  useEffect(() => {
    const before = previous.current;
    previous.current = { worldId, userId };
    if (before.worldId === worldId && before.userId && userId && before.userId !== userId)
      setAccountChange({ worldId, userId });
    else if (before.worldId !== worldId || !userId) setAccountChange(null);
  }, [worldId, userId]);
  if (!me.data?.user) return null;
  return (
    <CampaignBoard
      key={`${me.data.user.id}:${worldId}`}
      worldId={worldId}
      userId={me.data.user.id}
      accountChanged={accountChange?.worldId === worldId && accountChange.userId === userId}
      onAction={() =>
        setAccountChange((current) => (current?.worldId === worldId && current.userId === userId ? null : current))
      }
    />
  );
}

function CampaignBoard({
  worldId,
  userId,
  accountChanged,
  onAction,
}: {
  worldId: string;
  userId: string;
  accountChanged: boolean;
  onAction: () => void;
}) {
  const trpc = useTRPC(),
    client = useQueryClient();
  const storageKey = `campaign.pending:${userId}:${worldId}`;
  const [pending, setPending] = useState<Pending | null>(() => recover(storageKey));
  const [notice, setNotice] = useState('');
  const sending = useRef(false);
  const [preparing, setPreparing] = useState(false);
  const preparation = useRef(false);
  const alive = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const relationship = useMutation(trpc.campaign.relationship.mutationOptions());
  const unit = useMutation(trpc.campaign.unit.mutationOptions());
  const board = useQuery({
    ...trpc.campaign.get.queryOptions({ worldId }),
    refetchInterval: (query) => (!preparing && query.state.data?.status === 'RUNNING' ? 2000 : false),
    retry: false,
  });
  const request = useQuery({
    ...trpc.campaign.request.queryOptions({ worldId, requestId: pending?.requestId ?? '' }),
    enabled: pending !== null,
    retry: false,
    refetchInterval: (query) =>
      pending && (!query.state.data || query.state.data.status === 'pending') ? 1500 : false,
  });
  const refresh = () => {
    void client.invalidateQueries({ queryKey: trpc.campaign.get.queryKey({ worldId }) });
    void client.invalidateQueries({ queryKey: trpc.home.get.queryKey({ worldId }) });
  };
  useEffect(() => {
    const result = request.data;
    if (!pending || !result || result.requestId !== pending.requestId || result.status === 'pending') return;
    setNotice(
      result.status === 'rejected'
        ? result.result.message
        : result.kind === 'campaign.relationship' && result.result.accepted === false
          ? `상대가 거절했습니다.${result.result.cost ? ` 서약 비용 금 ${result.result.cost}을 썼습니다.` : ''}`
          : '처리했습니다.',
    );
    remember(storageKey, null);
    setPending(null);
    void client.invalidateQueries({ queryKey: trpc.campaign.get.queryKey({ worldId }) });
    void client.invalidateQueries({ queryKey: trpc.home.get.queryKey({ worldId }) });
  }, [request.data, pending, storageKey, client, trpc, worldId]);
  async function send(action: Pending) {
    if (sending.current) return;
    sending.current = true;
    onAction();
    setNotice('');
    remember(storageKey, action);
    setPending(action);
    try {
      const input = { worldId, requestId: action.requestId, payload: action.payload };
      if (action.kind === 'campaign.relationship')
        await relationship.mutateAsync({
          ...input,
          payload: action.payload,
          ...(action.payload.type === 'offer' ? { expectedUserId: userId } : {}),
        });
      else await unit.mutateAsync({ ...input, payload: action.payload });
      await client.invalidateQueries({
        queryKey: trpc.campaign.request.queryKey({ worldId, requestId: action.requestId }),
      });
    } catch (error) {
      setNotice(serverMessage(error) ?? '요청이 들어갔는지 알 수 없습니다. 같은 요청을 다시 보내도 됩니다.');
      if (['BAD_REQUEST', 'FORBIDDEN', 'CONFLICT', 'PRECONDITION_FAILED'].includes(errorCode(error) ?? '')) {
        remember(storageKey, null);
        setPending(null);
        refresh();
      }
    } finally {
      sending.current = false;
    }
  }
  // 모든 요청은 보내기 전에 현황을 다시 읽는다. 단추를 그린 화면의 장수와 지금 장수가 다르면(가문 계승, T4-95)
  // 같은 계정이어도 보내지 않는다. 제안은 대상·비용도 다시 확인한다.
  async function prepare(action: Action) {
    if (preparation.current || pending || sending.current) return;
    const seen = board.data;
    if (!seen) return;
    const { actorId } = seen;
    onAction();
    preparation.current = true;
    setPreparing(true);
    setNotice('');
    try {
      const fresh = (await board.refetch({ cancelRefetch: true, throwOnError: true })).data;
      if (!alive.current) return;
      if (!fresh || fresh.actorId !== actorId || client.getQueryData(trpc.auth.me.queryKey())?.user?.id !== userId) {
        setNotice('장수나 로그인한 계정이 바뀌었습니다. 화면을 다시 봐 주세요.');
        return;
      }
      if (
        action.kind === 'campaign.relationship' &&
        action.payload.type === 'staffOffice' &&
        !staffOfficeKept(seen, fresh, action.payload)
      ) {
        setNotice('그사이 속관이 바뀌었습니다. 지금 맡은 사람을 보고 다시 골라 주세요.');
        return;
      }
      if (action.kind !== 'campaign.relationship' || action.payload.type !== 'offer') {
        // 그린 뒤에 판이 바뀌었을 수 있다. 대상은 번호로 정해져 있으므로 방금 읽은 판으로 보낸다.
        const requestId = crypto.randomUUID();
        const { revision } = fresh;
        await send(
          action.kind === 'campaign.relationship'
            ? { ...action, requestId, payload: { ...action.payload, revision } }
            : { ...action, requestId, payload: { ...action.payload, revision } },
        );
        return;
      }
      const payload = action.payload;
      const target = fresh.people.find((person) => person.id === payload.targetId);
      if (
        fresh.status !== 'RUNNING' ||
        !target ||
        !fresh.candidates.includes(payload.targetId) ||
        fresh.renownUsed + target.renownCost > fresh.renownCapacity ||
        (!target.isHuman &&
          (fresh.resources.gold < fresh.npcPledge.cost ||
            fresh.npcPledge.attempts.some(
              (attempt) => attempt.personId === payload.targetId && attempt.month >= fresh.npcPledge.month,
            )))
      ) {
        setNotice('제안하려던 내용이 그사이 바뀌었습니다. 대상과 비용을 다시 봐 주세요.');
        return;
      }
      // 계정 기대값은 send가 최상위에 붙인다. 저장한 pending의 UUID와 내부 payload는 바꾸지 않는다.
      await send({
        kind: 'campaign.relationship',
        requestId: crypto.randomUUID(),
        payload: { ...payload, revision: fresh.revision },
      });
    } catch (error) {
      if (alive.current) setNotice(serverMessage(error) ?? '현황을 불러오지 못했습니다. 다시 제안하려면 눌러 주세요.');
    } finally {
      preparation.current = false;
      if (alive.current) setPreparing(false);
    }
  }
  const act = (action: Action) => {
    if (pending || sending.current || preparation.current) return;
    void prepare(action);
  };
  return (
    <section className={styles.panel} aria-labelledby="campaign-title">
      <h2 id="campaign-title" tabIndex={-1}>
        개인 휘하와 부곡
      </h2>
      {accountChanged || notice ? (
        <p role="status">{accountChanged ? '로그인한 계정이 바뀌었습니다. 화면을 다시 봐 주세요.' : notice}</p>
      ) : null}
      {preparing && !pending ? <p role="status">제안할 현황을 불러오는 중입니다.</p> : null}
      {pending ? (
        <div role="status">
          {request.data?.status === 'pending' ? '요청이 아직 진행 중입니다.' : '요청이 들어갔는지 알아보는 중입니다.'}
          {request.isError && !relationship.isPending && !unit.isPending ? (
            <button type="button" onClick={() => void send(pending)}>
              같은 요청 다시 보내기
            </button>
          ) : null}
        </div>
      ) : null}
      {board.data ? (
        // 장수가 바뀌면(계승) 고르던 지휘관·관계 입력을 버린다.
        <CampaignControls
          key={board.data.actorId}
          board={board.data}
          busy={pending !== null || preparing}
          preparing={preparing}
          act={act}
        />
      ) : board.isError ? (
        <ErrorState
          title={serverMessage(board.error) ?? '휘하 현황을 불러오지 못했습니다'}
          onRetry={() => void board.refetch()}
        />
      ) : (
        <LoadingState />
      )}
    </section>
  );
}

// 속관 자리와 장수가 화면에서 본 그대로인지. 해임은 장수 번호만 보내므로, 그사이 다른 직함을 받았으면 그 직함이 사라진다.
function staffOfficeKept(seen: Board, fresh: Board, payload: { personId: number; office: string | null }) {
  const seats = (board: Board) => {
    const offices = board.staffOffices?.offices ?? [];
    const held = offices.find((office) => office.holderId === payload.personId)?.key ?? null;
    const target = payload.office ?? held;
    return [held, offices.find((office) => office.key === target)?.holderId ?? null];
  };
  return JSON.stringify(seats(seen)) === JSON.stringify(seats(fresh));
}

type Action =
  | Omit<Extract<Pending, { kind: 'campaign.relationship' }>, 'requestId'>
  | Omit<Extract<Pending, { kind: 'campaign.unit' }>, 'requestId'>;
function CampaignControls({
  board,
  busy,
  preparing,
  act,
}: {
  board: Board;
  busy: boolean;
  preparing: boolean;
  act: (action: Action) => void;
}) {
  const [relation, setRelation] = useState<keyof typeof relations>('STAFF');
  const labelOf = distinctNames(board.people);
  const names = new Map(board.people.map((person) => [person.id, labelOf(person.name)]));
  const face = (id: number) => (
    <Portrait
      id={board.people.find((person) => person.id === id)?.portraitId ?? null}
      name={names.get(id) ?? `장수 ${id}`}
      variant="icon"
      shape="round"
      size={28}
      decorative
    />
  );
  const disabled = busy || board.status !== 'RUNNING';
  const rel = (payload: Inputs['relationship']['payload']) => act({ kind: 'campaign.relationship', payload });
  const unit = (payload: Inputs['unit']['payload']) => act({ kind: 'campaign.unit', payload });
  const ownLinks = board.links.filter((link) => link.masterId === board.actorId || link.personId === board.actorId);
  return (
    <div className={styles.sections}>
      <p>
        직속 명망 {board.renownUsed}/{board.renownCapacity}. 사람 장수는 본인이 수락해야 합니다. 개인 예턴은 각자 30칸을
        씁니다.
      </p>
      <p>
        소유 부곡 {board.units.length}개, 총 병력{' '}
        {board.units.reduce((sum, unit) => sum + unit.troops, 0).toLocaleString('ko-KR')}명, 금{' '}
        {board.resources.gold.toLocaleString('ko-KR')}, 쌀 {board.resources.rice.toLocaleString('ko-KR')}
      </p>
      <section>
        <h3>받은 휘하 제안</h3>
        {board.offers
          .filter((offer) => offer.personId === board.actorId && offer.status === 'PENDING')
          .map((offer) => (
            <div className={styles.row} key={offer.id}>
              {face(offer.masterId)}
              <span>
                {names.get(offer.masterId)}의 {relations[offer.relation]} 제안
              </span>
              <button
                disabled={disabled}
                onClick={() => rel({ type: 'respond', offerId: offer.id, accept: true, revision: board.revision })}
              >
                수락
              </button>
              <button
                disabled={disabled}
                onClick={() => rel({ type: 'respond', offerId: offer.id, accept: false, revision: board.revision })}
              >
                거절
              </button>
            </div>
          ))}
        {board.offers
          .filter((offer) => offer.masterId === board.actorId)
          .map((offer) => (
            <p key={offer.id}>
              {names.get(offer.personId)}에게 {relations[offer.relation]} 제안,{' '}
              {{ PENDING: '응답 대기', ACCEPTED: '수락', REJECTED: '거절', CANCELLED: '취소' }[offer.status]}
            </p>
          ))}
      </section>
      <section>
        <h3>휘하 관계</h3>
        {ownLinks.length ? (
          ownLinks.map((link) => (
            <div className={styles.row} key={link.personId}>
              {face(link.personId)}
              <span>
                {names.get(link.masterId)} → {names.get(link.personId)} ({relations[link.relation]})
              </span>
              <button
                disabled={disabled}
                onClick={() => rel({ type: 'release', personId: link.personId, revision: board.revision })}
              >
                관계 해제
              </button>
            </div>
          ))
        ) : (
          <p>직속 관계가 없습니다.</p>
        )}
      </section>
      {board.staffOffices ? (
        <StaffOffices board={board} offices={board.staffOffices} disabled={disabled} rel={rel} />
      ) : null}
      <section>
        <h3>휘하 영입</h3>
        <p>
          같은 거점에 있는 같은 나라 장수나 재야 장수에게 제안합니다. NPC 서약은 금{board.npcPledge.cost}, 호응{' '}
          {board.npcPledge.chance}
          %이고 거절당해도 비용을 씁니다. 같은 대상에게는 장수마다 게임 월 1회만 시도합니다. 사람 장수에게는 비용과
          확률을 적용하지 않습니다.
        </p>
        <label>
          제안할 관계{' '}
          <select
            disabled={preparing}
            value={relation}
            onChange={(event) => setRelation(event.target.value as keyof typeof relations)}
          >
            {Object.entries(relations).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <div className={styles.candidates}>
          {board.candidates.map((id) => {
            const person = board.people.find((person) => person.id === id)!;
            const attempted =
              !person.isHuman &&
              board.npcPledge.attempts.some(
                (attempt) => attempt.personId === id && attempt.month >= board.npcPledge.month,
              );
            const capacity = board.renownUsed + person.renownCost > board.renownCapacity;
            const noGold = !person.isHuman && board.resources.gold < board.npcPledge.cost;
            return (
              <article key={id} className={styles.person}>
                <Portrait
                  id={person.portraitId}
                  name={displayName(person.name)}
                  variant="icon"
                  shape="round"
                  size={64}
                  decorative
                />
                <div>
                  <span>
                    {labelOf(person.name)}, {person.isHuman ? '사람' : 'NPC'}, 명망{person.renownCost}
                  </span>
                  <small>
                    통솔{person.leadership} 무력{person.strength} 지력{person.intel}
                    {'politics' in person ? ` 정치${person.politics} 매력${person.charm}` : null}
                  </small>
                  <button
                    disabled={disabled || attempted || capacity || noGold}
                    onClick={() => rel({ type: 'offer', targetId: id, relation, revision: board.revision })}
                  >
                    {attempted
                      ? '다음 달 서약 가능'
                      : capacity
                        ? '명망 수용량 부족'
                        : noGold
                          ? `서약 금 ${board.npcPledge.cost} 부족`
                          : `${labelOf(person.name)}에게 제안`}
                  </button>
                </div>
              </article>
            );
          })}
        </div>
        {!board.candidates.length ? <p>지금 제안할 장수가 없습니다. 출사한 뒤 같은 거점에서 다시 찾아보세요.</p> : null}
      </section>
      <section>
        <h3>부곡 편성과 지휘</h3>
        <p>
          모병, 징병, 도시 배속으로 새 부곡을 만듭니다. 병력이 0이 되면 부곡이 사라집니다. 실제 지휘관이 거느리는 병력은
          부곡을 모두 합쳐 통솔×100까지입니다. 군량은 소유자의 쌀에서만 씁니다.
        </p>
        {board.units.map((row) => (
          <article className={styles.unit} key={row.id}>
            <h4>
              부곡 {row.id}, {board.armyTypes.find((type) => type.id === row.crewType)?.name}
            </h4>
            <p>
              병력 {row.troops}, 훈련 {row.train}, 사기 {row.atmos}, 지휘관 {names.get(row.commanderId)}, 거점{' '}
              {row.cityKey}
            </p>
            <label>
              부곡 {row.id} 지휘관{' '}
              <select
                disabled={disabled}
                value={row.commanderId}
                onChange={(event) =>
                  unit({
                    type: 'command',
                    unitId: row.id,
                    commanderId: Number(event.target.value),
                    revision: board.revision,
                  })
                }
              >
                {!board.commanders.some((commander) => commander.id === row.commanderId) ? (
                  <option value={row.commanderId}>{names.get(row.commanderId)} (다른 거점)</option>
                ) : null}
                {board.commanders.map((commander) => (
                  <option key={commander.id} value={commander.id}>
                    {names.get(commander.id)}, {commander.commanded}/{commander.capacity}
                  </option>
                ))}
              </select>
            </label>
          </article>
        ))}
      </section>
    </div>
  );
}

// 자리를 맡은 장수가 가신에게 주는 직함 (D-119).
function StaffOffices({
  board,
  offices,
  disabled,
  rel,
}: {
  board: Board;
  offices: NonNullable<Board['staffOffices']>;
  disabled: boolean;
  rel: (payload: Inputs['relationship']['payload']) => void;
}) {
  const labelOf = distinctNames(board.people);
  const nameOf = (id: number) => labelOf(board.people.find((person) => person.id === id)?.name ?? `장수 ${id}`);
  const used = offices.offices.filter((office) => office.holderId !== null).length;
  return (
    <section aria-labelledby="staff-offices-title">
      <h3 id="staff-offices-title">속관</h3>
      {offices.slots === 0 ? (
        <p>군주, 수뇌, 태수처럼 자리를 맡으면 가신을 속관으로 임명합니다.</p>
      ) : (
        <>
          <p>
            속관 {used}/{offices.slots}명. 가신에게 직함을 줍니다. 도시 효과는 관직 효과와 더해 도시마다{' '}
            {offices.cityCap}
            %까지 오릅니다. 자리에서 물러나면 직함도 사라집니다.
          </p>
          {offices.offices.map((office) => (
            <article key={office.key} className={styles.unit} aria-label={office.title}>
              <h4>{office.title}</h4>
              <OfficeNoteText note={office} />
              <p>
                {office.effect}. {office.qualification}
              </p>
              <div className={styles.row}>
                <label>
                  {office.title} 임명{' '}
                  <select
                    disabled={disabled || office.candidates.length === 0}
                    value={office.holderId ?? ''}
                    onChange={(event) =>
                      rel({
                        type: 'staffOffice',
                        personId: Number(event.target.value),
                        office: office.key,
                        revision: board.revision,
                      })
                    }
                  >
                    <option value="" disabled>
                      {office.candidates.length === 0 ? '가신이 없습니다' : '빈 자리'}
                    </option>
                    {office.candidates.map(({ personId, reason }) => (
                      <option
                        key={personId}
                        value={personId}
                        disabled={reason !== null && personId !== office.holderId}
                      >
                        {nameOf(personId)}
                        {reason === null || personId === office.holderId ? '' : ` (${reason})`}
                      </option>
                    ))}
                  </select>
                </label>
                {office.holderId === null ? null : (
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() =>
                      rel({
                        type: 'staffOffice',
                        personId: office.holderId!,
                        office: null,
                        revision: board.revision,
                      })
                    }
                  >
                    {office.title} 해임
                  </button>
                )}
              </div>
            </article>
          ))}
        </>
      )}
    </section>
  );
}
