import {
  adviseMoves,
  chooseComputerMove,
  createClash,
  moveHints,
  resolveRound,
  viewClash,
  type ClashLevel,
  type ClashChoice,
  type ClashMove,
  type ClashMoveHint,
  type ClashRound,
  type ClashSide,
  type ClashState,
} from '@opensamguk/rules/clash';
import { hasPublicImage, publicImageUrl } from '@opensamguk/shared/public-images';
import { Link } from '@tanstack/react-router';
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { josa } from '../mapEditor/josa';
import { Portrait } from '../portrait/Portrait';
import { assignDuty, BATTLES, dutiesOf, setupOf, type Battle, type Duties } from './battles';
import styles from './ClashPage.module.css';
import { ClashStage, type PlayingRound } from './ClashStage';
import type { SceneLook } from './stage/scene';

const other = (side: ClashSide): ClashSide => (side === 'attack' ? 'defend' : 'attack');
const SIDE_NAME = { attack: '공격', defend: '수비' } as const;
const GRADE = { strong: '강함', normal: '보통', weak: '약함' } as const;
const REASON = {
  troops: (loser: string) => `${loser} 군의 병력이 바닥나`,
  morale: (loser: string) => `${loser} 군의 사기가 무너져`,
  front: (loser: string) => `${loser} 군이 진영까지 밀려`,
  wall: () => '성벽이 무너져',
  time: () => '여섯 국면을 모두 치른 판정에서',
} as const;
const KEYART = 'apps/web/src/art/title/heroes.webp';
const keyart = hasPublicImage(KEYART)
  ? `linear-gradient(rgb(14 8 4 / 45%), rgb(14 8 4 / 78%)), url("${publicImageUrl(KEYART)}")`
  : undefined;
const number = new Intl.NumberFormat('ko-KR');

interface Game {
  battle: Battle;
  mine: ClashSide;
  level: ClashLevel;
  duties: Duties;
  state: ClashState;
  /** 받아들인 진언 가운데 이긴 국면 수, 부장 번호마다 */
  merits: Readonly<Record<number, number>>;
}
const begin = (battle: Battle, mine: ClashSide, level: ClashLevel, duties: Duties): Game => ({
  battle,
  mine,
  level,
  duties,
  state: createClash(setupOf(battle, mine, duties, crypto.randomUUID())),
  merits: {},
});

/** 혼자 하는 전투 연습장(INT-31, AC-INT-31-6). 결과는 월드에 반영하지 않는다. */
export function ClashPage() {
  const [game, setGame] = useState<Game | null>(null);
  useEffect(() => {
    document.title = '전투 연습장, 오픈삼국';
  }, []);
  return (
    <div className={styles.page} style={game ? undefined : { backgroundImage: keyart }}>
      <header className={`kit-bar-top ${styles.top}`}>
        <span className={styles.brand}>오픈삼국</span>
        <h1>{game ? game.battle.title : '전투 연습장'}</h1>
        {game ? (
          <button type="button" className="kit-button" data-kind="secondary" onClick={() => setGame(null)}>
            싸움 고르기
          </button>
        ) : (
          <Link to="/lobby" className="kit-button" data-kind="secondary">
            로비로
          </Link>
        )}
      </header>
      {game ? <Fight game={game} onChange={setGame} /> : <Choose onStart={setGame} />}
    </div>
  );
}

function Choose({ onStart }: { onStart: (game: Game) => void }) {
  const [battle, setBattle] = useState(BATTLES[0]!);
  const [mine, setMine] = useState<ClashSide>('attack');
  const [level, setLevel] = useState<ClashLevel>('easy');
  const [duties, setDuties] = useState<Duties>(() => dutiesOf(battle, mine));
  const pick = (next: Battle, side: ClashSide) => {
    setBattle(next);
    setMine(side);
    setDuties(dutiesOf(next, side));
  };
  const hints = useMemo(
    () => moveHints(viewClash(createClash(setupOf(battle, mine, dutiesOf(battle, mine), 'preview'))), mine),
    [battle, mine],
  );
  return (
    <main className={styles.choose}>
      <section className={`kit-window ${styles.pick}`} aria-labelledby="clash-battles">
        <h2 id="clash-battles" className="kit-title">
          싸움 고르기
        </h2>
        <p className={styles.lead}>
          싸움은 여섯 국면입니다. 국면마다 양쪽이 전법을 하나씩 고르고 동시에 씁니다. 여기서 이기든 지든 게임 속
          나라에는 영향이 없습니다.
        </p>
        <div className={styles.battles}>
          {BATTLES.map((row) => (
            <button
              key={row.id}
              type="button"
              className={styles.battle}
              aria-pressed={row.id === battle.id}
              onClick={() => pick(row, mine)}
            >
              <span className={styles.kind}>{row.mode === 'field' ? '야전' : '공성'}</span>
              <strong>{row.title}</strong>
              <small>{row.date}</small>
              <span>{row.summary}</span>
            </button>
          ))}
        </div>
        <blockquote className={styles.source}>
          <p lang="zh-Hant">{battle.source.text}</p>
          <p>{battle.source.meaning}</p>
          <footer>
            {battle.source.book}. {battle.source.play}
          </footer>
        </blockquote>
      </section>
      <section className={`kit-card ${styles.army}`} aria-labelledby="clash-army">
        <h2 id="clash-army">우리 편</h2>
        <div className={styles.sides}>
          {(['attack', 'defend'] as const).map((side) => {
            const { army, portraitId, title } = battle.sides[side];
            return (
              <button
                key={side}
                type="button"
                className={styles.side}
                aria-pressed={side === mine}
                onClick={() => pick(battle, side)}
              >
                <Portrait id={portraitId} name={army.commander.name} variant="icon" size={56} decorative />
                <span>
                  <small>{SIDE_NAME[side]}</small>
                  <strong>{army.commander.name}</strong>
                  <small>{title}</small>
                </span>
              </button>
            );
          })}
        </div>
        <h3>부장이 맡는 전법</h3>
        <p>부장의 능력이 높을수록 맡은 전법이 강해집니다. 부장은 국면마다 전법을 권하고 크게 지면 다쳐 물러납니다.</p>
        <ul className={styles.duties}>
          {battle.sides[mine].aides.map((aide) => (
            <li key={aide.id}>
              <Portrait id={aide.portraitId} name={aide.name} variant="icon" size={44} decorative />
              <label htmlFor={`duty-${aide.id}`}>
                <strong>{aide.name}</strong>
                <small>
                  통솔 {aide.leadership}, 무력 {aide.strength}, 지력 {aide.intel}
                </small>
              </label>
              <select
                id={`duty-${aide.id}`}
                value={duties[aide.id]}
                onChange={(event) => setDuties(assignDuty(duties, aide.id, event.target.value as ClashMove))}
              >
                {hints
                  .filter((hint) => !hint.signature)
                  .map((hint) => (
                    <option key={hint.move} value={hint.move}>
                      {hint.name}
                    </option>
                  ))}
              </select>
            </li>
          ))}
        </ul>
        <fieldset className={styles.levels}>
          <legend>상대</legend>
          {(['easy', 'normal'] as const).map((value) => (
            <label key={value}>
              <input type="radio" name="level" checked={level === value} onChange={() => setLevel(value)} />
              {value === 'easy' ? '쉬움' : '보통'}
            </label>
          ))}
        </fieldset>
        <button
          type="button"
          className="kit-button"
          data-kind="accent"
          onClick={() => onStart(begin(battle, mine, level, duties))}
        >
          출진
        </button>
      </section>
    </main>
  );
}

function Fight({ game, onChange }: { game: Game; onChange: (game: Game) => void }) {
  const { battle, mine, level, state } = game;
  const [playing, setPlaying] = useState<{ round: PlayingRound; next: Game } | null>(null);
  const view = useMemo(() => viewClash(state), [state]);
  const hints = useMemo(() => moveHints(view, mine), [view, mine]);
  const foeHints = useMemo(() => moveHints(view, other(mine)), [view, mine]);
  const advice = useMemo(() => adviseMoves(state, mine), [state, mine]);
  const names = useMemo(
    () =>
      Object.fromEntries(
        [...hints, ...foeHints].filter((hint) => !hint.signature).map((hint) => [hint.move, hint.name]),
      ),
    [hints, foeHints],
  );
  const look = useMemo(
    (): SceneLook => ({
      attack: battle.sides.attack.look,
      defend: battle.sides.defend.look,
      words: {
        attack: Object.fromEntries(battle.sides.attack.aides.map((aide) => [aide.id, aide.word])),
        defend: Object.fromEntries(battle.sides.defend.aides.map((aide) => [aide.id, aide.word])),
      },
    }),
    [battle],
  );
  const next = playing?.next;
  const finish = useCallback(() => {
    if (!next) return;
    setPlaying(null);
    onChange(next);
  }, [next, onChange]);

  const play = (choice: ClashChoice) => {
    if (playing || view.result) return;
    const foe = chooseComputerMove(state, other(mine), level);
    const moves = mine === 'attack' ? ([choice, foe] as const) : ([foe, choice] as const);
    const done = resolveRound(state, ...moves);
    const last = done.state.history.at(-1)!;
    const merits = { ...game.merits };
    if (last.winner === mine)
      for (const row of advice) if (row.choice === choice) merits[row.aideId] = (merits[row.aideId] ?? 0) + 1;
    const after = { ...game, state: done.state, merits };
    // 움직임을 줄인 화면은 장면을 건너뛰고 기록으로 본다.
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) onChange(after);
    else
      setPlaying({
        next: after,
        round: {
          before: view,
          after: viewClash(done.state),
          attackMove: last.attackMove,
          defendMove: last.defendMove,
          names: { attack: usedName(done.state, 'attack', last), defend: usedName(done.state, 'defend', last) },
          winner: last.winner,
          events: done.events,
        },
      });
  };

  return (
    <main className={styles.fight}>
      <div className={styles.field}>
        <ClashStage view={view} look={look} round={playing?.round ?? null} onDone={finish} />
        <div className={styles.banner}>
          <Army side="attack" game={game} />
          <Progress game={game} />
          <Army side="defend" game={game} />
        </div>
        <Aides side="attack" game={game} />
        <Aides side="defend" game={game} />
      </div>
      {view.result && !playing ? <Result game={game} onChange={onChange} /> : null}
      <section className={styles.table} data-playing={playing ? '' : undefined} aria-labelledby="clash-moves">
        <header>
          <h2 id="clash-moves" className={playing ? undefined : styles.srOnly}>
            {playing ? '전투 중' : view.result ? '싸움이 끝났습니다' : '이번 전법'}
          </h2>
          {playing ? (
            <>
              <p>
                {battle.sides.attack.army.commander.name}: <strong>{playing.round.names.attack}</strong>
                {', '}
                {battle.sides.defend.army.commander.name}: <strong>{playing.round.names.defend}</strong>
              </p>
              <button type="button" className="kit-button" data-kind="secondary" onClick={finish}>
                장면 넘기기
              </button>
            </>
          ) : null}
        </header>
        {view.result ? null : (
          <>
            <Counsel game={game} advice={advice} hints={hints} />
            <ul className={styles.hand}>
              {hints.map((hint) => (
                <Move
                  key={hint.choice}
                  hint={hint}
                  game={game}
                  names={names}
                  busy={playing !== null}
                  advisers={advice.filter((row) => row.choice === hint.choice).map((row) => row.aideId)}
                  onPlay={() => play(hint.choice)}
                />
              ))}
            </ul>
          </>
        )}
        <History game={game} />
      </section>
    </main>
  );
}

function Army({ side, game }: { side: ClashSide; game: Game }) {
  const { battle, state, mine } = game;
  const army = state[side];
  const left = Math.round((army.troops / army.startTroops) * 100);
  return (
    <section
      className={styles.force}
      data-side={side}
      data-mine={side === mine || undefined}
      aria-label={`${army.commander.name} 군`}
    >
      <Portrait
        id={battle.sides[side].portraitId}
        name={army.commander.name}
        variant="portrait"
        size={74}
        decorative
        className={styles.leader}
      />
      <div className={styles.numbers}>
        <h2>
          {army.commander.name}
          <small>{side === mine ? '우리 편' : '상대'}</small>
          <b>{number.format(army.troops)}</b>
        </h2>
        <Meter label="병력" value={left} text={`${number.format(army.troops)}명`} />
        <Meter label="사기" value={army.morale} text={String(Math.round(army.morale))} />
      </div>
    </section>
  );
}

/** 양쪽 가장자리에 세우는 부장 셋과 고유 전법. */
function Aides({ side, game }: { side: ClashSide; game: Game }) {
  const { battle, state } = game;
  const army = state[side];
  return (
    <section className={styles.wing} data-side={side} aria-label={`${army.commander.name} 군의 부장`}>
      <ul className={styles.aides}>
        {army.aides.map((aide) => (
          <li key={aide.id} data-wounded={aide.wounded}>
            <Portrait
              id={battle.sides[side].aides.find((row) => row.id === aide.id)?.portraitId}
              name={aide.name}
              variant="icon"
              size={44}
              decorative
            />
            <span>
              <b>{aide.name}</b>
              <small>{aide.wounded ? '부상' : moveName(game, side, aide.move)}</small>
            </span>
          </li>
        ))}
      </ul>
      <ul className={styles.signatures} aria-label="고유 전법">
        {moveHints(state, side)
          .filter((hint) => hint.signature)
          .map((hint) => (
            <li key={hint.choice} data-used={hint.signature!.used}>
              {hint.name}
              {hint.signature!.used ? <span className={styles.srOnly}> 이미 씀</span> : null}
            </li>
          ))}
      </ul>
    </section>
  );
}
/** 그 국면에 쓴 전법의 이름. 고유 전법이면 그 이름이다. */
const usedName = (state: ClashState, side: ClashSide, row: ClashRound) => {
  const choice = (side === 'attack' ? row.attackSignature : row.defendSignature) ?? row[`${side}Move`];
  return moveHints(state, side).find((hint) => hint.choice === choice)?.name ?? '';
};
const moveName = (game: Game, side: ClashSide, move: ClashMove) =>
  moveHints(game.state, side).find((hint) => hint.move === move)?.name ?? '';

function Meter({ label, value, text }: { label: string; value: number; text: string }) {
  return (
    <div className={styles.meter} data-kind={label === '병력' ? 'troops' : 'morale'}>
      <span>{label}</span>
      <i aria-hidden="true">
        <b style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
      </i>
      <span>{text}</span>
    </div>
  );
}

function Progress({ game: { state, mine } }: { game: Game }) {
  const share = state.mode === 'field' ? state.frontBp / 100 : 100 - state.wallBp / 100;
  return (
    <section className={styles.progress} aria-label="싸움의 형편">
      <strong>{state.result ? '싸움 끝' : `${state.round}국면`}</strong>
      <ol>
        {[1, 2, 3, 4, 5, 6].map((round) => {
          const done = state.history[round - 1];
          const mark = done ? (done.winner === null ? 'even' : done.winner === mine ? 'win' : 'lose') : undefined;
          return (
            <li key={round} data-mark={mark} aria-current={!done && round === state.round ? 'step' : undefined}>
              {mark ? { even: '비김', win: '승', lose: '패' }[mark] : round}
            </li>
          );
        })}
      </ol>
      <div className={styles.front} data-mode={state.mode}>
        <i style={{ width: `${share}%` }} />
      </div>
      <p>
        {state.mode === 'siege'
          ? `남은 성벽 ${Math.ceil(state.wallBp / 100)}%`
          : share === 50
            ? '팽팽하게 맞서고 있습니다'
            : `${state[share > 50 ? 'attack' : 'defend'].commander.name} 군이 밀어붙입니다`}
      </p>
    </section>
  );
}

function Counsel({
  game,
  advice,
  hints,
}: {
  game: Game;
  advice: ReturnType<typeof adviseMoves>;
  hints: ClashMoveHint[];
}) {
  const aides = game.battle.sides[game.mine].aides;
  if (advice.length === 0) return <p className={styles.quiet}>진언할 부장이 없습니다.</p>;
  return (
    <ul className={styles.counsel} aria-label="부장의 진언">
      {advice.map((row) => {
        const aide = aides.find((one) => one.id === row.aideId)!;
        return (
          <li key={row.aideId}>
            <Portrait id={aide.portraitId} name={aide.name} variant="icon" size={36} decorative />
            <p>
              <strong>
                {aide.name}, {hints.find((hint) => hint.choice === row.choice)?.name}
              </strong>
              {row.reason}
            </p>
          </li>
        );
      })}
    </ul>
  );
}

function Move({
  hint,
  game,
  names,
  busy,
  advisers,
  onPlay,
}: {
  hint: ClashMoveHint;
  game: Game;
  names: Record<string, string>;
  busy: boolean;
  advisers: number[];
  onPlay: () => void;
}) {
  const aides = game.battle.sides[game.mine].aides;
  const { signature } = hint;
  const source =
    signature?.slot === 'corps'
      ? game.battle.sides[game.mine].crewName
      : `특기 ${game.battle.sides[game.mine].army.specialty}`;
  const list = (moves: ClashMove[]) => moves.map((move) => names[move]).join(', ');
  // 야전은 같은 수끼리 비기는 것이 당연하니 적지 않는다.
  const ties = hint.ties.filter((move) => move !== hint.move);
  const leader = aides.find((aide) => aide.id === hint.aideId);
  return (
    <li data-signature={signature ? '' : undefined}>
      <button type="button" className={styles.move} disabled={busy || !hint.available} onClick={onPlay}>
        <span className={styles.head}>
          <strong>{hint.name}</strong>
          <em data-grade={hint.available && !hint.tired ? hint.grade : 'weak'}>
            {signature?.used ? '이미 씀' : !hint.available ? '못 씀' : hint.tired ? '지침' : GRADE[hint.grade]}
          </em>
        </span>
        {signature ? (
          <span>
            {source}의 전법입니다. {names[hint.move]}처럼 싸우고 {signature.effect}. 한 번만 쓸 수 있습니다.
          </span>
        ) : (
          <span>{hint.description}</span>
        )}
        {hint.reasons[0] && !signature?.used ? <span className={styles.why}>{hint.reasons[0]}</span> : null}
        <small>
          유리: {list(hint.beats) || '없음'}
          <br />
          불리: {list(hint.losesTo) || '없음'}
          {ties.length > 0 ? (
            <>
              <br />
              비김: {list(ties)}
            </>
          ) : null}
        </small>
        <span className={styles.who}>
          {leader ? `부장 ${leader.name}` : '맡은 부장 없음'}
          {advisers.length > 0 ? <b>진언 {advisers.length}</b> : null}
        </span>
      </button>
    </li>
  );
}

function History({ game: { state } }: { game: Game }) {
  const last = state.history.at(-1);
  if (!last) return null;
  const loss = (value: number) => (value < 0 ? `${number.format(-value)}명 되찾음` : `${number.format(value)}명 잃음`);
  return (
    <>
      <p className={styles.srOnly} role="status">
        {last.round}국면. {last.text}
      </p>
      <details className={styles.history}>
        <summary>
          {last.round}국면: {last.text}
        </summary>
        <ol>
          {state.history.map((row) => (
            <li key={row.round}>
              <strong>
                {row.round}국면 {usedName(state, 'attack', row)}, {usedName(state, 'defend', row)}
              </strong>{' '}
              {row.text} {state.attack.commander.name} 군 {loss(row.attackLoss)}, {state.defend.commander.name} 군{' '}
              {loss(row.defendLoss)}.
            </li>
          ))}
        </ol>
      </details>
    </>
  );
}

function Result({ game, onChange }: { game: Game; onChange: (game: Game) => void }) {
  const { battle, mine, level, duties, state, merits } = game;
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus({ preventScroll: true }), []);
  const { winner, reason } = state.result!;
  const wins = state.history.filter((row) => row.winner === mine).length;
  const praised = battle.sides[mine].aides.filter((aide) => merits[aide.id]);
  const best = state.history.reduce((a, b) =>
    Math.abs(b.attackLoss - b.defendLoss) > Math.abs(a.attackLoss - a.defendLoss) ? b : a,
  );
  return (
    <div className={styles.end}>
      <section className={`kit-window ${styles.result}`} data-won={winner === mine} aria-labelledby="clash-result">
        <h2 id="clash-result" ref={heading} tabIndex={-1}>
          {winner === mine ? '승리' : '패배'}
        </h2>
        <div className={styles.versus}>
          {(['attack', 'defend'] as const).map((side) => {
            const army = state[side];
            const lost = army.startTroops - army.troops;
            return (
              <figure key={side} data-side={side} data-lost={side !== winner || undefined}>
                <Portrait
                  id={battle.sides[side].portraitId}
                  name={army.commander.name}
                  variant="portrait"
                  size={148}
                  decorative
                />
                <figcaption>
                  <strong>{army.commander.name}</strong>
                  <span>
                    잃은 병력 <b>{number.format(lost)}</b>
                  </span>
                  <i style={{ '--v': `${(army.troops / army.startTroops) * 100}%` } as CSSProperties} />
                  <span>
                    남은 병력 <b>{number.format(army.troops)}</b>
                  </span>
                </figcaption>
              </figure>
            );
          })}
        </div>
        <p className={styles.reason}>
          {REASON[reason](state[other(winner)].commander.name)} {state[winner].commander.name} 군이 이겼습니다. 우리는{' '}
          {state.history.length}국면 가운데 {wins}번 이겼습니다.
        </p>
        <p>
          승부는 {best.round}국면에서 갈렸습니다. {josa(usedName(state, 'attack', best), '와/과')}{' '}
          {josa(usedName(state, 'defend', best), '이/가')} 맞붙은 때입니다.
        </p>
        {praised.length > 0 ? (
          <ul className={styles.praised} aria-label="진언으로 공을 세운 부장">
            {praised.map((aide) => (
              <li key={aide.id}>
                <Portrait id={aide.portraitId} name={aide.name} variant="icon" size={40} decorative />
                <span>
                  <b>{aide.name}</b> 진언 {merits[aide.id]}번 적중
                </span>
              </li>
            ))}
          </ul>
        ) : null}
        <div className={styles.again}>
          <button
            type="button"
            className="kit-button"
            data-kind="accent"
            onClick={() => onChange(begin(battle, mine, level, duties))}
          >
            다시 싸우기
          </button>
          <button
            type="button"
            className="kit-button"
            data-kind="secondary"
            onClick={() => onChange(begin(battle, other(mine), level, dutiesOf(battle, other(mine))))}
          >
            편 바꾸기
          </button>
        </div>
      </section>
    </div>
  );
}
