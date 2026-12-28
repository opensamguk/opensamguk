import type { WorldView } from '../model/world';
import { TICKS_PER_MONTH } from './constants';

/** 시작 뒤 전쟁 보호가 끝나는 때다. 이때부터 출병하거나 전쟁을 시작할 수 있다. */
export const protectionEndTick = (view: Pick<WorldView, 'presetRules'>): number =>
  (view.presetRules?.protection.peaceMonths ?? 0) * TICKS_PER_MONTH;
