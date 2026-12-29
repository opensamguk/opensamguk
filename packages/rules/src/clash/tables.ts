// 여섯 국면 전투의 전법 표. 값의 근거는 docs/design/game-plan.md의 부록이다.
// 수치를 바꾸면 `pnpm clash:score`를 다시 돌려 재미 점수를 확인한다.
import type { ClashGround, ClashMode, ClashMove, ClashPlace, ClashSide } from './types';

export const CLASH_ROUNDS = 6;
/** 한 국면을 푸는 장면의 길이(밀리초) */
export const CLASH_SCENE_MS = 13_000;

export const CLASH_RULES = {
  startMorale: 80,
  startFrontBp: 5_000,
  /** 국면마다 붙는 운의 범위(천분율). 낮으면 공격에게, 높으면 수비에게 좋다. */
  luckPm: [700, 1_300],
  /** 병력이 이 밑으로 줄면 무너진다. */
  breakBp: {
    field: { attack: 3_500, defend: 3_500 },
    siege: { attack: 2_500, defend: 2_500 },
  },
  /** 앞 국면에 싸운 부대를 다시 내면 세기에 곱한다. 야전에만 있다. */
  tiredPm: 100,
  /** 이 명수 비율(공격/수비, 천분율)에서 두 쪽의 힘이 같다. 성을 치려면 한 배 반이 든다. */
  parRatioPm: { field: 1_000, siege: 1_500 },
  /** 두 장수의 무력이 이 이상이면 맞붙는 국면에 일기토가 낀다. */
  duelStrength: 80,
  duelMorale: { win: 5, lose: -8 },
  /** 비기는 싸움을 고유 전법으로 이겼을 때 표의 비긴 값에 얹는 덤 */
  tieWon: { ownPm: 600, foePm: 1_500, win: 4, lose: -5 },
  /** 능력 100인 부장이 맡은 전법에 더하는 세기 */
  aidePm: 120,
  /** 특기와 부장을 더한 덤의 상한. 같은 힘을 두 번 세지 않게 막는다. */
  bonusCapPm: 200,
  /** 앞장선 국면에 지고 병력을 이만큼(만분율) 넘게 잃으면 이 확률(백분율)로 부장이 다친다. */
  wound: { lossBp: 1_200, percent: 50 },
} as const;

/**
 * 야전. [이긴 쪽 손실, 진 쪽 손실, 전선 이동, 이긴 쪽 사기, 진 쪽 사기], 앞의 셋은 백분율.
 * 바깥 열쇠가 이긴 전법, 안쪽 열쇠가 진 전법이다.
 */
export type ClashCell = readonly [number, number, number, number, number];
export const FIELD_WINS: Partial<Record<ClashMove, Partial<Record<ClashMove, ClashCell>>>> = {
  charge: { volley: [5, 16, 16, 5, -7], detour: [5, 13, 12, 4, -5] },
  volley: { phalanx: [3, 14, 7, 3, -5], feint: [3, 12, 9, 3, -4] },
  phalanx: { charge: [4, 15, 6, 6, -8], feint: [3, 7, 14, 3, -4] },
  feint: { charge: [5, 19, 4, 6, -9], detour: [5, 15, 6, 4, -6] },
  detour: { volley: [6, 14, 12, 4, -6], phalanx: [6, 12, 13, 5, -9] },
};
/** 같은 전법이 만났을 때 양쪽이 잃는 병력(백분율) */
export const FIELD_EVEN: Partial<Record<ClashMove, number>> = {
  charge: 11,
  volley: 9,
  phalanx: 3,
  feint: 2,
  detour: 7,
};
/** 같은 전법이 만났을 때 세기 차이 1배가 미는 전선(백분율) */
export const FIELD_EVEN_PUSH = 8;

/** 공성. [공격 손실, 수비 손실, 성벽 손실, 공격 사기, 수비 사기], 앞의 셋은 백분율. 음수는 되찾는 몫이다. */
export const SIEGE_TABLE: Partial<Record<ClashMove, Partial<Record<ClashMove, ClashCell>>>> = {
  ladder: {
    fireArrows: [15, 6, 10, -6, 3],
    millstone: [10, 11, 20, 3, -5],
    innerWall: [12, 9, 19, 3, -4],
    counterTunnel: [9, 11, 15, 3, -6],
    sortie: [11, 10, 22, 2, -4],
  },
  ram: {
    fireArrows: [8, 5, 21, 3, -5],
    millstone: [13, 3, 9, -6, 3],
    innerWall: [6, 5, 24, 3, -3],
    counterTunnel: [6, 6, 24, 4, -6],
    sortie: [8, 9, 14, -1, -2],
  },
  tower: {
    fireArrows: [8, 13, 19, 3, -4],
    millstone: [5, 13, 25, 3, -5],
    innerWall: [7, 5, 8, -4, 3],
    counterTunnel: [5, 14, 19, 2, -6],
    sortie: [8, 13, 12, -3, -4],
  },
  tunnel: {
    fireArrows: [4, 6, 19, 3, -5],
    millstone: [4, 5, 22, 3, -3],
    innerWall: [5, 6, 23, 4, -5],
    counterTunnel: [12, 3, 12, -6, 2],
    sortie: [8, 10, 13, 0, -3],
  },
  rest: {
    fireArrows: [-10, 2, 15, 9, -3],
    millstone: [-9, 2, 15, 9, -3],
    innerWall: [-8, 2, 10, 9, -1],
    counterTunnel: [-10, 2, 16, 9, -3],
    sortie: [13, 4, 3, -8, 4],
  },
};

/**
 * 공격이 운제를 갖추지 못했으면 화공은 태울 운제가 없으므로 충차와 투석기를 노린다.
 * 이긴 쪽은 그대로이고 피해만 달라진다. 이 칸이 없으면 화공은 쓸 까닭이 없는 전법이 된다.
 */
export const FIRE_WITHOUT_LADDER: Partial<Record<ClashMove, ClashCell>> = {
  ram: [10, 6, 21, 3, -3],
  rest: [-4, 2, 10, 4, -2],
};

const FIELD_MOVES = ['charge', 'volley', 'phalanx', 'feint', 'detour'] as const;
/** 화면과 셈에서 쓰는 전법의 차례 */
export const CLASH_MOVES = {
  field: { attack: FIELD_MOVES, defend: FIELD_MOVES },
  siege: {
    attack: ['ladder', 'ram', 'tower', 'tunnel', 'rest'],
    defend: ['fireArrows', 'millstone', 'innerWall', 'counterTunnel', 'sortie'],
  },
} as const satisfies Record<ClashMode, Record<ClashSide, readonly ClashMove[]>>;

/** 싸움터가 전법의 세기에 곱하는 값(천분율). 빠진 전법은 1000이다. */
export const GROUND_PM: Record<ClashGround, Record<ClashSide, Partial<Record<ClashMove, number>>>> = {
  plain: { attack: { charge: 1_250, feint: 800 }, defend: { charge: 1_250, feint: 800 } },
  mountain: { attack: { charge: 750, feint: 1_150 }, defend: { charge: 750, feint: 1_350 } },
  ford: { attack: { charge: 900, detour: 800 }, defend: { charge: 900, volley: 1_150, phalanx: 1_250, detour: 800 } },
  rain: {
    attack: { volley: 650, phalanx: 1_100, feint: 1_100 },
    defend: { volley: 650, phalanx: 1_100, feint: 1_100 },
  },
  castle: { attack: {}, defend: {} },
};
export const GROUND_NAME: Record<ClashGround, string> = {
  plain: '들판',
  mountain: '산길',
  ford: '나루',
  rain: '비',
  castle: '성',
};

export interface ClashMoveInfo {
  name: string;
  description: string;
  /** 세기를 더하는 장수의 능력 */
  stat: 'leadership' | 'strength' | 'intel';
  /** 부장의 능력을 보는 몫(백분율). 통솔, 무력, 지력의 차례이고 더하면 100이다. */
  aide: readonly [number, number, number];
  /** 세기를 더하는 병종과 그 영향(천분율). 1000이면 온전히 받는다. */
  corps?: { kind: 'infantry' | 'archers' | 'cavalry'; weightPm: number; required: boolean };
  /** 공성에서 미리 갖추어야 쓸 수 있는 전법 */
  prepared?: boolean;
  /** 부대가 나서는 자리와 부딪치는 자리 */
  from: { attack: ClashPlace; defend: ClashPlace };
  hit: ClashPlace;
  /** 국면이 시작되고 부딪치기까지의 밀리초 */
  hitMs: number;
  /** 전법을 펴는 문장. '손견 군' 바로 뒤에 붙으므로 조사로 시작한다. */
  deploy: string;
}
// 부장의 몫. 앞에 서서 부딪치는 전법은 무력, 대오를 지키는 전법은 통솔, 속이거나 땅속을 읽는 전법은 지력이 크다.
const FRONT = [40, 60, 0] as const;
const HOLD = [60, 40, 0] as const;
const SHOOT = [60, 0, 40] as const;
const SCHEME = [20, 0, 80] as const;
const field = { attack: 'attackLine', defend: 'defendLine' } as const;
const outside = { attack: 'attackCamp', defend: 'attackCamp' } as const;
const inside = { attack: 'wallTop', defend: 'wallTop' } as const;
export const MOVE_INFO: Record<ClashMove, ClashMoveInfo> = {
  charge: {
    name: '돌격',
    description: '기병으로 정면을 뚫는다',
    stat: 'strength',
    aide: FRONT,
    corps: { kind: 'cavalry', weightPm: 1_000, required: true },
    from: field,
    hit: 'center',
    hitMs: 3600,
    deploy: '의 기병이 말을 달려 나간다',
  },
  volley: {
    name: '사격',
    description: '활과 쇠뇌로 다가오는 적을 쏜다',
    stat: 'leadership',
    aide: SHOOT,
    corps: { kind: 'archers', weightPm: 1_000, required: true },
    from: field,
    hit: 'center',
    hitMs: 2800,
    deploy: '의 궁병이 시위를 당긴다',
  },
  phalanx: {
    name: '방진',
    description: '보병이 방패를 맞대고 버틴다',
    stat: 'leadership',
    aide: HOLD,
    corps: { kind: 'infantry', weightPm: 1_000, required: false },
    from: field,
    hit: 'center',
    hitMs: 4200,
    deploy: '의 보병이 방패를 맞대고 선다',
  },
  feint: {
    name: '유인',
    description: '달아나는 척해 매복한 곳으로 끌어들인다',
    stat: 'intel',
    aide: SCHEME,
    from: field,
    hit: 'center',
    hitMs: 4800,
    deploy: '의 앞줄이 달아나는 척 물러난다',
  },
  detour: {
    name: '우회',
    description: '길을 돌아 적의 옆과 뒤를 친다',
    stat: 'intel',
    aide: SCHEME,
    corps: { kind: 'cavalry', weightPm: 500, required: false },
    from: field,
    hit: 'center',
    hitMs: 5200,
    deploy: '의 별동대가 옆길로 돌아간다',
  },
  ladder: {
    name: '운제',
    description: '긴 사다리차로 성벽을 오른다',
    stat: 'strength',
    aide: FRONT,
    prepared: true,
    from: outside,
    hit: 'wallTop',
    hitMs: 4400,
    deploy: '이 운제를 밀고 성벽으로 다가간다',
  },
  ram: {
    name: '충차',
    description: '수레로 성문을 부순다',
    stat: 'strength',
    aide: FRONT,
    prepared: true,
    from: outside,
    hit: 'gate',
    hitMs: 3600,
    deploy: '이 충차를 성문으로 굴린다',
  },
  tower: {
    name: '정란',
    description: '높은 망루에서 성벽 위를 쏜다',
    stat: 'leadership',
    aide: SHOOT,
    prepared: true,
    from: outside,
    hit: 'wallTop',
    hitMs: 4200,
    deploy: '이 정란을 성벽 앞까지 밀어 올린다',
  },
  tunnel: {
    name: '땅굴',
    description: '굴을 파 성벽을 무너뜨린다',
    stat: 'intel',
    aide: SCHEME,
    prepared: true,
    from: outside,
    hit: 'underground',
    hitMs: 5800,
    deploy: '이 성벽 밑으로 굴을 파 들어간다',
  },
  rest: {
    name: '정비',
    description: '공격을 쉬고 병력과 사기를 되찾는다',
    stat: 'leadership',
    aide: [100, 0, 0],
    from: outside,
    hit: 'attackCamp',
    hitMs: 3000,
    deploy: '이 진영으로 물러나 부대를 추스른다',
  },
  fireArrows: {
    name: '화공',
    description: '불붙인 화살로 운제를 태운다',
    stat: 'leadership',
    aide: SHOOT,
    prepared: true,
    from: inside,
    hit: 'wallTop',
    hitMs: 4400,
    deploy: '이 성벽 위에서 불붙인 화살을 겨눈다',
  },
  millstone: {
    name: '낙석',
    description: '큰 돌을 떨어뜨려 충차를 부순다',
    stat: 'strength',
    aide: FRONT,
    prepared: true,
    from: inside,
    hit: 'gate',
    hitMs: 3600,
    deploy: '이 성문 위로 큰 돌을 나른다',
  },
  innerWall: {
    name: '방벽',
    description: '성벽 안쪽에 벽을 한 겹 더 쌓는다',
    stat: 'leadership',
    aide: SHOOT,
    prepared: true,
    from: inside,
    hit: 'wallTop',
    hitMs: 4200,
    deploy: '이 성벽 안쪽에 벽을 덧쌓는다',
  },
  counterTunnel: {
    name: '참호',
    description: '성안에 도랑을 파 땅굴을 끊는다',
    stat: 'intel',
    aide: SCHEME,
    prepared: true,
    from: inside,
    hit: 'underground',
    hitMs: 5800,
    deploy: '이 성안에 도랑을 깊이 판다',
  },
  sortie: {
    name: '출격',
    description: '성문을 열고 나가 쉬는 군대와 병기를 친다',
    stat: 'strength',
    aide: FRONT,
    from: { attack: 'gate', defend: 'gate' },
    hit: 'attackCamp',
    hitMs: 3000,
    deploy: '의 기병이 성문을 열고 달려 나온다',
  },
};

/** 국면의 기록 문장. 야전은 `이긴 전법>진 전법`, 공성은 이긴 쪽과 상관없이 `공격 전법>수비 전법` */
export const ROUND_TEXT: Record<string, string> = {
  'charge>volley': '기병이 활을 쏘던 궁병을 덮쳤다',
  'charge>detour': '돌아가던 군사를 기병이 잡았다',
  'phalanx>charge': '방패 아래 버티다 돌격을 받아쳤다',
  'phalanx>feint': '달아나는 척하는 적을 쫓지 않고 밀었다',
  'volley>phalanx': '빽빽한 방진에 화살이 쏟아졌다',
  'volley>feint': '달아나는 척하던 적의 등에 화살을 퍼부었다',
  'feint>charge': '쫓아온 기병이 매복에 걸렸다',
  'feint>detour': '길을 돌아가던 군사가 매복에 걸렸다',
  'detour>volley': '옆을 찔린 궁병이 흩어졌다',
  'detour>phalanx': '뒤를 빼앗긴 방진이 흔들렸다',
  'ladder>fireArrows': '화공에 운제가 불탔다',
  'ladder>millstone': '낙석은 빗나가고 운제가 성벽에 걸렸다',
  'ladder>innerWall': '방벽을 쌓는 사이 운제로 성벽 위를 빼앗았다',
  'ladder>counterTunnel': '참호를 파는 사이 운제로 성벽을 올랐다',
  'ladder>sortie': '기병이 나간 사이 빈 성벽에 운제를 걸었다',
  'ram>fireArrows': '충차가 화공을 뚫고 성문을 때렸다',
  'ram>millstone': '낙석이 충차를 눌러 부쉈다',
  'ram>innerWall': '방벽을 쌓는 사이 충차가 성문을 때렸다',
  'ram>counterTunnel': '참호를 파는 사이 충차가 성문을 때렸다',
  'ram>sortie': '기병이 충차를 흩어 놓았지만 성문도 흔들렸다',
  'tower>fireArrows': '정란의 화살이 화공을 눌렀다',
  'tower>millstone': '돌을 나르던 군사가 정란의 화살에 쓰러졌다',
  'tower>innerWall': '방벽이 정란의 화살을 모두 막았다',
  'tower>counterTunnel': '참호를 파는 사이 정란이 성벽 위를 비웠다',
  'tower>sortie': '기병이 정란에 달려들었지만 화살에 막혀 돌아갔다',
  'tunnel>fireArrows': '화공 아래로 땅굴이 성벽에 닿았다',
  'tunnel>millstone': '돌이 떨어지는 사이 땅굴이 성벽을 주저앉혔다',
  'tunnel>innerWall': '땅굴이 방벽 밑까지 파고들었다',
  'tunnel>counterTunnel': '땅굴이 참호에 막혀 끊겼다',
  'tunnel>sortie': '기병이 굴 입구를 덮쳐 양쪽이 뒤엉켰다',
  'rest>fireArrows': '정비하는 동안 투석기가 성벽을 때렸다',
  'rest>fireArrows:noLadder': '정비하는 동안 불에 그을린 투석기가 성벽을 때렸다',
  'ram>fireArrows:noLadder': '충차가 불붙은 채로 성문을 때렸다',
  'rest>millstone': '정비하는 동안 투석기가 성벽을 때렸다',
  'rest>innerWall': '정비하는 동안 투석기가 방벽을 두드렸다',
  'rest>counterTunnel': '정비하는 동안 투석기가 성벽을 때렸다',
  'rest>sortie': '정비하던 진영을 기병이 덮쳤다',
};
