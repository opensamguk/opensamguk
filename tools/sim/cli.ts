import { appendFile } from 'node:fs/promises';
import { cpus, totalmem } from 'node:os';
import { createDb } from '../../packages/db/src/index';
import {
  composeInitialWorld,
  readInitialResources,
  type InitialResources,
} from '../../apps/engine/src/world/resources';
import { simulateGame } from '../../apps/engine/src/simulation';
import { simulationArguments } from './arguments';

async function main() {
  const { seeds, options, ...values } = simulationArguments(process.argv.slice(2));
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
      maxYear: options.maxYear,
      convergence: options.convergence ? 'on' : 'off',
      resources: Object.values(resources).map(({ kind, name, version, contentHash }) => ({
        kind,
        name,
        version,
        contentHash,
      })),
    }),
  );
  for (const seed of seeds) {
    const initial = composeInitialWorld(resources, seed);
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
