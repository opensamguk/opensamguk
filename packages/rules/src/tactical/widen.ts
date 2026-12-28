import type { tacticalMap } from './map';

type TacticalMap = ReturnType<typeof tacticalMap>;
type Cell = { x: number; y: number };

const MARGIN = 5,
  SHORTEST_PATH = 5,
  BOARD_LIMIT = 64;
const distance = (a: Cell, b: Cell) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));

// 행군로가 짧거나 물길이라 부대를 세울 수 없을 때만 쓴다. 난수 없이 정한 순서로 둘레 평지를 넓힌다.
// 공격은 공격 출구에, 수비는 거점에 더 가까운 칸에만 서므로 처음부터 섞이지 않는다.
export function widenTacticalMap(
  base: TacticalMap,
  need: { attack: number; defend: number },
  heading: { x: number; y: number },
): { map: TacticalMap; attack: Cell[]; defend: Cell[]; middle: Cell[] } {
  const half = (own: Cell, other: Cell) =>
    base.path.filter((cell) => distance(cell, own) < distance(cell, other)).length;
  const roomy =
    base.path.length >= 3 &&
    half(base.exits.attack, base.exits.defend) >= need.attack &&
    half(base.exits.defend, base.exits.attack) >= need.defend;
  const margin = roomy
    ? 0
    : Math.min(MARGIN, Math.floor((BOARD_LIMIT - Math.max(base.board.width, base.board.height)) / 2));
  const width = base.board.width + margin * 2,
    height = base.board.height + margin * 2;
  const at = (cell: Cell) => cell.y * width + cell.x;
  const shift = (cell: Cell) => ({ x: cell.x + margin, y: cell.y + margin });
  const terrain: TacticalMap['board']['terrain'] = Array.from({ length: width * height }, () => 'plain');
  const cells = Array.from({ length: width * height }, () => ({ sourceTileId: '', spCost: 1, defendSpCost: 1 }));
  base.cells.forEach((cell, index) => {
    const target = at(shift({ x: index % base.board.width, y: Math.floor(index / base.board.width) }));
    terrain[target] = base.board.terrain[index]!;
    cells[target] = { ...cell };
  });
  const moveEdge = (index: number) =>
    at(shift({ x: index % base.board.width, y: Math.floor(index / base.board.width) }));
  const edges = base.edges.map(([a, b]): [number, number] => [moveEdge(a), moveEdge(b)]);
  const path = base.path.map(shift);
  const open = (cell: Cell, like: Cell) => {
    cells[at(cell)] = { ...cells[at(like)]!, sourceTileId: `wide:${cell.x}:${cell.y}` };
  };
  // 육상 부대가 건너는 물길은 배에서 내려 싸우는 여울로 본다.
  for (const cell of path) if (['river', 'sea'].includes(terrain[at(cell)]!)) terrain[at(cell)] = 'ford';

  if (path.length < 3) {
    const first = path[0]!,
      last = path.at(-1)!;
    const step = path.length > 1 ? { x: Math.sign(first.x - last.x), y: Math.sign(first.y - last.y) } : heading;
    while (path.length < SHORTEST_PATH) {
      const front = path[0]!,
        next = { x: front.x + step.x, y: front.y + step.y };
      open(next, front);
      edges.push([Math.min(at(front), at(next)), Math.max(at(front), at(next))]);
      path.unshift(next);
    }
  }
  const exits = { attack: path[0]!, defend: path.at(-1)! };
  const lean = (cell: Cell) => distance(cell, exits.attack) - distance(cell, exits.defend);
  const standing = path.filter((cell) => !['river', 'sea'].includes(terrain[at(cell)]!));
  const enough = () =>
    standing.filter((cell) => lean(cell) < 0).length >= need.attack &&
    standing.filter((cell) => lean(cell) > 0).length >= need.defend;
  // 한 겹씩 고르게 넓힌다. 원장에 있는 칸은 그 지형을 그대로 둔다.
  const seen = new Set(standing.map(at));
  for (let ring = [...standing]; ring.length && !enough();) {
    const next: Cell[] = [];
    for (const from of ring)
      for (const [dx, dy] of [
        [0, -1],
        [-1, 0],
        [1, 0],
        [0, 1],
      ] as const) {
        const cell = { x: from.x + dx, y: from.y + dy };
        if (cell.x < 0 || cell.y < 0 || cell.x >= width || cell.y >= height || seen.has(at(cell))) continue;
        seen.add(at(cell));
        if (!cells[at(cell)]!.sourceTileId) open(cell, from);
        else if (['river', 'sea'].includes(terrain[at(cell)]!)) continue;
        next.push(cell);
      }
    standing.push(...next);
    ring = next;
  }
  const near = (exit: Cell) => (a: Cell, b: Cell) => distance(a, exit) - distance(b, exit) || a.y - b.y || a.x - b.x;
  return {
    map: {
      board: { width, height, terrain, objects: base.board.objects.map((object) => ({ ...object, ...shift(object) })) },
      cells,
      edges,
      path,
      exits: { attack: { ...exits.attack }, defend: { ...exits.defend } },
    },
    attack: standing.filter((cell) => lean(cell) < 0).sort(near(exits.attack)),
    defend: standing.filter((cell) => lean(cell) > 0).sort(near(exits.defend)),
    middle: [...standing].sort((a, b) => Math.abs(lean(a)) - Math.abs(lean(b)) || a.y - b.y || a.x - b.x),
  };
}
