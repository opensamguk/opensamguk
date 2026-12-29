import { publicMapConfig } from '@opensamguk/shared';
import { resourceRoot } from '@opensamguk/shared/resource-root';
import { parseArgs } from 'node:util';
import { createDb } from '@opensamguk/db';
import { engineExitCode, engineFailureMessage, runEngine } from './main';
import { runSupervisor } from './supervisor';
import { onShutdownRequest } from './process-lifecycle';

async function main() {
  resourceRoot();
  publicMapConfig(process.env);
  const { values } = parseArgs({ options: { world: { type: 'string' } } });
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL이 필요합니다.');
  const db = createDb(process.env.DATABASE_URL);
  const controller = new AbortController();
  const shutdown = () => controller.abort();
  const removeShutdown = onShutdownRequest(shutdown);
  try {
    console.log(`[engine] 시작 world=${values.world ?? 'supervisor'}`);
    if (values.world) {
      await runEngine(db, {
        worldId: values.world,
        signal: controller.signal,
        onStatus: (status) => console.log(`[engine] ${status}`),
      });
    } else {
      await runSupervisor(db, {
        signal: controller.signal,
        onEvent: (event) => console.log(`[supervisor] ${JSON.stringify(event)}`),
      });
    }
  } finally {
    try {
      // 월드가 끝난 직후의 종료 요청도 DB 정리를 마칠 때까지 받는다.
      await db.$disconnect();
      console.log('[engine] 종료');
    } finally {
      removeShutdown();
    }
  }
}

main().catch((error: unknown) => {
  console.error(engineFailureMessage(error));
  process.exitCode = engineExitCode(error);
});
