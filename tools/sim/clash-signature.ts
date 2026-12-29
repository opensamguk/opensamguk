// pnpm clash:signature. 병종 전법과 특기 전법 하나하나가 승률을 얼마나 움직이는지 잰다 (AC-INT-31-7).
// 고유 전법이 없는 똑같은 상대와 싸워 승률이 얼마나 오르는지 본다. 어느 전법이든 도움이 되고 혼자 판을 정하지는 않아야 한다.
import { fork } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import type { ClashArmySetup, ClashSetup } from '../../packages/rules/src/clash/index';
import { CORPS_SIGNATURES, TALENT_SIGNATURES } from '../../packages/rules/src/clash/signature';
import { valueOf } from './clashScore';

/** 고유 전법 하나가 올리는 승률의 범위 */
const LIMIT = { low: 0.02, high: 0.1 } as const;
const commander = { name: '장수', leadership: 70, strength: 70, intel: 70 };
const army = (troops: number, extra: Partial<ClashArmySetup>): ClashArmySetup => ({ commander, troops, ...extra });
const field = (attack: Partial<ClashArmySetup>, defend: Partial<ClashArmySetup>): Omit<ClashSetup, 'seed'> => ({
  mode: 'field',
  attack: army(10_000, attack),
  defend: army(10_000, defend),
});
const siege = (attack: Partial<ClashArmySetup>, defend: Partial<ClashArmySetup>): Omit<ClashSetup, 'seed'> => ({
  mode: 'siege',
  attack: army(15_000, attack),
  defend: army(10_000, defend),
});
type Side = Pick<ClashArmySetup, 'crewTypeId' | 'specialty'>;
/** 야전, 공성 공격, 공성 수비에서 가진 쪽이 이길 확률 */
const KINDS = [
  (own: Side, foe: Side) => valueOf(field(own, foe)),
  (own: Side, foe: Side) => valueOf(siege(own, foe)),
  (own: Side, foe: Side) => 1 - valueOf(siege(foe, own)),
];
/** 같은 기본 전법에 같은 효과면 값도 같으므로 한 번만 잰다. */
const keyOf = ({ crewTypeId, specialty }: Side, kind: number) =>
  [crewTypeId && CORPS_SIGNATURES[crewTypeId], specialty && TALENT_SIGNATURES[specialty]]
    .map((row) => row && JSON.stringify(row[(['field', 'attack', 'defend'] as const)[kind]!]))
    .join('/');
const rows: { name: string; own: Side; foe: Side }[] = [
  ...Object.entries(CORPS_SIGNATURES).map(([id, { name }]) => ({
    name: `${id} ${name}`,
    own: { crewTypeId: Number(id) },
    foe: {},
  })),
  ...Object.entries(TALENT_SIGNATURES).map(([key, signature]) => ({
    name: `${key} ${signature.name}`,
    own: { specialty: key },
    // 척사는 지역 병종인 청주병을 상대로 잰다.
    foe: signature.field.effect.regionalFoePm ? { crewTypeId: 1101 } : {},
  })),
];

const jobs = new Map<string, { kind: number; own: Side; foe: Side; cells: number[] }>();
for (const [i, { own, foe }] of [...rows, ...rows.map((row) => ({ ...row, own: {} }))].entries())
  for (const kind of KINDS.keys()) {
    const key = `${kind}:${keyOf(own, kind)}:${JSON.stringify(foe)}`;
    const job = jobs.get(key);
    if (job) job.cells.push(i);
    else jobs.set(key, { kind, own, foe, cells: [i] });
  }
const work = [...jobs.values()];

if (process.argv[2] === 'worker') {
  process.on('message', (index: number) => {
    const { kind, own, foe } = work[index]!;
    process.send!([index, KINDS[kind]!(own, foe)]);
  });
} else {
  const parts = Math.max(1, Math.min(4, availableParallelism() - 1));
  const values: number[][] = [...rows, ...rows].map(() => []);
  let next = 0;
  await Promise.all(
    Array.from(
      { length: parts },
      () =>
        new Promise<void>((resolve, reject) => {
          const child = fork(fileURLToPath(import.meta.url), ['worker']);
          const give = () => {
            if (next < work.length) child.send(next++);
            else child.disconnect();
          };
          child.on('message', (message) => {
            const [index, value] = message as [number, number];
            const { kind, cells } = work[index]!;
            for (const i of cells) values[i]![kind] = value;
            give();
          });
          child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`재던 일꾼이 멈췄다(${code}).`))));
          give();
        }),
    ),
  );
  let failed = 0;
  console.log('| 전법 | 야전 | 공성 공격 | 공성 수비 |\n| --- | --- | --- | --- |');
  for (const [i, row] of rows.entries()) {
    // 뒤쪽 절반은 같은 상대를 고유 전법 없이 만난 값이다.
    const cells = values[i]!.map((value, kind) => {
      const gain = value - values[rows.length + i]![kind]!;
      const bad = gain < LIMIT.low || gain > LIMIT.high;
      if (bad) failed++;
      return `${gain >= 0 ? '+' : ''}${gain.toFixed(3)}${bad ? ' !' : ''}`;
    });
    console.log(`| ${row.name} | ${cells.join(' | ')} |`);
  }
  console.log(`\n${work.length}가지를 쟀다.`);
  if (failed > 0) {
    console.error(`범위를 벗어난 값 ${failed}개`);
    process.exitCode = 1;
  }
}
