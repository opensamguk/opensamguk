import { appendFile } from 'node:fs/promises';
import { cpus, totalmem } from 'node:os';
import { parseArgs } from 'node:util';
import { createDb } from '../../packages/db/src/index';
import {
  composeInitialWorld,
  readInitialResources,
  type InitialResources,
} from '../../apps/engine/src/world/resources';
import { DEFAULT_SIMULATION_MAX_YEAR, simulateGame } from '../../apps/engine/src/simulation';

async function main() {
  const { values } = parseArgs({
    options: {
      seeds: { type: 'string' },
      seed: { type: 'string' },
      scenario: { type: 'string', default: 'san10-191' },
      map: { type: 'string', default: 'san10' },
      'max-year': { type: 'string', default: String(DEFAULT_SIMULATION_MAX_YEAR) },
      convergence: { type: 'string', default: 'on' },
      output: { type: 'string' },
      repeat: { type: 'boolean', default: false },
    },
  });
  const count = Number(values.seeds ?? '10');
  if (
    !Number.isSafeInteger(count) ||
    count < 1 ||
    count > 10000 ||
    (values.seed !== undefined && values.seeds !== undefined)
  )
    throw new Error('--seeds는 1~10000 정수이며 --seed와 함께 지정하지 않습니다.');
  if (!['on', 'off'].includes(values.convergence)) throw new Error('--convergence는 on 또는 off입니다.');
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL이 필요합니다.');
  const db = createDb(process.env.DATABASE_URL);
  let resources: InitialResources;
  try {
    resources = await readInitialResources(db, { scenario: values.scenario, map: values.map, unitSet: 'expanded' });
  } finally {
    await db.$disconnect();
  }
  console.error(
    JSON.stringify({
      node: process.version,
      cpu: cpus()[0]?.model,
      logicalCpus: cpus().length,
      memoryBytes: totalmem(),
      scenario: values.scenario,
      map: values.map,
      maxYear: Number(values['max-year']),
      convergence: values.convergence,
      resources: Object.values(resources).map(({ kind, name, version, contentHash }) => ({
        kind,
        name,
        version,
        contentHash,
      })),
    }),
  );
  const seeds = values.seed === undefined ? Array.from({ length: count }, (_, i) => String(i + 1)) : [values.seed];
  for (const seed of seeds) {
    const initial = composeInitialWorld(resources, seed);
    const options = { maxYear: Number(values['max-year']), convergence: values.convergence === 'on' };
    const result = simulateGame(initial, options);
    const line = JSON.stringify(result);
    console.log(line);
    if (values.output) await appendFile(values.output, `${line}\n`);
    if (result.seconds > 900) throw new Error(`시드 ${seed}: 900초를 넘었습니다.`);
    if (values.repeat) {
      const repeated = simulateGame(initial, options);
      const repeatLine = JSON.stringify({ ...repeated, repeat: true });
      console.log(repeatLine);
      if (values.output) await appendFile(values.output, `${repeatLine}\n`);
      if (repeated.stateHash !== result.stateHash || repeated.turns !== result.turns || repeated.seconds > 900)
        throw new Error(`시드 ${seed}: 반복 실행 해시·턴 수·시간을 확인하세요.`);
    }
  }
}
main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
