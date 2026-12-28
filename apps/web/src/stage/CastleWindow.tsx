// 성 도면(D-123). 전경에서 구역 나무패를 누르면 뜬다. 성벽 안팎의 땅을 위에서 내려다본 먹선 도면으로 그리고,
// 칸을 누르면 오른쪽에 지을 수 있는 건물이나 철거를 보인다. 땅 슬롯 규칙과 막힌 이유는 서버 land 값 그대로다(D-107).
// land가 없으면(재야, 적 성) 빈 도면과 건물 목록을 보기만 한다.
import { useMemo, useState, type KeyboardEvent } from 'react';
import {
  CITY_LAND,
  buildingName,
  facilityIcon,
  stageArt,
  type CityGrade,
  type CityLand,
  type LandSlot,
} from './cityLand';
import { DISTRICTS, districtOf, type DistrictKey } from './cityPictures';
import { LotPicker, type Reserve } from './LotWindow';
import { UpgradePanel, type ScaleReserve } from './UpgradePanel';
import styles from './CastleWindow.module.css';

/** 성 안에 짓는 건물(INT-28 "성 안과 성 밖", 사용자 확정). 아이콘 이름, 이름, 맞추는 수치, 조건. */
export const INSIDE_BUILDINGS: ReadonlyArray<{
  icon: string;
  name: string;
  effect: string;
  limit?:
    | { kind: 'onePerCity' }
    | { kind: 'grade'; grades: readonly CityGrade[]; label: string }
    | { kind: 'city'; city: string };
}> = [
  {
    icon: 'office',
    name: '관청',
    effect: '명령 비용 감소(군사, 인재, 외교, 계략 가운데 하나)',
    limit: { kind: 'onePerCity' },
  },
  { icon: 'tally', name: '부절대', effect: '장수 행동 관련', limit: { kind: 'onePerCity' } },
  { icon: 'market', name: '시장', effect: '상업' },
  {
    icon: 'grand',
    name: '대시장',
    effect: '상업(시장의 3배)',
    limit: { kind: 'grade', grades: ['경', '특', '대'], label: '대 이상' },
  },
  { icon: 'mint', name: '조폐', effect: '이웃 시장 1.5배' },
  { icon: 'black', name: '암시장', effect: '상업(시장의 0.8배), 매년 1월 철거' },
  { icon: 'house', name: '민가', effect: '인구 상한' },
  { icon: 'patrol', name: '순찰소', effect: '치안' },
  { icon: 'shrine', name: '사당', effect: '민심' },
  { icon: 'academy', name: '학사', effect: '나라 기술' },
  { icon: 'clinic', name: '의원', effect: '장수 부상 회복' },
  { icon: 'tavern', name: '주점', effect: '인재 탐색' },
  { icon: 'forge', name: '대장간', effect: '보병, 궁병 장비' },
  { icon: 'workshop', name: '공방', effect: '병기(충차, 투석)' },
  { icon: 'arsenal', name: '무고', effect: '수비' },
  { icon: 'sparrow', name: '동작대', effect: '명성 등 특수', limit: { kind: 'city', city: '업' } },
];

/** 이 성에서 지을 수 없는 이유. 지을 수 있으면 null. */
export function insideBlock(
  building: (typeof INSIDE_BUILDINGS)[number],
  grade: CityGrade,
  cityName: string,
): string | null {
  const limit = building.limit;
  if (!limit) return null;
  if (limit.kind === 'grade') return limit.grades.includes(grade) ? null : limit.label;
  if (limit.kind === 'city') return cityName === limit.city ? null : `${limit.city} 한정`;
  return null;
}

const CELL = 48;
/** 성벽과 둘레 길이 차지하는 폭(칸). */
const WALL = 0.46;

/** 붓으로 그은 네모. 칸마다 모서리가 조금씩 다르고, 같은 칸은 늘 같은 모양이다. */
function brushBox(x: number, y: number, size: number, seed: number): string {
  const wobble = (n: number) => Math.sin(seed * 12.9898 + n * 78.233) * 1.3;
  const p = [
    [x + wobble(1), y + wobble(2)],
    [x + size + wobble(3), y + wobble(4)],
    [x + size + wobble(5), y + size + wobble(6)],
    [x + wobble(7), y + size + wobble(8)],
  ];
  return `M${p.map(([px, py]) => `${px!.toFixed(1)} ${py!.toFixed(1)}`).join('L')}Z`;
}

/** 성벽 한 바퀴. 네 면 가운데에 성문 자리를 비운다. */
function wallPath(half: number): string {
  const r = half + (WALL * CELL) / 2;
  const gate = CELL * 0.34;
  const corner = (sx: number, sy: number) => `M${sx * gate} ${sy * r}L${sx * r} ${sy * r}L${sx * r} ${sy * gate}`;
  return [corner(1, -1), corner(1, 1), corner(-1, 1), corner(-1, -1)].join('');
}

type PlanSlot = Pick<LandSlot, 'id' | 'zone' | 'i' | 'j' | 'building'>;

function planSlots(land: CityLand | null | undefined, core: number): readonly PlanSlot[] {
  if (land) return land.slots;
  const half = (core - 1) / 2;
  return Array.from({ length: core * core }, (_, n) => {
    const i = Math.floor(n / core) - half;
    const j = (n % core) - half;
    return { id: `${i},${j}`, zone: 'inside' as const, i, j, building: null };
  });
}

function Plan({
  land,
  core,
  slots,
  district,
  chosen,
  onPick,
}: {
  land: CityLand | null | undefined;
  core: number;
  slots: readonly PlanSlot[];
  district: DistrictKey;
  chosen: string | undefined;
  onPick: (id: string) => void;
}) {
  const half = (core * CELL) / 2;
  // 성 밖 칸은 성벽 두께만큼 바깥으로 밀어 그린다.
  const place = (n: number) => (core > 0 && Math.abs(n) > core / 2 ? n + Math.sign(n) * WALL : n) * CELL;
  const reach = Math.max(...slots.map((slot) => Math.max(Math.abs(place(slot.i)), Math.abs(place(slot.j)))), 0);
  const edge = reach + CELL / 2 + 8;
  const press = (id: string) => (event: KeyboardEvent<SVGElement>) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onPick(id);
    }
  };
  const inside = slots.filter((slot) => slot.zone === 'inside');
  const empty = inside.filter((slot) => !slot.building).length;
  return (
    <svg
      className={styles.plan}
      style={{ maxWidth: Math.max(230, edge * 2) }}
      viewBox={`${-edge} ${-edge} ${edge * 2} ${edge * 2}`}
      role={land ? 'group' : 'img'}
      aria-label={
        empty === inside.length
          ? `성 안 자리 ${inside.length}칸, 모두 빈 터`
          : `성 안 자리 ${inside.length}칸, 빈 터 ${empty}칸`
      }
    >
      {core > 0 ? (
        <g aria-hidden="true">
          <path d={wallPath(half)} className={styles.moat} />
          <path d={wallPath(half)} className={styles.wall} />
          <path d={wallPath(half)} className={styles.wallTop} />
        </g>
      ) : null}
      {slots.map((slot, n) => {
        const x = place(slot.i) - CELL / 2;
        const y = place(slot.j) - CELL / 2;
        const row = slot.building;
        const url = row ? facilityIcon(row.building) : null;
        const name = row && land ? buildingName(land, row.building) : '빈 터';
        const where = slot.zone === 'inside' ? '성 안' : '성 밖';
        return (
          <g
            key={slot.id}
            data-slot={slot.id}
            data-zone={slot.zone}
            data-building={row?.building}
            data-other={row && districtOf(row.building, slot.zone) !== district ? 'true' : undefined}
            className={styles.cell}
            {...(land
              ? {
                  role: 'button',
                  tabIndex: 0,
                  'aria-label': `${where} ${slot.id} ${name}${row && row.remainingTurns > 0 ? `, 공사 ${row.remainingTurns}달 남음` : ''}`,
                  'aria-pressed': chosen === slot.id,
                  onClick: () => onPick(slot.id),
                  onKeyDown: press(slot.id),
                }
              : {})}
          >
            <path d={brushBox(x + 3, y + 3, CELL - 6, n + 1)} className={styles.ground} />
            {row ? (
              <g pointerEvents="none">
                {url ? (
                  <image
                    href={url}
                    x={x + 5}
                    y={y + 3}
                    width={CELL - 10}
                    height={CELL - 10}
                    className={row.remainingTurns > 0 ? styles.unfinished : styles.icon}
                  />
                ) : (
                  <text x={x + CELL / 2} y={y + CELL / 2 + 4} className={styles.cellName}>
                    {name}
                  </text>
                )}
                {row.remainingTurns > 0 ? (
                  <text x={x + CELL - 7} y={y + 17} className={styles.remaining}>
                    {row.remainingTurns}
                  </text>
                ) : null}
              </g>
            ) : null}
          </g>
        );
      })}
    </svg>
  );
}

export function CastleWindow({
  cityName,
  grade,
  district: opened = 'hall',
  land,
  onReserve,
  onScaleReserve,
  nationTurnsHref,
  onClose,
}: {
  cityName: string;
  /** 성 없는 거점이면 null. */
  grade: CityGrade | null;
  /** 전경에서 누른 구역. */
  district?: DistrictKey | undefined;
  /** 서버 건설 정보(아군 성). null이면(재야, 적 성) 건물 목록만 보인다. */
  land?: CityLand | null | undefined;
  onReserve?: Reserve | undefined;
  /** 증축, 감축을 국가 예턴에 넣는다(INT-30). */
  onScaleReserve?: ScaleReserve | undefined;
  nationTurnsHref?: string | undefined;
  onClose: () => void;
}) {
  const [district, setDistrict] = useState<DistrictKey>(opened);
  const [picked, setPicked] = useState<string | null>(null);
  const core = land?.core ?? (grade ? CITY_LAND[grade].core : 0);
  const slots = useMemo(() => planSlots(land, core), [land, core]);
  const current = DISTRICTS.find((entry) => entry.key === district)!;
  // 구역을 열면 그 구역에 지을 수 있는 첫 빈 자리를 고른다. 성 안이 없는 거점은 있는 땅에서 고른다.
  const inZone = slots.filter((slot) => slot.zone === current.zone);
  const pool = inZone.length > 0 ? inZone : slots;
  const chosen = slots.find((slot) => slot.id === picked) ?? pool.find((slot) => !slot.building) ?? pool[0];
  const empty = slots.filter((slot) => !slot.building).length;
  return (
    <section
      className={`kit-window ${styles.window}`}
      data-tone="realm"
      aria-labelledby="castle-title"
      data-testid="castle-window"
    >
      <header className={styles.head}>
        <h2 id="castle-title" className={styles.title}>
          {cityName} {grade ? '성 도면' : '도면'}
        </h2>
        <span className={styles.note}>
          {grade ? `성 규모 ${grade}, ` : ''}빈 터 {empty}칸
        </span>
        <button type="button" className="kit-button" data-kind="secondary" onClick={onClose}>
          닫기
        </button>
      </header>
      <div className={styles.body}>
        <div className={styles.side}>
          <Plan
            land={land}
            core={core}
            slots={slots}
            district={district}
            chosen={land ? chosen?.id : undefined}
            onPick={setPicked}
          />
          {land ? (
            <div className={styles.tabs} role="group" aria-label="구역">
              {DISTRICTS.map((entry) => (
                <button
                  key={entry.key}
                  type="button"
                  aria-pressed={entry.key === district}
                  onClick={() => {
                    setDistrict(entry.key);
                    setPicked(null);
                  }}
                >
                  {entry.name}
                </button>
              ))}
            </div>
          ) : null}
        </div>
        <div className={styles.work}>
          {land && chosen ? (
            <LotPicker
              key={chosen.id}
              land={land}
              slotId={chosen.id}
              onReserve={onReserve}
              first={(key) => districtOf(key, chosen.zone) === district}
            />
          ) : grade ? (
            <ul className={styles.cards} aria-label="성 안에 지을 수 있는 건물">
              {INSIDE_BUILDINGS.map((building) => {
                const blocked = insideBlock(building, grade, cityName);
                const url = stageArt(`city/facilities/icons/${building.icon}.webp`);
                return (
                  <li key={building.icon} className={styles.card} data-blocked={blocked ? 'true' : undefined}>
                    {url ? <img src={url} alt="" /> : null}
                    <b>{building.name}</b>
                    <span>{building.effect}</span>
                    {blocked ? (
                      <span className={styles.blocked}>{blocked}</span>
                    ) : building.limit?.kind === 'onePerCity' ? (
                      <span>도시당 1</span>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          ) : null}
          {land ? <UpgradePanel land={land} onReserve={onScaleReserve} nationTurnsHref={nationTurnsHref} /> : null}
        </div>
      </div>
    </section>
  );
}
