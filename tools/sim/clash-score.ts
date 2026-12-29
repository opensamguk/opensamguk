// pnpm clash:score [판 수]. 기준에 못 미친 것이 하나라도 있으면 실패로 끝난다 (AC-INT-31-5, AC-INT-31-7).
import { fork } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import type { ClashAide, ClashArmySetup, ClashGround, ClashMove, ClashSetup } from '../../packages/rules/src/index';
import {
  AXES,
  evenFailures,
  measureAdvice,
  measureClash,
  scoreClash,
  scoreFailures,
  type ClashMeasure,
} from './clashScore';

type Setup = Omit<ClashSetup, 'seed'>;
const games = Number(process.argv[2] ?? 400);
if (!Number.isSafeInteger(games) || games < 1) throw new Error('판 수는 1 이상의 정수로 적는다.');

const army = (troops: number, extra: Partial<ClashArmySetup>): ClashArmySetup => ({
  commander: { name: '장수', leadership: 70, strength: 70, intel: 70 },
  troops,
  ...extra,
});
const field = (
  ground: ClashGround,
  attack: Partial<ClashArmySetup> = {},
  defend: Partial<ClashArmySetup> = {},
): Setup => ({
  mode: 'field',
  ground,
  attack: army(10_000, attack),
  defend: army(10_000, defend),
});
// 성을 치는 쪽은 한 배 반일 때 전력이 같다.
const siege = (attack: Partial<ClashArmySetup> = {}, defend: Partial<ClashArmySetup> = {}): Setup => ({
  mode: 'siege',
  attack: army(15_000, attack),
  defend: army(10_000, defend),
});
const aides = (moves: readonly ClashMove[], stat = 100): { aides: ClashAide[] } => ({
  aides: moves.map((move, index) => ({
    id: index + 1,
    name: `부장${index + 1}`,
    leadership: stat,
    strength: stat,
    intel: stat,
    move,
  })),
});
const ATTACK_TOOLS = ['ladder', 'ram', 'tower', 'tunnel'] as const;
const DEFEND_TOOLS = ['fireArrows', 'millstone', 'innerWall', 'counterTunnel'] as const;
const NAMES = {
  ladder: '운제',
  ram: '충차',
  tower: '정란',
  tunnel: '땅굴',
  fireArrows: '화공',
  millstone: '낙석',
  innerWall: '방벽',
  counterTunnel: '참호',
};
const FIELD_AIDES = { attack: ['charge', 'phalanx', 'detour'], defend: ['volley', 'phalanx', 'feint'] } as const;
const SIEGE_AIDES = {
  attack: ['ladder', 'ram', 'tunnel'],
  counter: ['fireArrows', 'millstone', 'counterTunnel'],
  other: ['innerWall', 'millstone', 'sortie'],
} as const;

/** aided는 한쪽만 부장을 데려온 싸움에서 그쪽, lacking은 한쪽에 준비가 모자란 싸움. 나머지는 전력이 같다. */
const cases: { name: string; setup: Setup; aided?: 'attack' | 'defend'; lacking?: true }[] = [
  { name: '들판', setup: field('plain') },
  { name: '산길', setup: field('mountain') },
  { name: '나루', setup: field('ford') },
  { name: '비', setup: field('rain') },
  { name: '공성, 모두 갖춤', setup: siege() },
  ...ATTACK_TOOLS.map((tool) => ({
    name: `공성, ${NAMES[tool]} 없음`,
    setup: siege({ preparations: ATTACK_TOOLS.filter((other) => other !== tool) }),
    lacking: true as const,
  })),
  ...DEFEND_TOOLS.map((tool) => ({
    name: `공성, ${NAMES[tool]} 없음`,
    setup: siege({}, { preparations: DEFEND_TOOLS.filter((other) => other !== tool) }),
    lacking: true as const,
  })),
  { name: '들판, 양쪽 셋 같은 전법', setup: field('plain', aides(FIELD_AIDES.attack), aides(FIELD_AIDES.attack)) },
  { name: '들판, 양쪽 셋 다른 전법', setup: field('plain', aides(FIELD_AIDES.attack), aides(FIELD_AIDES.defend)) },
  { name: '들판, 공격만 셋', setup: field('plain', aides(FIELD_AIDES.attack)), aided: 'attack' },
  { name: '들판, 수비만 셋', setup: field('plain', {}, aides(FIELD_AIDES.attack)), aided: 'defend' },
  { name: '공성, 양쪽 셋 맞수끼리', setup: siege(aides(SIEGE_AIDES.attack), aides(SIEGE_AIDES.counter)) },
  { name: '공성, 양쪽 셋 다른 전법', setup: siege(aides(SIEGE_AIDES.attack), aides(SIEGE_AIDES.other)) },
  { name: '공성, 공격만 셋', setup: siege(aides(SIEGE_AIDES.attack)), aided: 'attack' },
  { name: '공성, 수비만 셋', setup: siege({}, aides(SIEGE_AIDES.counter)), aided: 'defend' },
];

// 고유 전법까지 쓰는 싸움. 병종마다, 특기마다의 크기는 pnpm clash:signature가 잰다.
cases.push(
  { name: '들판, 양쪽 병종 전법', setup: field('plain', { crewTypeId: 1301 }, { crewTypeId: 1204 }) },
  {
    name: '들판, 병종과 특기 전법',
    setup: field('plain', { crewTypeId: 1301, specialty: '기병' }, { crewTypeId: 1204, specialty: '위압' }),
  },
  {
    name: '들판, 양쪽 같은 전법 둘',
    setup: field('plain', { crewTypeId: 1100, specialty: '무쌍' }, { crewTypeId: 1100, specialty: '무쌍' }),
  },
  { name: '공성, 양쪽 병종 전법', setup: siege({ crewTypeId: 1100 }, { crewTypeId: 1402 }) },
  {
    name: '공성, 병종과 특기 전법',
    setup: siege({ crewTypeId: 1100, specialty: '무쌍' }, { crewTypeId: 1402, specialty: '돌격' }),
  },
);

const adviceCases: { name: string; setup: Setup }[] = [
  { name: '들판', setup: field('plain', aides(FIELD_AIDES.attack, 90), aides(FIELD_AIDES.defend, 90)) },
  { name: '공성', setup: siege(aides(SIEGE_AIDES.attack, 90), aides(SIEGE_AIDES.counter, 90)) },
];
/** 앞은 싸움 하나를 잰 값, 뒤는 진언만 따라 덜 이긴 만큼 */
type Measured = ClashMeasure | ReturnType<typeof measureAdvice>;
const measure = (index: number): Measured =>
  index < cases.length
    ? measureClash(cases[index]!.setup, games)
    : measureAdvice(adviceCases[index - cases.length]!.setup, games * 3);

/** 싸움마다 따로 셈하므로 일꾼 여럿이 나눠 잰다. 씨앗이 싸움마다 정해져 있어 나누는 방법은 값에 걸리지 않는다. */
function measureAll(): Promise<Measured[]> {
  const total = cases.length + adviceCases.length;
  const results: Measured[] = [];
  let next = 0;
  const work = () =>
    new Promise<void>((resolve, reject) => {
      const worker = fork(fileURLToPath(import.meta.url), [String(games), 'worker']);
      const give = () => {
        if (next < total) worker.send(next++);
        else worker.disconnect();
      };
      worker.on('message', (message) => {
        const [index, value] = message as [number, Measured];
        results[index] = value;
        give();
      });
      worker.on('error', reject);
      worker.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`싸움을 재던 일꾼이 멈췄다(${code}).`))));
      give();
    });
  const workers = Math.max(1, Math.min(4, availableParallelism() - 1));
  return Promise.all(Array.from({ length: workers }, work)).then(() => results);
}

async function main() {
  const started = performance.now();
  const results = await measureAll();
  const failures: string[] = [];
  const rate = (value: number) => value.toFixed(2);
  console.log(`| 싸움 | ${AXES.join(' | ')} | 합 | 공격 승률 | 실력 차 공격, 수비 | 한 전법만 공격, 수비 | 국면 |`);
  console.log(`| --- |${' --- |'.repeat(AXES.length + 5)}`);
  for (const [index, { name, aided, lacking }] of cases.entries()) {
    const m = results[index] as ClashMeasure;
    const score = scoreClash({ ...m, skill: m.skill.attack });
    failures.push(...scoreFailures(score).map((text) => `${name}: ${text}`));
    if (!aided && !lacking) failures.push(...evenFailures(m.attackWins).map((text) => `${name}: ${text}`));
    const aidedWins = aided === 'attack' ? m.attackWins : 1 - m.attackWins;
    if (aided && aidedWins > 0.6) failures.push(`${name}: 부장을 데려온 쪽의 승률 ${rate(aidedWins)}`);
    const cells = [
      name,
      ...AXES.map((axis) => score[axis].toFixed(1)),
      score.합.toFixed(1),
      rate(m.attackWins),
      `${rate(m.skill.attack)}, ${rate(m.skill.defend)}`,
      `${rate(m.oneMove.attack.wins)}, ${rate(m.oneMove.defend.wins)}`,
      m.rounds.toFixed(1),
    ];
    console.log(`| ${cells.join(' | ')} |`);
  }
  console.log('\n지력 90 부장 셋의 진언만 따랐을 때 최선보다 덜 이긴 만큼 (0.05 이상이어야 한다)');
  for (const [index, { name }] of adviceCases.entries()) {
    const lost = results[cases.length + index] as Record<'attack' | 'defend', number>;
    console.log(`- ${name}: 공격 ${rate(lost.attack)}, 수비 ${rate(lost.defend)}`);
    for (const side of ['attack', 'defend'] as const)
      if (lost[side] < 0.05)
        failures.push(`${name}: ${side === 'attack' ? '공격' : '수비'} 진언이 최선보다 ${rate(lost[side])}만 낮다`);
  }
  console.log(`\n${games}판씩, ${((performance.now() - started) / 1_000).toFixed(0)}초`);
  if (failures.length > 0) {
    console.error(`기준에 못 미쳤다.\n${failures.map((line) => `- ${line}`).join('\n')}`);
    process.exitCode = 1;
  } else console.log('모든 기준을 넘었다.');
}

// 일꾼으로 불리면 받은 차례의 싸움만 재서 돌려준다.
if (process.argv[3] === 'worker') process.on('message', (index: number) => process.send!([index, measure(index)]));
else await main();
