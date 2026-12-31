// 병종 고르기(D-122). 왼쪽에 고른 병종의 군세와 능력, 오른쪽에 병종 카드를 병과별로 둔다.
// 병종표의 수치와 서버가 계산한 모집 조건 사유를 그대로 보인다. 못 뽑는 병종은 그림을 어둡게 하고 까닭을 카드에 적는다.
import { armMatchups } from '@opensamguk/shared/matchup';
import { hasPublicImage, publicImageUrl } from '@opensamguk/shared/public-images';
import { useId, type CSSProperties } from 'react';
import type { ArgContext } from './CommandArgsScreen';
import styles from './UnitPicker.module.css';

const n = (value: number) => value.toLocaleString('ko-KR');
const rate = (value: number) => value.toLocaleString('ko-KR', { maximumFractionDigits: 2 });

/** 병종 그림 한 장은 2x2 칸이다: 위는 앞모습, 아래는 뒷모습, 오른쪽은 무기를 휘두르는 자세. */
function Soldier({ id, act = false, size }: { id: number; act?: boolean; size: number }) {
  const path = `apps/web/src/art/battle/units/${id}.webp`;
  if (!hasPublicImage(path)) return null;
  return (
    <span
      className={styles.soldier}
      aria-hidden="true"
      style={{
        width: size,
        height: size,
        backgroundImage: `url("${publicImageUrl(path)}")`,
        backgroundPosition: act ? '100% 0' : '0 0',
      }}
    />
  );
}

/** 카드에는 모자란 조건만 적는다. 온 문장은 왼쪽 판이 보인다. */
const shortReason = (message: string) => message.replace(/^지금은 고를 수 없는 병종입니다\.\s*(?=\S)/, '');

/** 군세: 세 줄로 어긋나게 선다. 앞줄만 무기를 내민다. */
const RANKS: ReadonlyArray<{ x: number; y: number; size: number; act: boolean }> = [
  { x: 16, y: 40, size: 92, act: false },
  { x: 39, y: 34, size: 92, act: false },
  { x: 63, y: 40, size: 92, act: false },
  { x: 86, y: 35, size: 92, act: false },
  { x: 27, y: 62, size: 112, act: false },
  { x: 54, y: 58, size: 112, act: false },
  { x: 80, y: 63, size: 112, act: false },
  { x: 14, y: 90, size: 136, act: true },
  { x: 47, y: 92, size: 136, act: true },
  { x: 82, y: 90, size: 136, act: true },
];

export function UnitPicker({
  label,
  value,
  options,
  onChange,
  context,
  note = null,
}: {
  context: ArgContext;
  label: string;
  value: string;
  options: ReadonlyArray<{ value: string; label: string }>;
  onChange: (value: string) => void;
  note?: string | null;
}) {
  // 한 화면에 고르기 판이 둘이면(전환 전과 후) 라디오 묶음이 섞이지 않게 이름을 따로 짓는다.
  const group = useId();
  const unitSet = context.unitSet;
  const allowed = new Set(options.map((option) => option.value));
  const rows = (unitSet?.crewTypes ?? []).filter((unit) => allowed.has(String(unit.id)));
  const armName = (armType: number | string) => unitSet?.armTypes[String(armType)] ?? '';
  // 병과별로 묶는다. 병종표 순서를 그대로 쓴다.
  const arms = [...new Set(rows.map((unit) => unit.armType))];
  const me = context.me;
  const failureOf = (id: number) => context.recruitment?.byCrewType[String(id)] ?? null;
  const picked = rows.find((unit) => String(unit.id) === value);
  const now = me && me.crew > 0 ? unitSet?.crewTypes.find((unit) => unit.id === me.crewType) : undefined;
  const top = (key: 'attack' | 'defence' | 'speed' | 'avoid') => Math.max(1, ...rows.map((unit) => unit[key]));
  // 상성은 전투와 같은 계산으로 구한 피해 배율이다. 1배인 병과는 적지 않는다.
  const matchups = picked && unitSet ? armMatchups(unitSet, picked.id) : [];
  const facing = (side: 'dealt' | 'taken') =>
    matchups
      .filter(({ armType, [side]: [min, max] }) => armName(armType) !== '' && (rate(min) !== '1' || rate(max) !== '1'))
      .map(({ armType, [side]: [min, max] }) => ({
        name: armName(armType),
        text: rate(min) === rate(max) ? `${rate(min)}배` : `${rate(min)}~${rate(max)}배`,
        good: min >= 1 ? side === 'dealt' : max <= 1 ? side === 'taken' : null,
      }));
  const matches = [
    ['주는 피해', facing('dealt')],
    ['받는 피해', facing('taken')],
  ] as const;
  const status: Array<[string, string]> = me
    ? [
        ['통솔', n(me.leadership)],
        ['최대 병력', n((me.commandLeadership ?? me.leadership) * 100)],
        ['지금 병종', me.crew > 0 ? (now?.name ?? `병종 ${me.crewType}`) : '없음'],
        ['지금 병력', n(me.crew)],
        ['금', n(me.gold)],
        ...(context.tech === undefined ? [] : [['국가 기술', n(context.tech)] as [string, string]]),
      ]
    : [];
  const failure = picked ? failureOf(picked.id) : null;
  return (
    <section className={styles.picker} aria-label={`${label} 고르기`}>
      {picked ? (
        <div className={styles.detail}>
          <div className={styles.field} data-blocked={failure !== null}>
            {RANKS.map((rank, index) => (
              <span
                key={index}
                className={styles.rank}
                style={{ '--x': `${rank.x}%`, '--y': `${rank.y}%`, '--i': index } as CSSProperties}
              >
                <Soldier id={picked.id} act={rank.act} size={rank.size} />
              </span>
            ))}
          </div>
          <h3 className={styles.name}>
            {picked.name}
            <small>{armName(picked.armType)}</small>
          </h3>
          {picked.info ? <p className={styles.info}>{picked.info.join(' ')}</p> : null}
          <dl className={styles.bars}>
            {(
              [
                ['공격', 'attack'],
                ['방어', 'defence'],
                ['기동', 'speed'],
                ['회피', 'avoid'],
              ] as const
            ).map(([name, key]) => {
              const gap = now && now.id !== picked.id ? picked[key] - now[key] : 0;
              return (
                <div key={key} style={{ '--v': `${(picked[key] / top(key)) * 100}%` } as CSSProperties}>
                  <dt>{name}</dt>
                  <dd>
                    {n(picked[key])}
                    {gap === 0 ? null : <span data-up={gap > 0}>{gap > 0 ? `+${gap}` : gap}</span>}
                  </dd>
                </div>
              );
            })}
          </dl>
          {matches.some(([, rows]) => rows.length > 0) ? (
            <dl className={styles.match}>
              {matches.map(([title, rows]) =>
                rows.length ? (
                  <div key={title}>
                    <dt>{title}</dt>
                    {rows.map((row) => (
                      <dd key={row.name} data-good={row.good ?? undefined}>
                        {row.name} <b>{row.text}</b>
                      </dd>
                    ))}
                  </div>
                ) : null,
              )}
            </dl>
          ) : null}
          <p className={styles.price}>
            100명에 금 <b>{n(picked.cost)}</b> 쌀 <b>{n(picked.rice)}</b>
          </p>
          {failure ? <p className={styles.blocked}>{failure.message}</p> : null}
        </div>
      ) : null}
      <div className={styles.side}>
        {status.length > 0 ? (
          <dl className={styles.status} data-testid="recruit-status">
            {status.map(([name, text]) => (
              <div key={name}>
                <dt>{name}</dt>
                <dd>{text}</dd>
              </div>
            ))}
          </dl>
        ) : null}
        {note ? (
          <p className={styles.note} role="note">
            {note}
          </p>
        ) : null}
        <div role="radiogroup" aria-label={label} className={styles.arms}>
          {rows.length === 0
            ? options.map((option) => (
                <label key={option.value} className={styles.plain}>
                  <input
                    type="radio"
                    name={group}
                    value={option.value}
                    checked={option.value === value}
                    onChange={() => onChange(option.value)}
                  />
                  {option.label}
                </label>
              ))
            : arms.map((arm) => (
                <div key={arm} className={styles.arm}>
                  {arms.length > 1 && armName(arm) ? <h3 className={styles.armName}>{armName(arm)}</h3> : null}
                  <div className={styles.cards}>
                    {rows
                      .filter((unit) => unit.armType === arm)
                      .map((unit) => {
                        const reason = failureOf(unit.id);
                        const checked = String(unit.id) === value;
                        return (
                          <label
                            key={unit.id}
                            className={styles.card}
                            data-checked={checked}
                            data-blocked={reason !== null}
                            title={unit.info?.join(' ')}
                          >
                            <input
                              type="radio"
                              name={group}
                              value={unit.id}
                              checked={checked}
                              onChange={() => onChange(String(unit.id))}
                              aria-label={unit.name}
                            />
                            <Soldier id={unit.id} size={92} />
                            <strong>{unit.name}</strong>
                            <span className={styles.numbers}>
                              <span>
                                공 <b>{unit.attack}</b>
                              </span>
                              <span>
                                방 <b>{unit.defence}</b>
                              </span>
                              <span>
                                금 <b>{unit.cost}</b>
                              </span>
                              <span>
                                쌀 <b>{unit.rice}</b>
                              </span>
                            </span>
                            {reason ? <span className={styles.reason}>{shortReason(reason.message)}</span> : null}
                          </label>
                        );
                      })}
                  </div>
                </div>
              ))}
        </div>
      </div>
    </section>
  );
}
