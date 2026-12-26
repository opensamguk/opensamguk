import {
  EQUIPMENT_SLOT_NAMES,
  INVASION_LEVEL_NAMES,
  type AffairBoard,
  type EquipmentSlotName,
  type InvasionLevelName,
  type SimpleAffair,
} from '@opensamguk/shared';
import { Link } from '@tanstack/react-router';
import { useId, useState, type ReactNode } from 'react';
import styles from '../contest/Contest.module.css';
import { ActionButton, ContestStatus, Section } from '../contest/ContestParts';
import { formatWhen, number } from '../contest/contestView';
import type { ContestNotice } from '../contest/useContestRequest';
import { Portrait } from '../portrait/Portrait';
import { EmptyState } from '../ui/States';
import own from './Affairs.module.css';
import { displayName } from '../game/names';
import { CandidatePicker, type CandidatePick } from './CandidatePicker';

export type AffairActions = {
  simple: (type: SimpleAffair) => void;
  drop: (slot: EquipmentSlotName) => void;
  checkOwner: (generalId: number) => void;
  portrait: (portraitId: number | null) => void;
  invade: (level: InvasionLevelName) => void;
  repick: (pick: { window: number; index: number; personality: string }) => void;
};

/** 되돌릴 수 없는 일은 한 번 더 물은 뒤에 보낸다. */
function Confirmed({
  allowed,
  busy,
  label,
  question,
  onConfirm,
}: {
  allowed: AffairBoard['allowed'][SimpleAffair];
  busy: boolean;
  label: string;
  question: string;
  onConfirm: () => void;
}) {
  const [asking, setAsking] = useState(false);
  if (!asking || !allowed.ok)
    return (
      <ActionButton allowed={allowed} busy={busy} kind="danger" onClick={() => setAsking(true)}>
        {label}
      </ActionButton>
    );
  return (
    <div className={own.confirm} role="group" aria-label={`${label} 확인`}>
      <span>{question}</span>
      <button
        type="button"
        className="kit-button"
        data-kind="danger"
        disabled={busy}
        onClick={() => {
          setAsking(false);
          onConfirm();
        }}
      >
        네, {label}
      </button>
      <button type="button" className="kit-button" data-kind="secondary" onClick={() => setAsking(false)}>
        그만두기
      </button>
    </div>
  );
}

function Row({ title, note, children }: { title: string; note: ReactNode; children: ReactNode }) {
  return (
    <li className={own.row}>
      <div>
        <h3>{title}</h3>
        <p className={styles.muted}>{note}</p>
      </div>
      {children}
    </li>
  );
}

export function AffairsView({
  board,
  busy,
  notice,
  worldId,
  actions,
}: {
  board: AffairBoard;
  busy: string | null;
  notice: ContestNotice | null;
  worldId: string;
  actions: AffairActions;
}) {
  const working = busy !== null;
  const ownerId = useId();
  const levelId = useId();
  const [target, setTarget] = useState('');
  const [level, setLevel] = useState<InvasionLevelName>('normal');
  const [picking, setPicking] = useState(false);
  const { allowed, portrait, invasion } = board;
  if (!board.me)
    return (
      <>
        <ContestStatus board={board} notice={notice} />
        <EmptyState title="이 월드에 장수가 없습니다">
          <Link to="/w/$worldId/create" params={{ worldId }}>
            장수 만들기
          </Link>
        </EmptyState>
      </>
    );
  const ownerProblem =
    board.points < board.costs.checkOwner
      ? { ok: false as const, code: 'NO_POINTS', reason: '유산 포인트가 충분하지 않습니다.' }
      : board.status === 'RUNNING'
        ? { ok: true as const }
        : { ok: false as const, code: 'WORLD_CLOSED', reason: '실행 중인 월드가 아닙니다.' };
  return (
    <>
      <ContestStatus board={board} notice={notice} />
      <Section title={displayName(board.me.name)} note={`유산 포인트 ${number(board.points)}`}>
        <ul className={own.rows}>
          <Row
            title="초상"
            note={
              portrait.own === null
                ? '계정에 올린 초상이 없습니다. 내 계정에서 올릴 수 있습니다.'
                : '내 계정에 올린 초상을 이 장수의 얼굴로 씁니다.'
            }
          >
            <div className={own.faces}>
              <Portrait id={portrait.current} name={board.me.name} variant="icon" size={48} decorative />
              {portrait.own !== null && portrait.own !== portrait.current ? (
                <button
                  type="button"
                  className="kit-button"
                  disabled={working}
                  onClick={() => actions.portrait(portrait.own)}
                >
                  내 초상 쓰기
                </button>
              ) : null}
              {portrait.current !== null ? (
                <button
                  type="button"
                  className="kit-button"
                  data-kind="secondary"
                  disabled={working}
                  onClick={() => actions.portrait(null)}
                >
                  기본 얼굴로
                </button>
              ) : null}
              <Link to="/account">내 계정</Link>
            </div>
          </Row>
          <Row
            title="휴가"
            note={
              board.vacationing
                ? '휴가 중입니다. 다시 활동하면 휴가가 끝납니다.'
                : '오래 들어오지 못할 때 내세요. 들어오지 않아 장수가 지워지는 때를 세 배로 늦춥니다.'
            }
          >
            <ActionButton allowed={allowed.vacation} busy={working} onClick={() => actions.simple('vacation')}>
              {board.vacationing ? '휴가 다시 내기' : '휴가 내기'}
            </ActionButton>
          </Row>
          <Row title="즉시 귀환" note="적의 땅에 홀로 남았을 때 턴을 쓰지 않고 가까운 아군 도시로 돌아옵니다.">
            <ActionButton allowed={allowed.retreat} busy={working} onClick={() => actions.simple('retreat')}>
              귀환
            </ActionButton>
          </Row>
          {board.early ? (
            <>
              <Row title="사전 거병" note="첫 달이 지나기 전에는 턴을 쓰지 않고 바로 세력을 일으킵니다.">
                <Confirmed
                  allowed={allowed.uprise}
                  busy={working}
                  label="거병하기"
                  question="지금 거병합니까?"
                  onConfirm={() => actions.simple('uprise')}
                />
              </Row>
              <Row
                title="장수 삭제"
                note="첫 달이 지나기 전에, 만든 지 두 턴이 지난 재야 장수만 지웁니다. 되돌릴 수 없습니다."
              >
                <Confirmed
                  allowed={allowed.leave}
                  busy={working}
                  label="장수 지우기"
                  question={`${displayName(board.me.name)}의 기록이 사라집니다. 지웁니까?`}
                  onConfirm={() => actions.simple('leave')}
                />
              </Row>
            </>
          ) : null}
          {board.repick ? (
            <Row
              title="장수 다시 고르기"
              note={
                board.repick.allowed.ok
                  ? '이름, 능력치, 특기, 숙련도가 고른 후보의 것으로 바뀝니다. 나라와 재산은 그대로입니다.'
                  : `${formatWhen(board.repick.from)}부터 다시 고를 수 있습니다.`
              }
            >
              <ActionButton
                allowed={board.repick.allowed}
                busy={working}
                kind="secondary"
                onClick={() => setPicking((now) => !now)}
              >
                {picking ? '후보 접기' : '후보 보기'}
              </ActionButton>
            </Row>
          ) : null}
        </ul>
        {picking && board.repick?.allowed.ok ? (
          <CandidatePicker
            worldId={worldId}
            busy={working}
            label="이 장수로 다시 고르기"
            onPick={(pick: CandidatePick, personality) =>
              actions.repick({ window: pick.window, index: pick.candidate.index, personality })
            }
          />
        ) : null}
      </Section>

      <Section title="장비" note="버린 물건은 돌려받을 수 없습니다">
        {board.items.length === 0 ? (
          <p className={styles.muted}>가진 장비가 없습니다.</p>
        ) : (
          <ul className={own.rows}>
            {board.items.map((item) => (
              <Row
                key={item.slot}
                title={item.name}
                note={`${EQUIPMENT_SLOT_NAMES[item.slot]}${item.unique ? ', 세상에 하나뿐인 유니크' : ''}`}
              >
                <Confirmed
                  allowed={
                    board.status === 'RUNNING'
                      ? { ok: true }
                      : { ok: false, code: 'WORLD_CLOSED', reason: '실행 중인 월드가 아닙니다.' }
                  }
                  busy={working}
                  label="버리기"
                  question={`${item.name}, 정말 버립니까?`}
                  onConfirm={() => actions.drop(item.slot)}
                />
              </Row>
            ))}
          </ul>
        )}
      </Section>

      <Section title="유산으로 하는 일" note={`유산 포인트 ${number(board.points)}`}>
        <ul className={own.rows}>
          <Row
            title={`무작위 유니크 (${number(board.costs.buyUnique)}포인트)`}
            note={
              board.uniqueOrdered
                ? '이미 샀습니다. 명령을 실행하면 받습니다.'
                : '빈자리에 맞는 유니크 하나를 무작위로 받습니다. 받을 물건이나 자리가 없으면 포인트를 돌려줍니다. 원하는 유니크는 경매에서 고릅니다.'
            }
          >
            <div className={own.faces}>
              <ActionButton
                allowed={allowed.buyUnique}
                busy={working}
                kind="accent"
                onClick={() => actions.simple('buyUnique')}
              >
                무작위 유니크 사기
              </ActionButton>
              <Link to="/w/$worldId/auction" params={{ worldId }} search={{ tab: 'unique' }}>
                유니크 경매
              </Link>
            </div>
          </Row>
          <Row
            title={`장수 주인 확인 (${number(board.costs.checkOwner)}포인트)`}
            note="장수를 맡은 사람의 별명을 봅니다. 상대에게는 누군가 확인했다는 기록만 남습니다."
          >
            <form
              className={styles.form}
              onSubmit={(event) => {
                event.preventDefault();
                if (target && ownerProblem.ok) actions.checkOwner(Number(target));
              }}
            >
              <label htmlFor={ownerId}>장수</label>
              <select
                id={ownerId}
                className="kit-input"
                value={target}
                onChange={(event) => setTarget(event.target.value)}
              >
                <option value="">고르세요</option>
                {board.people.map((person) => (
                  <option key={person.id} value={person.id}>
                    {person.name} ({person.nation?.name ?? '재야'})
                  </option>
                ))}
              </select>
              <ActionButton allowed={ownerProblem} busy={working || !target} type="submit">
                주인 확인
              </ActionButton>
            </form>
          </Row>
        </ul>
      </Section>

      {invasion.current || board.status === 'ENDED' ? (
        <Section title="이민족 소환" note="천하를 통일한 나라의 군주가 부릅니다">
          {invasion.current ? (
            <p>
              {formatWhen(invasion.current.started)}에 {INVASION_LEVEL_NAMES[invasion.current.level]} 난이도로
              불렀습니다.{' '}
              {invasion.current.won === null
                ? '아직 싸우고 있습니다.'
                : invasion.current.won
                  ? '모두 물리쳤습니다.'
                  : '이민족이 중원을 휩쓸었습니다.'}
            </p>
          ) : (
            <>
              <p className={styles.muted}>
                변방의 이민족이 한꺼번에 쳐들어옵니다. 부르면 끝난 월드가 다시 움직입니다. 통일 기록과 보상은 바뀌지
                않습니다.
              </p>
              <div className={styles.actions}>
                <label htmlFor={levelId}>난이도</label>
                <select
                  id={levelId}
                  className="kit-input"
                  value={level}
                  onChange={(event) => setLevel(event.target.value as InvasionLevelName)}
                >
                  {Object.entries(INVASION_LEVEL_NAMES).map(([key, name]) => (
                    <option key={key} value={key}>
                      {name}
                    </option>
                  ))}
                </select>
                <Confirmed
                  allowed={invasion.allowed}
                  busy={working}
                  label="이민족 부르기"
                  question="월드가 다시 움직입니다. 부릅니까?"
                  onConfirm={() => actions.invade(level)}
                />
              </div>
            </>
          )}
        </Section>
      ) : null}
    </>
  );
}
