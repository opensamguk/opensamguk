import type {
  ClashAide,
  ClashArmySetup,
  ClashGround,
  ClashMode,
  ClashMove,
  ClashSetup,
  ClashSide,
} from '@opensamguk/rules/clash';
import type { SideLook } from './stage/scene';

// 연습장에서 고르는 두 싸움(INT-31, AC-INT-31-6). 능력치는 san10-191-v2, 초상은 resources/portraits/191-map.json에서 가져왔다.
// 대장의 전투 특기는 원작 시나리오(core2026)의 값이다. 전거와 놀이로 더한 부분은 docs/design/game-plan.md 부록에 적었다.
interface BattleAide extends ClashAide {
  portraitId: number | null;
  /** 깃발에 쓰는 글자 */
  word: string;
}
interface BattleSide {
  title: string;
  portraitId: number;
  /** 가장 많이 데려간 병종의 이름. 번호는 army.crewTypeId에 있다. */
  crewName: string;
  army: Omit<ClashArmySetup, 'aides'>;
  aides: BattleAide[];
  look: SideLook;
}
export interface Battle {
  id: 'jieqiao' | 'xuanyang';
  title: string;
  date: string;
  mode: ClashMode;
  ground?: ClashGround;
  summary: string;
  source: { text: string; meaning: string; book: string; play: string };
  sides: Record<ClashSide, BattleSide>;
}

const aide = (
  id: number,
  name: string,
  stats: readonly [leadership: number, strength: number, intel: number],
  move: ClashMove,
  portraitId: number | null,
  word: string,
): BattleAide => ({
  id,
  name,
  leadership: stats[0],
  strength: stats[1],
  intel: stats[2],
  move,
  portraitId,
  word,
});

export const BATTLES: readonly Battle[] = [
  {
    id: 'jieqiao',
    title: '계교 전투',
    date: '초평 3년, 192년',
    mode: 'field',
    ground: 'plain',
    summary: '다리 남쪽 넓은 들판에서 공손찬의 백마의종과 원소의 쇠뇌 부대가 맞선다.',
    source: {
      text: '瓚步兵三萬餘人爲方陣，騎爲兩翼，左右各五千餘匹，白馬義從爲中堅。',
      meaning:
        '공손찬은 보병 3만여 명을 방진으로 세우고 기병을 양 날개에, 백마의종을 가운데에 두었다. 원소의 장수 국의는 방패 아래 엎드려 기다리다가 쇠뇌를 쏟아부어 이를 깨뜨렸다.',
      book: '『三國志』 卷6 注',
      play: '양쪽 병력을 같게 맞추고 부장마다 전법을 맡긴 것은 게임을 위해 더했다.',
    },
    sides: {
      attack: {
        title: '북방의 백마장군',
        portraitId: 10061,
        look: {
          word: '公',
          color: [226, 221, 208],
          crews: { foot: 1100, bow: 1200, horse: 1301 },
          centerHorse: true,
        },
        crewName: '백마병',
        army: {
          crewTypeId: 1301,
          specialty: '기병',
          commander: { name: '공손찬', leadership: 61, strength: 87, intel: 67 },
          troops: 30_000,
          corps: { infantry: 30, archers: 20, cavalry: 50 },
        },
        aides: [
          aide(1, '조운', [95, 98, 87], 'detour', 10793, '趙'),
          aide(2, '엄강', [57, 65, 44], 'charge', 10119, '嚴'),
          aide(3, '단경', [68, 61, 68], 'phalanx', 10112, '單'),
        ],
      },
      defend: {
        title: '기주의 새 주인',
        portraitId: 10732,
        look: { word: '袁', color: [176, 44, 34], crews: { foot: 1403, bow: 1204, horse: 1300 } },
        crewName: '석궁병',
        army: {
          crewTypeId: 1204,
          specialty: '위압',
          commander: { name: '원소', leadership: 85, strength: 67, intel: 76 },
          troops: 30_000,
          corps: { infantry: 40, archers: 40, cavalry: 20 },
        },
        aides: [
          aide(1, '국의', [83, 79, 50], 'volley', null, '麴'),
          aide(2, '안량', [73, 93, 36], 'charge', 10931, '顏'),
          aide(3, '장합', [83, 91, 63], 'feint', 10354, '張'),
        ],
      },
    },
  },
  {
    id: 'xuanyang',
    title: '낙양 선양성문 전투',
    date: '초평 2년, 191년',
    mode: 'siege',
    summary: '손견이 낙양 남쪽 성문으로 나아가 여포와 다시 맞선다.',
    source: {
      text: '堅進洛陽宣陽城門，更擊呂布，布復破走。',
      meaning: '손견은 낙양 선양성문으로 나아가 여포를 다시 쳤다. 여포는 또 져서 달아났다.',
      book: '『後漢書』 卷72',
      play: '이 싸움에 쓴 병기는 기록에 없다. 운제와 충차, 화공과 낙석은 서른일곱 해 뒤 진창 싸움(『三國志』 卷3 注)에서 가져왔다.',
    },
    sides: {
      attack: {
        title: '강동의 호랑이',
        portraitId: 10234,
        look: { word: '孫', color: [178, 48, 34], crews: { foot: 1100, bow: 1200, horse: 1300 } },
        crewName: '보병',
        army: {
          crewTypeId: 1100,
          specialty: '무쌍',
          commander: { name: '손견', leadership: 96, strength: 95, intel: 76 },
          troops: 24_000,
        },
        aides: [
          aide(1, '황개', [78, 85, 69], 'ladder', 10993, '黃'),
          aide(2, '정보', [81, 64, 76], 'tunnel', 10626, '程'),
          aide(3, '한당', [68, 67, 64], 'ram', 10913, '韓'),
        ],
      },
      defend: {
        title: '비장',
        portraitId: 10146,
        look: { word: '呂', color: [70, 78, 96], crews: { foot: 1402, bow: 1200, horse: 1302 } },
        crewName: '함진영',
        army: {
          crewTypeId: 1402,
          specialty: '돌격',
          commander: { name: '여포', leadership: 74, strength: 100, intel: 29 },
          troops: 12_000,
        },
        aides: [
          aide(1, '장료', [89, 93, 83], 'sortie', 10352, '遼'),
          aide(2, '고순', [79, 82, 65], 'innerWall', 10966, '高'),
          aide(3, '위속', [57, 59, 41], 'fireArrows', 10969, '魏'),
        ],
      },
    },
  },
];

/** 상대와 우리 부장이 맡은 전법. 우리 쪽만 바꿀 수 있다. */
export type Duties = Readonly<Record<number, ClashMove>>;
export const dutiesOf = (battle: Battle, side: ClashSide): Duties =>
  Object.fromEntries(battle.sides[side].aides.map((row) => [row.id, row.move]));

/** 이미 다른 부장이 맡은 전법을 고르면 둘의 전법을 바꾼다. */
export function assignDuty(duties: Duties, id: number, move: ClashMove): Duties {
  const holder = Object.keys(duties).find((key) => duties[Number(key)] === move);
  const next = { ...duties, [id]: move };
  if (holder !== undefined && Number(holder) !== id) next[Number(holder)] = duties[id]!;
  return next;
}

export function setupOf(battle: Battle, mine: ClashSide, duties: Duties, seed: string): ClashSetup {
  const army = (side: ClashSide): ClashArmySetup => ({
    ...battle.sides[side].army,
    aides: battle.sides[side].aides.map(({ id, name, leadership, strength, intel, move }) => ({
      id,
      name,
      leadership,
      strength,
      intel,
      move: side === mine ? duties[id]! : move,
    })),
  });
  return {
    seed,
    mode: battle.mode,
    ...(battle.ground ? { ground: battle.ground } : {}),
    attack: army('attack'),
    defend: army('defend'),
  };
}
