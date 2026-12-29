import { parseArgs } from 'node:util';
import { DEFAULT_SIMULATION_MAX_YEAR } from '../../apps/engine/src/simulation';

/** `pnpm sim`의 명령줄을 읽는다. options는 모의실행에 그대로 넘긴다. */
export function simulationArguments(args: string[]) {
  const { values } = parseArgs({
    args,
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
  const { scenario, map, output, repeat } = values;
  return {
    scenario,
    map,
    output,
    repeat,
    seeds: values.seed === undefined ? Array.from({ length: count }, (_, i) => String(i + 1)) : [values.seed],
    options: { maxYear: Number(values['max-year']), convergence: values.convergence === 'on' },
  };
}
