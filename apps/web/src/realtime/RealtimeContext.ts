import { createContext, useContext } from 'react';
import type { RealtimeStatus } from './useWorldEvents';

// 월드 SSE는 게임 틀(GameLayout)이 한 번만 잇는다. 위 띠가 없는 게임 화면은 그 연결 상태만 여기서 읽는다.
const RealtimeContext = createContext<RealtimeStatus>('connecting');
export const RealtimeProvider = RealtimeContext.Provider;
export const useRealtimeStatus = () => useContext(RealtimeContext);
