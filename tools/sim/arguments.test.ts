import { expect, it } from 'vitest';
import { simulationArguments } from './arguments';

it('AC-M1-17 명령줄의 수렴 보조와 종료 연도가 모의실행 옵션으로 넘어간다', () => {
  expect(simulationArguments([])).toMatchObject({ options: { maxYear: 300, convergence: true }, repeat: false });
  expect(simulationArguments([]).seeds).toHaveLength(10);
  expect(simulationArguments(['--seed', '7', '--repeat', '--max-year', '193', '--convergence', 'off'])).toMatchObject({
    seeds: ['7'],
    options: { maxYear: 193, convergence: false },
    repeat: true,
  });
  expect(() => simulationArguments(['--convergence', 'no'])).toThrow('on 또는 off');
  expect(() => simulationArguments(['--seed', '1', '--seeds', '2'])).toThrow('함께');
});
