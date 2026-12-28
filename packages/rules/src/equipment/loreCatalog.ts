// 사서, 전승, 연의에 이름이 남은 명품과 그 주인이다. 이름과 주인은 원전과 후삼국지11 보물표를 맞대어 골랐고
// 등급과 전투 효과는 rareCatalog.ts의 틀 안에서 새로 정했다. 출처와 빠진 물건은 docs/product/decisions.md D-121이다.
import type { WorldInit } from '../world/bootstrap';
import { findHistoricalPeople, type HistoricalPerson } from '../world/historicalPeople';
import type { EquipmentBattleEffects } from './battle';

const SLOT = {
  horse: { stat: 'leadership', label: '통솔' },
  weapon: { stat: 'strength', label: '무력' },
  book: { stat: 'intel', label: '지력' },
} as const;
type Slot = keyof typeof SLOT;
export type LoreSource = '사서' | '전승' | '연의';
type Row = readonly [
  slot: Slot,
  bonus: number,
  name: string,
  source: LoreSource,
  story: string,
  battle?: EquipmentBattleEffects,
];

const SNIPE = { chance: 0.1, morale: 10, injury: [20, 40] } as const;
const rows: readonly Row[] = [
  ['weapon', 13, '자웅일대검', '연의', '유비가 도원에서 결의를 맺은 뒤 벼린 한 쌍의 검.'],
  ['weapon', 12, '만인도', '전승', '관우가 이름을 새겼다는 칼.'],
  ['weapon', 12, '백홍검', '전승', '손권의 여섯 보검 가운데 으뜸으로 꼽힌다.'],
  ['weapon', 12, '비경검', '사서', '조비가 태자 때 벼린 보검.'],
  [
    'weapon',
    12,
    '원융노',
    '사서',
    '한 번에 화살 열 대를 쏘는 쇠뇌.',
    { snipe: { chance: 0.2, morale: 20, injury: [20, 40] } },
  ],
  ['weapon', 11, '장무검', '전승', '유비가 촉의 산에서 캔 쇠로 만들었다는 검.'],
  ['weapon', 11, '벽사검', '전승', '나쁜 기운을 쫓는다는 손권의 보검.', { protectsFromBattleInjury: true }],
  ['weapon', 11, '자전검', '전승', '번개 빛이 돈다는 손권의 보검.'],
  ['weapon', 10, '신정후도', '전승', '장비가 신정후에 봉해진 뒤 만들었다는 칼.'],
  ['weapon', 10, '포원도', '전승', '장인 포원이 촉강의 물로 담금질한 칼.'],
  ['weapon', 10, '유성검', '전승', '별똥처럼 빠르다는 손권의 보검.'],
  ['weapon', 10, '청명검', '전승', '하늘빛이 어린다는 손권의 보검.'],
  ['weapon', 10, '백리검', '전승', '백 리 밖까지 이름났다는 손권의 보검.'],
  ['weapon', 10, '유채검', '사서', '빛이 물처럼 흐른다는 조비의 보검.'],
  ['weapon', 10, '용린도', '사서', '날에 용 비늘 무늬가 뜬 조비의 칼.'],
  ['weapon', 9, '백벽도', '사서', '조조가 백 번 두드려 만들어 아들들에게 나눠 준 칼.'],
  ['weapon', 9, '사소도', '전승', '원소가 꿈에서 받은 이름을 붙였다는 칼.'],
  ['weapon', 9, '영보도', '사서', '거북 무늬가 돋은 조비의 칼.'],
  ['weapon', 9, '함장도', '사서', '붉은 노을빛이 돈다는 조비의 칼.'],
  ['weapon', 9, '단극', '사서', '손책이 가까이 두고 던져 쓰던 짧은 극.', { snipe: SNIPE }],
  ['weapon', 8, '청강비수', '사서', '얼음처럼 맑다는 조비의 비수.'],
  ['weapon', 8, '축융비도', '연의', '축융이 등에 지고 다니며 던진 칼 다섯 자루.', { snipe: SNIPE }],
  ['weapon', 8, '호시석노', '사서', '읍루 사람들이 싸리 화살에 돌촉을 끼워 바친 활.', { snipe: SNIPE }],
  ['book', 14, '팔진도', '사서', '제갈량이 옛 병법을 넓혀 그린 진법.', { opposingTacticsSuccess: -0.1 }],
  ['book', 13, '둔갑천서', '연의', '좌자가 돌벽 속에서 얻었다는 도술책.', { counterTactics: 0.1 }],
  ['book', 12, '손빈병법', '전승', '전국시대 손빈의 병법.', { tacticsDamageFactor: 1.2 }],
  ['book', 12, '춘추좌씨전', '사서', '관우가 거의 외웠고 두예가 풀이를 단 역사책.'],
  ['book', 12, '병서접요', '사서', '조조가 여러 병서에서 요점을 뽑아 엮은 책.', { tacticsTrial: 0.1 }],
  ['book', 12, '태평요술', '연의', '장각이 산에서 만난 노인에게 받았다는 책.', { tacticsTrial: 0.2 }],
  ['book', 11, '육도', '사서', '태공망의 이름으로 전하는 병서.', { tacticsTrial: 0.1 }],
  ['book', 11, '삼략', '사서', '황석공의 이름으로 전하는 병서.', { opposingTacticsSuccess: -0.1 }],
  ['book', 11, '상한잡병론', '사서', '장기가 열병과 여러 병의 처방을 모은 책.', { protectsFromBattleInjury: true }],
  ['book', 10, '청낭서', '연의', '화타가 옥에서 남기려 한 의서.', { protectsFromBattleInjury: true }],
  ['book', 10, '태평청령서', '사서', '우길이 전했다는 도교 경전.'],
  ['book', 10, '우번역주', '사서', '우번이 집안의 학문을 이어 역경에 단 풀이.'],
  ['book', 10, '삼례주', '사서', '정현이 예의 경전 셋에 단 풀이.'],
  ['book', 9, '노자상이주', '전승', '장릉의 가르침에 따라 노자를 새긴 주석.'],
  ['book', 9, '한기', '사서', '순열이 한서를 간추려 엮은 역사책.'],
  ['book', 9, '혼천도', '사서', '육적이 하늘의 모양을 그리고 풀이한 책.'],
  ['book', 9, '태현경주', '사서', '송충이 양웅의 태현경에 단 풀이.'],
  ['book', 9, '맥경', '사서', '왕숙화가 맥 짚는 법을 모은 의서.'],
  ['book', 9, '박물지', '사서', '장화가 온갖 신기한 이야기를 모은 책.'],
  ['book', 8, '논어집해', '사서', '하안이 여러 사람의 논어 풀이를 모은 책.'],
  ['book', 8, '논어장소주', '사서', '장소가 논어에 단 풀이.'],
  ['book', 8, '구장산술', '사서', '밭 넓이와 부역을 셈하는 법을 모은 책.'],
  ['book', 8, '신농본초경', '사서', '약재의 성질을 적은 책.'],
  ['horse', 12, '경범', '전승', '돛단배처럼 빠르다는 조진의 말.'],
  ['horse', 11, '백곡', '전승', '조홍이 아끼던 흰 말.'],
  ['horse', 11, '자성마', '사서', '조식이 조정에 바친 대완의 자줏빛 말.'],
  ['horse', 8, '부여명마', '사서', '부여에서 나는 이름난 말.'],
];
const effectText = (effects: EquipmentBattleEffects): string =>
  [
    effects.snipe &&
      `교전을 시작할 때 ${effects.snipe.chance * 100}% 확률로 저격하고 사기가 ${effects.snipe.morale} 오릅니다.`,
    effects.protectsFromBattleInjury && '전투가 끝날 때 부상을 입지 않습니다.',
    effects.tacticsTrial && `전투 계략을 시도할 확률이 ${effects.tacticsTrial * 100}%p 오릅니다.`,
    effects.opposingTacticsSuccess && `상대의 전투 계략 성공 확률 ${effects.opposingTacticsSuccess * 100}%p.`,
    effects.tacticsDamageFactor && `전투 계략 성공 시 피해량 +${Math.round(effects.tacticsDamageFactor * 100 - 100)}%.`,
    effects.counterTactics && `상대의 전투 계략이 성공해도 ${effects.counterTactics * 100}% 확률로 되돌립니다.`,
  ]
    .filter((row) => typeof row === 'string')
    .join(' ');

const itemKey = ([slot, bonus, name]: Row) => `${slot}_${String(bonus).padStart(2, '0')}_${name}`;
// 모듈을 읽을 때 계산하지 않는다. tools/command-coverage.mjs가 초기값을 닫힌 자료로만 받는다.
const buildCatalog = () => {
  const items = rows.map((row) => {
    const [slot, bonus, name, source, story, battle] = row;
    const { stat, label } = SLOT[slot];
    const description = [`${label} +${bonus}.`, battle && effectText(battle), story].filter(Boolean).join(' ');
    return { key: itemKey(row), name, slot, stat, bonus, description, source };
  });
  return { items, battle: new Map(rows.map((row) => [itemKey(row), row[5]])) };
};
let catalog: ReturnType<typeof buildCatalog> | undefined;
const loreCatalog = () => (catalog ??= buildCatalog());
export const loreRareEquipment = () => loreCatalog().items;
export const loreBattleEffects = (key: string | undefined): EquipmentBattleEffects | undefined =>
  key === undefined ? undefined : loreCatalog().battle.get(key);

type Holding = readonly [key: string, name: string, birthYear: number, from: number, to: number];
/** 시작 해에 그 물건을 지녔다고 보는 사람이다. 앞의 것이 먼저이고 한 사람은 칸마다 하나만 지닌다. */
const holdings: readonly Holding[] = [
  ['horse_15', '동탁', 139, 184, 189],
  ['horse_15', '여포', 156, 190, 198],
  ['horse_15', '관우', 162, 200, 219],
  ['horse_13_절영', '조조', 155, 184, 196],
  ['horse_14_조황비전', '조조', 155, 197, 220],
  ['horse_13_적로', '유비', 161, 201, 223],
  ['horse_12_옥란백용구', '조운', 168, 184, 229],
  ['horse_12_사륜거', '제갈량', 181, 207, 234],
  ['horse_07_백마', '공손찬', 152, 184, 199],
  ['horse_07_백상', '목록대왕', 184, 200, 225],
  ['horse_12_경범', '조진', 185, 215, 231],
  ['horse_11_백곡', '조홍', 169, 190, 232],
  ['horse_11_자성마', '조식', 192, 211, 232],
  ['weapon_12_칠성검', '왕윤', 137, 184, 189],
  ['weapon_12_칠성검', '동탁', 139, 190, 192],
  ['weapon_14_방천화극', '여포', 156, 184, 198],
  ['weapon_14_언월도', '관우', 162, 184, 219],
  ['weapon_13_사모', '장비', 167, 184, 221],
  ['weapon_13_자웅일대검', '유비', 161, 184, 223],
  ['weapon_11_장무검', '유선', 207, 223, 263],
  ['weapon_15', '조조', 155, 196, 220],
  ['weapon_15_청홍검', '하후은', 180, 196, 208],
  ['weapon_15_청홍검', '조운', 168, 209, 229],
  ['weapon_12_철척사모', '정보', 151, 184, 216],
  ['weapon_07_철편', '황개', 154, 184, 218],
  ['weapon_11_고정도', '손견', 155, 184, 192],
  ['weapon_09_단극', '손책', 175, 193, 200],
  ['weapon_12_백홍검', '손권', 182, 200, 252],
  ['weapon_09_쌍철극', '전위', 160, 189, 197],
  ['weapon_10_대부', '서황', 165, 184, 228],
  ['weapon_10_삼첨도', '기령', 155, 189, 199],
  ['weapon_08_철질여골', '사마가', 167, 215, 222],
  ['weapon_08_유성추', '왕쌍', 195, 220, 228],
  ['weapon_08_축융비도', '축융', 193, 215, 246],
  ['weapon_07_맥궁', '산상왕', 172, 197, 227],
  ['weapon_07_맥궁', '동천왕', 209, 227, 248],
  ['weapon_09_사소도', '원소', 154, 184, 202],
  ['weapon_12_비경검', '조비', 187, 219, 226],
  ['weapon_09_백벽도', '조식', 192, 216, 232],
  ['weapon_12_원융노', '제갈량', 181, 227, 234],
  ['weapon_10_포원도', '강유', 202, 234, 264],
  ['book_15', '손견', 155, 184, 192],
  ['book_15', '손책', 175, 193, 200],
  ['book_15', '손권', 182, 200, 252],
  ['book_12_맹덕신서', '조조', 155, 196, 211],
  ['book_12_병서접요', '조조', 155, 212, 220],
  ['book_08_전론', '조비', 187, 217, 226],
  ['book_14_팔진도', '제갈량', 181, 207, 233],
  ['book_13_병법24편', '제갈량', 181, 234, 234],
  ['book_13_병법24편', '강유', 202, 235, 264],
  ['book_14_한비자', '유선', 207, 223, 263],
  ['book_10_구국론', '초주', 201, 257, 270],
  ['book_12_춘추좌씨전', '관우', 162, 184, 219],
  ['book_12_춘추좌씨전', '두예', 222, 257, 284],
  ['book_12_태평요술', '장각', 140, 184, 185],
  ['book_13_둔갑천서', '좌자', 180, 200, 240],
  ['book_10_태평청령서', '우길', 135, 184, 200],
  ['book_10_청낭서', '화타', 171, 184, 208],
  ['book_11_상한잡병론', '장기', 170, 205, 223],
  ['book_10_우번역주', '우번', 164, 196, 233],
  ['book_10_삼례주', '정현', 127, 184, 200],
  ['book_09_노자상이주', '장로', 163, 191, 216],
  ['book_09_한기', '순열', 148, 198, 209],
  ['book_09_혼천도', '육적', 187, 205, 219],
  ['book_09_태현경주', '송충', 167, 196, 219],
  ['book_15_노자', '왕필', 226, 240, 249],
  ['book_08_논어집해', '하안', 190, 240, 249],
  ['book_08_논어장소주', '장소', 156, 200, 236],
  ['book_09_박물지', '장화', 232, 260, 300],
];

export interface EquipmentOwner {
  generalId: number;
  key: string;
}
/** 시나리오가 시작하는 해에 활동하는 사람에게 명품을 쥐여 준다. */
export function startingOwners(initial: Pick<WorldInit, 'generals' | 'startYear'>): EquipmentOwner[] {
  const year = initial.startYear;
  const rows = holdings.filter(([, , , from, to]) => from <= year && year <= to);
  const people = rows.map(([, name, birthYear]): HistoricalPerson => [name, birthYear]);
  const unique = [...new Map(people.map((row) => [row.join(), row])).values()];
  const ids = findHistoricalPeople(initial.generals, unique);
  const byPerson = new Map(unique.map((row, index) => [row.join(), ids[index]]));
  const active = new Set(initial.generals.filter((row) => row.activeFromYear <= year).map((row) => row.id));
  const taken = new Set<string>();
  return rows
    .flatMap(([key], index) => {
      const generalId = byPerson.get(people[index]!.join());
      if (generalId === undefined || !active.has(generalId)) return [];
      const place = `${generalId}:${key.split('_')[0]!}`;
      if (taken.has(key) || taken.has(place)) return [];
      taken.add(key).add(place);
      return [{ generalId, key }];
    })
    .sort((a, b) => a.generalId - b.generalId || (a.key < b.key ? -1 : 1));
}
