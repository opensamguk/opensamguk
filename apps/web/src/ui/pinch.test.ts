import { describe, expect, it } from 'vitest';
import { PinchTracker } from './pinch';

describe('두 손가락 벌리기', () => {
  it('손가락이 둘일 때만 앞 자리와 새 자리를 준다', () => {
    const pinch = new PinchTracker();
    expect(pinch.down(1, 0, 0)).toBe(false);
    expect(pinch.move(1, 10, 0)).toBeNull();
    expect(pinch.down(2, 110, 0)).toBe(true);
    expect(pinch.move(2, 210, 0)).toEqual({
      from: { x: 60, y: 0, distance: 100 },
      to: { x: 110, y: 0, distance: 200 },
    });
  });
  it('셋째 손가락은 세지 않고, 하나를 떼면 남은 손가락을 준다', () => {
    const pinch = new PinchTracker();
    pinch.down(1, 0, 0);
    pinch.down(2, 100, 0);
    expect(pinch.down(3, 50, 50)).toBe(false);
    expect(pinch.move(3, 60, 60)).toBeNull();
    expect(pinch.up(3)).toBeNull();
    expect(pinch.up(1)).toEqual({ id: 2, x: 100, y: 0 });
    expect(pinch.up(2)).toBeNull();
    expect(pinch.active).toBe(false);
  });
  it('손가락이 겹쳐도 비율이 0으로 나뉘지 않는다', () => {
    const pinch = new PinchTracker();
    pinch.down(1, 0, 0);
    pinch.down(2, 0, 0);
    const step = pinch.move(2, 24, 0)!;
    expect(step.to.distance / step.from.distance).toBe(2);
  });
});
