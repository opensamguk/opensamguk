import type { AppRouter } from '@opensamguk/server/router';
import { QueryClient } from '@tanstack/react-query';
import { createTRPCClient, httpBatchLink, splitLink } from '@trpc/client';
import { createTRPCContext, createTRPCOptionsProxy, type TRPCOptionsProxy } from '@trpc/tanstack-react-query';

export const { TRPCProvider, useTRPC, useTRPCClient } = createTRPCContext<AppRouter>();

export type Trpc = TRPCOptionsProxy<AppRouter>;

export function makeQueryClient(): QueryClient {
  return new QueryClient({ defaultOptions: { queries: { staleTime: 10_000, retry: 1 } } });
}

// 화면을 떠나면 끊는 긴 조회. 묶음은 안의 조회가 모두 끊겨야 취소되므로, 성 화면의 조회와 섞이지 않게 따로 보낸다.
const ALONE: ReadonlySet<string> = new Set(['timelapse.frames', 'intel.records']);

export function makeTrpcClient() {
  return createTRPCClient<AppRouter>({
    links: [
      splitLink({
        condition: (op) => ALONE.has(op.path),
        true: httpBatchLink({ url: '/trpc' }),
        false: httpBatchLink({ url: '/trpc' }),
      }),
    ],
  });
}

// 화면(useTRPC)과 라우터 가드(beforeLoad)가 같은 캐시를 보도록 하나만 만든다.
export const queryClient = makeQueryClient();
export const trpcClient = makeTrpcClient();
export const trpc: Trpc = createTRPCOptionsProxy<AppRouter>({ client: trpcClient, queryClient });
