import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['apps/**/*.integration.test.ts', 'tools/*.integration.test.ts'],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 30_000,
    // 실제 서버와 DB를 기다리는 확인이라 기본 1초로는 바쁜 기계에서 넘친다.
    expect: { poll: { timeout: 10_000 } },
  },
});
