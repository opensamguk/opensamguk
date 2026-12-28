import {
  SURVEY_REVEALS,
  type SurveyBoard,
  type SurveyComment,
  type SurveyItem,
  type SurveyReveal,
} from '@opensamguk/shared';
import { useId, useState } from 'react';
import styles from '../contest/Contest.module.css';
import { Section } from '../contest/ContestParts';
import { number } from '../contest/contestView';
import type { ContestNotice } from '../contest/useContestRequest';
import { EmptyState } from '../ui/States';
import own from './Affairs.module.css';

export type SurveyDraft = {
  title: string;
  body: string;
  options: string[];
  multiple: number;
  reveal: SurveyReveal;
  endsAt: string | null;
};
type Actions = {
  vote: (id: number, revision: number, choices: number[]) => void;
  comment: (id: number, text: string) => Promise<boolean>;
  create: (draft: SurveyDraft, closePrevious: boolean) => Promise<boolean>;
  /** revision은 고치기를 시작했을 때 본 내용 번호다. 그사이 바뀌었으면 서버가 거절한다. */
  update: (id: number, revision: number, draft: SurveyDraft) => Promise<boolean>;
  close: (id: number) => void;
};
const day = (value: string) =>
  new Date(value).toLocaleString('ko-KR', { month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const choiceText = (multiple: number) =>
  multiple === 0 ? '여러 개를 고를 수 있습니다' : multiple === 1 ? '하나를 고릅니다' : `${multiple}개까지 고릅니다`;

/** 여러 줄 글을 항목 목록으로 바꾼다. 빈 줄과 앞뒤 공백은 버린다. */
export const readOptions = (text: string) =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

/** datetime-local 칸의 값과 주고받는 시각을 바꾼다. */
export const toLocalInput = (value: string | null) => {
  if (!value) return '';
  const at = new Date(value);
  return new Date(at.getTime() - at.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};

function SurveyForm({
  survey,
  blocked,
  busy,
  onSave,
  onCancel,
}: {
  survey: SurveyItem | null;
  /** 저장할 수 없게 된 까닭. 적어 둔 내용은 옮겨 적을 수 있게 남긴다. */
  blocked: string | null;
  busy: boolean;
  onSave: (draft: SurveyDraft, closePrevious: boolean) => Promise<boolean>;
  onCancel: () => void;
}) {
  const id = useId();
  const [title, setTitle] = useState(survey?.title ?? '');
  const [body, setBody] = useState(survey?.body ?? '');
  const [options, setOptions] = useState(survey?.options.join('\n') ?? '');
  const [multiple, setMultiple] = useState(String(survey?.multiple ?? 1));
  const [reveal, setReveal] = useState<SurveyReveal>(survey?.reveal ?? 'after_vote');
  const [endsAt, setEndsAt] = useState(toLocalInput(survey?.endsAt ?? null));
  const [closePrevious, setClosePrevious] = useState(true);
  const rows = readOptions(options);
  const count = Number(multiple);
  const problem = !title.trim()
    ? '제목을 적으세요.'
    : rows.length < 2 || rows.length > 30
      ? '항목은 2개에서 30개까지 적으세요.'
      : new Set(rows).size !== rows.length
        ? '같은 항목이 두 번 있습니다.'
        : !Number.isInteger(count) || count < 0 || count > rows.length || multiple.trim() === ''
          ? '고를 수 있는 수를 다시 적으세요.'
          : null;
  return (
    <form
      className={own.fields}
      aria-label={survey ? '설문 고치기' : '새 설문'}
      onSubmit={(event) => {
        event.preventDefault();
        if (problem || blocked) return;
        void onSave(
          {
            title: title.trim(),
            body: body.trim(),
            options: rows,
            multiple: count,
            reveal,
            endsAt: endsAt ? new Date(endsAt).toISOString() : null,
          },
          closePrevious,
        ).then((ok) => ok && onCancel());
      }}
    >
      <label htmlFor={`${id}-title`}>제목</label>
      <input
        id={`${id}-title`}
        className="kit-input"
        maxLength={200}
        value={title}
        onChange={(event) => setTitle(event.target.value)}
      />
      <label htmlFor={`${id}-body`}>설명</label>
      <textarea
        id={`${id}-body`}
        className="kit-input"
        maxLength={5000}
        value={body}
        onChange={(event) => setBody(event.target.value)}
      />
      <label htmlFor={`${id}-options`}>항목 (한 줄에 하나씩)</label>
      <textarea
        id={`${id}-options`}
        className="kit-input"
        value={options}
        onChange={(event) => setOptions(event.target.value)}
      />
      <label htmlFor={`${id}-multiple`}>고를 수 있는 수 (0이면 제한 없음)</label>
      <input
        id={`${id}-multiple`}
        className="kit-input num"
        type="number"
        min={0}
        max={30}
        value={multiple}
        onChange={(event) => setMultiple(event.target.value)}
      />
      <label htmlFor={`${id}-reveal`}>결과를 보이는 때</label>
      <select
        id={`${id}-reveal`}
        className="kit-input"
        value={reveal}
        onChange={(event) => setReveal(event.target.value as SurveyReveal)}
      >
        {Object.entries(SURVEY_REVEALS).map(([key, name]) => (
          <option key={key} value={key}>
            {name}
          </option>
        ))}
      </select>
      <label htmlFor={`${id}-ends`}>끝나는 때 (비우면 직접 끝낼 때까지)</label>
      <input
        id={`${id}-ends`}
        className="kit-input"
        type="datetime-local"
        value={endsAt}
        onChange={(event) => setEndsAt(event.target.value)}
      />
      {survey ? null : (
        <label className={styles.check}>
          <input type="checkbox" checked={closePrevious} onChange={(event) => setClosePrevious(event.target.checked)} />
          앞서 연 설문을 끝낸다
        </label>
      )}
      {blocked ? (
        <p className={styles.notice} data-tone="error" role="alert">
          {blocked}
        </p>
      ) : null}
      {problem ? <p className={styles.muted}>{problem}</p> : null}
      <div className={styles.actions}>
        <button
          type="submit"
          className="kit-button"
          data-kind="accent"
          disabled={busy || problem !== null || blocked !== null}
        >
          {survey ? '고친 내용 저장' : '설문 열기'}
        </button>
        <button type="button" className="kit-button" data-kind="secondary" onClick={onCancel}>
          그만두기
        </button>
      </div>
    </form>
  );
}

function Ballot({
  survey,
  board,
  busy,
  changed,
  onVote,
}: {
  survey: SurveyItem;
  board: SurveyBoard;
  busy: boolean;
  changed: boolean;
  onVote: (choices: number[]) => void;
}) {
  const [choices, setChoices] = useState<number[]>(survey.mine ?? []);
  const votable = survey.open && survey.mine === null && board.me !== null;
  const single = survey.multiple === 1;
  const shown = votable ? choices : (survey.mine ?? []);
  const toggle = (index: number) =>
    setChoices((now) =>
      single
        ? [index]
        : now.includes(index)
          ? now.filter((row) => row !== index)
          : survey.multiple > 0 && now.length >= survey.multiple
            ? now
            : [...now, index].sort((a, b) => a - b),
    );
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (votable && choices.length > 0) onVote(choices);
      }}
    >
      {changed ? (
        <p className={styles.notice} data-tone="info" role="status">
          설문 내용이 바뀌어 고른 항목을 비웠습니다. 다시 읽고 골라 주세요.
        </p>
      ) : null}
      <fieldset className={own.options} disabled={!votable}>
        <legend className={styles.muted}>
          {choiceText(survey.multiple)}. {number(survey.voters)}명이 투표했습니다.
        </legend>
        {survey.options.map((option, index) => {
          const votes = survey.counts?.[index];
          const percent = votes === undefined || survey.voters === 0 ? 0 : (votes / survey.voters) * 100;
          return (
            <label key={index} className={own.option}>
              <input
                type={single ? 'radio' : 'checkbox'}
                name={`survey-${survey.id}`}
                checked={shown.includes(index)}
                onChange={() => toggle(index)}
              />
              <span>{option}</span>
              {votes === undefined ? (
                <span />
              ) : (
                <>
                  <span className="num">
                    {number(votes)}표 ({percent.toFixed(1)}%)
                  </span>
                  <span className="kit-gauge" aria-hidden="true">
                    <i style={{ width: `${percent}%` }} />
                  </span>
                </>
              )}
            </label>
          );
        })}
      </fieldset>
      {votable ? (
        <button type="submit" className="kit-button" data-kind="accent" disabled={busy || choices.length === 0}>
          투표
        </button>
      ) : null}
      <p className={styles.muted}>
        {survey.mine !== null
          ? survey.mine.length > 0
            ? '투표를 마쳤습니다.'
            : '이 장수의 앞 주인이 이미 투표했습니다.'
          : !survey.open
            ? '끝난 설문입니다.'
            : board.me === null
              ? '이 월드에 장수가 있어야 투표할 수 있습니다.'
              : board.gold === null
                ? '끝난 월드라 투표 보상은 없습니다.'
                : `투표하면 금 ${number(board.gold)}을 받고 유니크를 얻을 수도 있습니다.`}{' '}
        {survey.counts === null ? `결과는 ${SURVEY_REVEALS[survey.reveal]} 보입니다.` : null}
      </p>
    </form>
  );
}

export function SurveyView({
  board,
  surveyId,
  comments,
  busy,
  notice,
  onPick,
  actions,
}: {
  board: SurveyBoard;
  surveyId: number | null;
  comments: SurveyComment[] | null;
  busy: boolean;
  notice: ContestNotice | null;
  onPick: (id: number) => void;
  actions: Actions;
}) {
  // 고치기는 시작했을 때의 설문을 붙잡는다. 목록에서 빠져도 새 설문 등록으로 바뀌지 않는다.
  const [editing, setEditing] = useState<'new' | SurveyItem | null>(null);
  const [text, setText] = useState('');
  const commentId = useId();
  const survey = board.rows.find((row) => row.id === surveyId) ?? null;
  // 이 설문을 처음 열었을 때의 내용 번호. 달라지면 고른 항목을 비우고 알린다.
  const [seen, setSeen] = useState({ id: survey?.id, revision: survey?.revision });
  if (survey && seen.id !== survey.id) setSeen({ id: survey.id, revision: survey.revision });
  const target = editing === null || editing === 'new' ? null : editing;
  const latest = target && board.rows.find((row) => row.id === target.id);
  const blocked = !target
    ? null
    : !latest
      ? '고치던 설문이 목록에서 사라져 저장할 수 없습니다. 그만두고 목록을 다시 봐 주세요.'
      : latest.revision !== target.revision || !latest.open || latest.voters > 0
        ? '고치는 사이 설문이 바뀌어 저장할 수 없습니다. 그만두고 새 내용을 본 뒤 다시 고쳐 주세요.'
        : null;
  // 고르지 않고 맨 앞 설문을 보다가 고치기 시작하면 그 설문을 고른 것으로 둔다. 새 설문이 열려도 양식이 닫히지 않는다.
  const start = (next: 'new' | SurveyItem) => {
    if (survey) onPick(survey.id);
    setEditing(next);
  };
  return (
    <>
      {notice ? (
        <p className={styles.notice} data-tone={notice.tone} role={notice.tone === 'error' ? 'alert' : 'status'}>
          {notice.text}
        </p>
      ) : null}
      {board.admin ? (
        <Section title="설문 관리">
          {editing === null ? (
            <div className={styles.actions}>
              <button type="button" className="kit-button" onClick={() => start('new')}>
                새 설문
              </button>
              {survey?.open ? (
                <>
                  {survey.voters === 0 ? (
                    <button type="button" className="kit-button" onClick={() => start(survey)}>
                      보고 있는 설문 고치기
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="kit-button"
                    data-kind="danger"
                    disabled={busy}
                    onClick={() => actions.close(survey.id)}
                  >
                    보고 있는 설문 끝내기
                  </button>
                </>
              ) : null}
            </div>
          ) : (
            <SurveyForm
              survey={target}
              blocked={blocked}
              busy={busy}
              onCancel={() => setEditing(null)}
              onSave={(draft, closePrevious) =>
                target ? actions.update(target.id, target.revision, draft) : actions.create(draft, closePrevious)
              }
            />
          )}
        </Section>
      ) : null}
      {survey ? (
        <Section
          title={survey.title}
          note={`${day(survey.createdAt)} 시작${survey.endsAt ? `, ${day(survey.endsAt)} 끝` : ''}`}
        >
          {survey.body ? <p className={own.body}>{survey.body}</p> : null}
          <Ballot
            key={`${survey.id}:${survey.revision}:${survey.mine === null}`}
            survey={survey}
            board={board}
            busy={busy}
            changed={survey.revision !== seen.revision && survey.id === seen.id && survey.mine === null}
            onVote={(choices) => actions.vote(survey.id, survey.revision, choices)}
          />
          <h3>의견 {number(survey.comments)}</h3>
          {comments === null ? null : (
            <ul className={own.comments} aria-label="의견">
              {comments.map((row) => (
                <li key={row.id}>
                  <strong>{row.name}</strong>{' '}
                  <span className={styles.muted}>
                    {row.nation ?? '재야'}, {day(row.createdAt)}
                  </span>
                  <p>{row.text}</p>
                </li>
              ))}
            </ul>
          )}
          {board.me ? (
            <form
              className={styles.form}
              onSubmit={(event) => {
                event.preventDefault();
                const value = text.trim();
                if (value) void actions.comment(survey.id, value).then((ok) => ok && setText(''));
              }}
            >
              <label htmlFor={commentId}>의견</label>
              <input
                id={commentId}
                className="kit-input"
                maxLength={200}
                value={text}
                onChange={(event) => setText(event.target.value)}
              />
              <button type="submit" className="kit-button" disabled={busy || !text.trim()}>
                남기기
              </button>
            </form>
          ) : null}
        </Section>
      ) : (
        <EmptyState title={board.rows.length > 0 ? '보던 설문이 목록에 없습니다' : '아직 열린 설문이 없습니다'}>
          운영자가 설문을 열면 여기에서 투표합니다.
        </EmptyState>
      )}
      {board.rows.length > 1 ? (
        <Section title="설문 목록">
          <ul className={styles.bettingList}>
            {board.rows.map((row) => (
              <li key={row.id}>
                <button type="button" aria-pressed={row.id === surveyId} onClick={() => onPick(row.id)}>
                  <span>{row.open ? '진행 중' : '끝남'}</span>
                  <strong>{row.title}</strong>
                  <span className={styles.muted}>{day(row.createdAt)}</span>
                  <span className="num">{number(row.voters)}명</span>
                </button>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
    </>
  );
}
