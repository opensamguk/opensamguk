// 두 손가락으로 벌리고 오므리기. 손가락 자리만 기억하고 지도를 어떻게 옮길지는 부르는 쪽이 정한다.
export interface PinchPoint {
  x: number;
  y: number;
  /** 두 손가락 사이 거리(px). */
  distance: number;
}
export interface PinchStep {
  from: PinchPoint;
  to: PinchPoint;
}

// 손가락이 거의 붙으면 비율이 튀므로 이보다 가까운 거리는 이 값으로 본다.
const MIN_DISTANCE = 12;

export class PinchTracker {
  private touches = new Map<number, { x: number; y: number }>();

  get active() {
    return this.touches.size === 2;
  }

  /** 손가락이 닿았다. 셋째 손가락부터는 세지 않는다. 이번에 둘이 되면 true다. */
  down(id: number, x: number, y: number): boolean {
    if (this.touches.size >= 2 && !this.touches.has(id)) return false;
    this.touches.set(id, { x, y });
    return this.active;
  }

  /** 두 손가락 가운데 하나가 움직였으면 앞 자리와 새 자리를 준다. */
  move(id: number, x: number, y: number): PinchStep | null {
    if (!this.touches.has(id)) return null;
    const from = this.point();
    this.touches.set(id, { x, y });
    const to = this.point();
    return from && to ? { from, to } : null;
  }

  /** 손가락을 뗐다. 벌리기가 이번에 끝났으면 남은 손가락을 준다. 그 손가락으로 끌기를 이어 간다. */
  up(id: number): { id: number; x: number; y: number } | null {
    const was = this.active;
    if (!this.touches.delete(id) || !was) return null;
    const [rest] = this.touches;
    return rest ? { id: rest[0], ...rest[1] } : null;
  }

  clear() {
    this.touches.clear();
  }

  private point(): PinchPoint | null {
    const [a, b] = [...this.touches.values()];
    if (!a || !b) return null;
    return {
      x: (a.x + b.x) / 2,
      y: (a.y + b.y) / 2,
      distance: Math.max(MIN_DISTANCE, Math.hypot(a.x - b.x, a.y - b.y)),
    };
  }
}
