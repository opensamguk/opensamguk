import { spawnSync } from 'node:child_process';
import { e2eShard } from './e2e-suites';
import { pnpmCli } from './node-cli';

const results = e2eShard(process.argv[2]).map(({ name, args }) => {
  console.log(`::group::화면 시험 ${name}`);
  const started = performance.now();
  const { status, error } = spawnSync(...pnpmCli(['exec', 'playwright', 'test', ...args]), { stdio: 'inherit' });
  console.log('::endgroup::');
  return { name, passed: !error && status === 0, seconds: Math.round((performance.now() - started) / 1000) };
});
for (const { name, passed, seconds } of results) console.log(`${passed ? '통과' : '실패'} ${name} ${seconds}초`);
const failed = results.filter(({ passed }) => !passed).map(({ name }) => name);
if (failed.length) {
  console.log(`::error::떨어진 화면 시험: ${failed.join(', ')}`);
  process.exit(1);
}
