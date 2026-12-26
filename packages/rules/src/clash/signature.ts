// 병종 전법과 특기 전법(D-115, AC-INT-31-7). 규칙과 표는 docs/design/game-plan.md 6.7절이다.
// 이기고 지는 것은 기본 전법과 같고 효과 하나가 붙는다. 수치를 바꾸면 `pnpm clash:signature`로 균형을 다시 잰다.
import type {
  ClashArmy,
  ClashMode,
  ClashMove,
  ClashSide,
  FieldMove,
  SiegeAttackMove,
  SiegeDefendMove,
  SignatureSlot,
} from './types';

/** 고유 전법에 붙는 효과. Pm은 천분율로 곱하고 Bp는 만분율로 더한다. 따로 적지 않으면 이기거나 비겼을 때만 듣는다.
 * 공성 수비는 성벽 위에서 싸우므로 져도 절반이 듣는다. */
export interface SignatureEffect {
  /** 적이 잃는 병력 */
  foeLossPm?: number;
  /** 우리가 잃는 병력. 져도 듣는다. */
  ownLossPm?: number;
  /** 야전은 미는 거리, 공성 공격은 허무는 성벽에 곱하고 공성 수비는 허물리는 성벽을 이만큼으로 나눈다. */
  pushPm?: number;
  foeMorale?: number;
  ownMorale?: number;
  /** 되찾는 병력. 져도 듣는다. */
  healBp?: number;
  /** 졌을 때 우리가 잃는 병력 */
  lostOwnPm?: number;
  /** 졌을 때 적이 잃는 병력 */
  lostFoePm?: number;
  /** 비기면 이긴 것으로 친다. */
  tieWins?: true;
  /** 적이 이 전법을 쓰면 효과가 없다. */
  except?: ClashMove;
  /** 적의 주력이 지역 병종일 때 적이 잃는 병력 */
  regionalFoePm?: number;
  /** 이기거나 비기면 이 확률(백분율)로 앞장선 적 부장이 다친다. */
  woundPercent?: number;
}
interface SignatureUse<Move extends ClashMove> {
  /** 이기고 지는 것을 가리는 기본 전법 */
  move: Move;
  effect: SignatureEffect;
}
export interface Signature {
  name: string;
  /** 야전, 공성 공격, 공성 수비 */
  field: SignatureUse<FieldMove>;
  attack: SignatureUse<SiegeAttackMove>;
  defend: SignatureUse<SiegeDefendMove>;
}

/** 주력 병종 번호마다 하나. 번호는 병종 판 expanded와 같다. */
export const CORPS_SIGNATURES: Readonly<Record<number, Signature>> = {
  1100: {
    name: '밀집 방패',
    field: { move: 'phalanx', effect: { ownLossPm: 400 } },
    attack: { move: 'ladder', effect: { ownLossPm: 600 } },
    defend: { move: 'innerWall', effect: { foeLossPm: 1_800, ownLossPm: 400 } },
  },
  1101: {
    name: '청주 돌파',
    field: { move: 'charge', effect: { pushPm: 2_400 } },
    attack: { move: 'ladder', effect: { pushPm: 1_100 } },
    defend: { move: 'sortie', effect: { pushPm: 1_100 } },
  },
  1102: {
    name: '갈고리 밧줄',
    field: { move: 'detour', effect: { foeLossPm: 2_500 } },
    attack: { move: 'ladder', effect: { foeLossPm: 1_400 } },
    defend: { move: 'sortie', effect: { foeLossPm: 1_100 } },
  },
  1103: {
    name: '야습',
    field: { move: 'detour', effect: { foeLossPm: 1_600, foeMorale: -20 } },
    attack: { move: 'tunnel', effect: { foeMorale: -8 } },
    defend: { move: 'sortie', effect: { foeMorale: -3 } },
  },
  1104: {
    name: '철벽',
    field: { move: 'phalanx', effect: { foeLossPm: 1_500, lostOwnPm: 400 } },
    attack: { move: 'ram', effect: { foeLossPm: 1_800, lostOwnPm: 400 } },
    defend: { move: 'innerWall', effect: { foeLossPm: 2_400, lostOwnPm: 400 } },
  },
  1105: {
    name: '등갑 방패',
    field: { move: 'phalanx', effect: { ownLossPm: 400, except: 'fireArrows' } },
    attack: { move: 'ladder', effect: { ownLossPm: 400, except: 'fireArrows' } },
    defend: { move: 'millstone', effect: { foeLossPm: 2_500, ownLossPm: 400, except: 'fireArrows' } },
  },
  1106: {
    name: '결사 항전',
    field: { move: 'phalanx', effect: { ownMorale: 10, lostOwnPm: 500 } },
    attack: { move: 'ladder', effect: { ownMorale: 6, lostOwnPm: 700 } },
    defend: { move: 'innerWall', effect: { ownMorale: 10, lostOwnPm: 500 } },
  },
  1110: {
    name: '산악 돌진',
    field: { move: 'charge', effect: { foeLossPm: 2_000 } },
    attack: { move: 'ladder', effect: { foeLossPm: 1_400 } },
    defend: { move: 'sortie', effect: { foeLossPm: 1_100 } },
  },
  1111: {
    name: '골짜기 매복',
    field: { move: 'feint', effect: { foeLossPm: 2_500 } },
    attack: { move: 'tunnel', effect: { foeLossPm: 2_000 } },
    defend: { move: 'counterTunnel', effect: { foeLossPm: 2_000, foeMorale: -17 } },
  },
  1112: {
    name: '선봉 돌격',
    field: { move: 'charge', effect: { foeLossPm: 1_500, ownMorale: 17 } },
    attack: { move: 'ladder', effect: { ownMorale: 10 } },
    defend: { move: 'sortie', effect: { ownMorale: 3 } },
  },
  1113: {
    name: '친위 돌파',
    field: { move: 'charge', effect: { pushPm: 2_400 } },
    attack: { move: 'ram', effect: { pushPm: 1_100 } },
    defend: { move: 'sortie', effect: { pushPm: 1_100 } },
  },
  91100: {
    name: '대검 베기',
    field: { move: 'charge', effect: { foeLossPm: 2_000 } },
    attack: { move: 'ladder', effect: { foeLossPm: 1_200 } },
    defend: { move: 'sortie', effect: { foeLossPm: 1_100 } },
  },
  91101: {
    name: '철퇴 강타',
    field: { move: 'charge', effect: { pushPm: 2_400 } },
    attack: { move: 'ram', effect: { pushPm: 1_100 } },
    defend: { move: 'millstone', effect: { pushPm: 1_500 } },
  },
  1200: {
    name: '일제 사격',
    field: { move: 'volley', effect: { foeLossPm: 2_000 } },
    attack: { move: 'tower', effect: { foeLossPm: 1_600 } },
    defend: { move: 'fireArrows', effect: { foeLossPm: 1_600, foeMorale: -10 } },
  },
  1201: {
    name: '달아나며 쏘기',
    field: { move: 'feint', effect: { foeLossPm: 2_500 } },
    attack: { move: 'rest', effect: { foeMorale: -10 } },
    defend: { move: 'sortie', effect: { foeLossPm: 1_100 } },
  },
  1202: {
    name: '연속 사격',
    field: { move: 'volley', effect: { foeLossPm: 1_300, lostFoePm: 2_500 } },
    attack: { move: 'tower', effect: { foeLossPm: 1_300, lostFoePm: 2_500 } },
    defend: { move: 'fireArrows', effect: { lostFoePm: 2_500 } },
  },
  1203: {
    name: '관통 사격',
    field: { move: 'volley', effect: { foeLossPm: 1_600, foeMorale: -20 } },
    attack: { move: 'tower', effect: { foeMorale: -10 } },
    defend: { move: 'fireArrows', effect: { foeMorale: -17 } },
  },
  1204: {
    name: '쇠뇌 저격',
    field: { move: 'volley', effect: { foeLossPm: 1_600, foeMorale: -20 } },
    attack: { move: 'tower', effect: { foeMorale: -10 } },
    defend: { move: 'millstone', effect: { foeMorale: -20 } },
  },
  1210: {
    name: '숲속 사격',
    field: { move: 'detour', effect: { foeLossPm: 2_500 } },
    attack: { move: 'tower', effect: { foeLossPm: 1_600 } },
    defend: { move: 'fireArrows', effect: { foeLossPm: 1_600, foeMorale: -10 } },
  },
  91200: {
    name: '임전무퇴',
    field: { move: 'phalanx', effect: { ownMorale: 10, lostOwnPm: 500 } },
    attack: { move: 'ladder', effect: { ownMorale: 6, lostOwnPm: 700 } },
    defend: { move: 'innerWall', effect: { ownMorale: 10, lostOwnPm: 500 } },
  },
  91201: {
    name: '불화살 세례',
    field: { move: 'volley', effect: { foeLossPm: 1_600, pushPm: 2_400 } },
    attack: { move: 'tower', effect: { pushPm: 1_200 } },
    defend: { move: 'fireArrows', effect: { pushPm: 1_200 } },
  },
  91202: {
    name: '원거리 제압',
    field: { move: 'volley', effect: { foeLossPm: 1_400, ownLossPm: 500 } },
    attack: { move: 'tower', effect: { foeLossPm: 1_300, ownLossPm: 600 } },
    defend: { move: 'fireArrows', effect: { foeLossPm: 1_800, ownLossPm: 400 } },
  },
  1300: {
    name: '기병 돌파',
    field: { move: 'charge', effect: { pushPm: 2_400 } },
    attack: { move: 'rest', effect: { pushPm: 1_300 } },
    defend: { move: 'sortie', effect: { pushPm: 1_100 } },
  },
  1301: {
    name: '백마 돌진',
    field: { move: 'charge', effect: { foeMorale: -20 } },
    attack: { move: 'rest', effect: { foeMorale: -10 } },
    defend: { move: 'sortie', effect: { foeMorale: -3 } },
  },
  1302: {
    name: '중갑 돌진',
    field: { move: 'charge', effect: { ownLossPm: 600 } },
    attack: { move: 'rest', effect: { ownMorale: 8, healBp: 400 } },
    defend: { move: 'sortie', effect: { ownLossPm: 900 } },
  },
  1303: {
    name: '질풍 돌격',
    field: { move: 'charge', effect: { foeLossPm: 1_600, pushPm: 2_500, lostOwnPm: 1_300 } },
    attack: { move: 'rest', effect: { pushPm: 1_300, lostOwnPm: 1_300 } },
    defend: { move: 'sortie', effect: { pushPm: 1_100, lostOwnPm: 1_300 } },
  },
  1304: {
    name: '철갑 방진',
    field: { move: 'phalanx', effect: { foeLossPm: 1_500, lostOwnPm: 400 } },
    attack: { move: 'rest', effect: { ownMorale: 8, healBp: 400 } },
    defend: { move: 'sortie', effect: { lostOwnPm: 900 } },
  },
  1305: {
    name: '사냥 몰이',
    field: { move: 'detour', effect: { foeLossPm: 2_500 } },
    attack: { move: 'rest', effect: { foeMorale: -10 } },
    defend: { move: 'sortie', effect: { foeLossPm: 1_100 } },
  },
  1306: {
    name: '맹수 풀기',
    field: { move: 'charge', effect: { foeMorale: -20 } },
    attack: { move: 'rest', effect: { foeMorale: -10 } },
    defend: { move: 'sortie', effect: { foeMorale: -3 } },
  },
  1307: {
    name: '호표 추격',
    field: { move: 'detour', effect: { foeLossPm: 2_000, pushPm: 2_400 } },
    attack: { move: 'rest', effect: { pushPm: 1_200, foeMorale: -3 } },
    defend: { move: 'sortie', effect: { foeLossPm: 1_100, pushPm: 1_100 } },
  },
  1310: {
    name: '초원 돌격',
    field: { move: 'charge', effect: { foeLossPm: 2_000 } },
    attack: { move: 'rest', effect: { foeMorale: -10 } },
    defend: { move: 'sortie', effect: { foeLossPm: 1_100 } },
  },
  91300: {
    name: '산길 기습',
    field: { move: 'detour', effect: { foeLossPm: 1_600, tieWins: true } },
    attack: { move: 'rest', effect: { ownMorale: 10 } },
    defend: { move: 'sortie', effect: { foeMorale: -3 } },
  },
  91301: {
    name: '멧돼지 돌진',
    field: { move: 'charge', effect: { foeLossPm: 1_600, pushPm: 2_500, lostOwnPm: 1_300 } },
    attack: { move: 'ram', effect: { pushPm: 1_100, lostOwnPm: 1_300 } },
    defend: { move: 'sortie', effect: { pushPm: 1_100, lostOwnPm: 1_300 } },
  },
  91302: {
    name: '코끼리 행진',
    field: { move: 'charge', effect: { pushPm: 1_800, foeMorale: -20 } },
    attack: { move: 'ram', effect: { pushPm: 1_100, foeMorale: -3 } },
    defend: { move: 'sortie', effect: { pushPm: 1_100, foeMorale: -3 } },
  },
  1400: {
    name: '창 세우기',
    field: { move: 'phalanx', effect: { foeLossPm: 2_500 } },
    attack: { move: 'ladder', effect: { foeLossPm: 1_400 } },
    defend: { move: 'innerWall', effect: { foeLossPm: 1_600, foeMorale: -10 } },
  },
  1401: {
    name: '긴 창 찌르기',
    field: { move: 'phalanx', effect: { foeLossPm: 2_500 } },
    attack: { move: 'ladder', effect: { foeLossPm: 1_400 } },
    defend: { move: 'millstone', effect: { foeLossPm: 2_000, foeMorale: -17 } },
  },
  1402: {
    name: '적진 함락',
    field: { move: 'charge', effect: { pushPm: 2_500 } },
    attack: { move: 'ram', effect: { pushPm: 1_100 } },
    defend: { move: 'sortie', effect: { pushPm: 1_100 } },
  },
  1403: {
    name: '대극 호위',
    field: { move: 'phalanx', effect: { ownLossPm: 400 } },
    attack: { move: 'ladder', effect: { ownLossPm: 600 } },
    defend: { move: 'innerWall', effect: { foeLossPm: 1_800, ownLossPm: 400 } },
  },
  91102: {
    name: '극 휘두르기',
    field: { move: 'charge', effect: { foeLossPm: 2_000 } },
    attack: { move: 'ladder', effect: { foeLossPm: 1_200 } },
    defend: { move: 'sortie', effect: { foeLossPm: 1_100 } },
  },
  1500: {
    name: '망루 사격',
    field: { move: 'volley', effect: { foeLossPm: 2_000 } },
    attack: { move: 'tower', effect: { foeLossPm: 1_600 } },
    defend: { move: 'fireArrows', effect: { foeLossPm: 1_600, foeMorale: -10 } },
  },
  1501: {
    name: '성문 부수기',
    field: { move: 'phalanx', effect: { foeLossPm: 1_600, pushPm: 2_400 } },
    attack: { move: 'ram', effect: { pushPm: 1_100 } },
    defend: { move: 'millstone', effect: { pushPm: 1_500 } },
  },
  1502: {
    name: '돌벼락',
    field: { move: 'volley', effect: { foeLossPm: 1_600, pushPm: 2_500 } },
    attack: { move: 'ram', effect: { pushPm: 1_100 } },
    defend: { move: 'millstone', effect: { pushPm: 1_500 } },
  },
  1503: {
    name: '군량 보급',
    field: { move: 'phalanx', effect: { ownMorale: 8, healBp: 300 } },
    attack: { move: 'rest', effect: { ownMorale: 8, healBp: 300 } },
    defend: { move: 'innerWall', effect: { ownMorale: 8, healBp: 300 } },
  },
  91500: {
    name: '불수레 돌진',
    field: { move: 'charge', effect: { foeMorale: -20 } },
    attack: { move: 'ram', effect: { foeMorale: -8 } },
    defend: { move: 'fireArrows', effect: { foeMorale: -14 } },
  },
};
/** 대장의 전투 특기마다 하나 */
export const TALENT_SIGNATURES: Readonly<Record<string, Signature>> = {
  격노: {
    name: '분노 폭발',
    field: { move: 'charge', effect: { foeLossPm: 1_600, lostOwnPm: 500 } },
    attack: { move: 'ladder', effect: { foeLossPm: 1_600, lostOwnPm: 500 } },
    defend: { move: 'sortie', effect: { foeLossPm: 1_100, lostOwnPm: 900 } },
  },
  견고: {
    name: '철통 수비',
    field: { move: 'phalanx', effect: { foeLossPm: 1_800, ownLossPm: 400 } },
    attack: { move: 'ladder', effect: { foeLossPm: 1_300, ownLossPm: 400 } },
    defend: { move: 'innerWall', effect: { foeLossPm: 2_500, ownLossPm: 400 } },
  },
  공성: {
    name: '성벽 부수기',
    field: { move: 'charge', effect: { foeLossPm: 1_600, pushPm: 2_500 } },
    attack: { move: 'ram', effect: { pushPm: 1_200 } },
    defend: { move: 'millstone', effect: { pushPm: 1_700 } },
  },
  궁병: {
    name: '화살비',
    field: { move: 'volley', effect: { foeLossPm: 2_500 } },
    attack: { move: 'tower', effect: { foeLossPm: 1_700 } },
    defend: { move: 'fireArrows', effect: { foeLossPm: 2_000, foeMorale: -17 } },
  },
  기병: {
    name: '기마 돌격',
    field: { move: 'charge', effect: { foeLossPm: 1_600, pushPm: 2_400 } },
    attack: { move: 'rest', effect: { pushPm: 1_400 } },
    defend: { move: 'sortie', effect: { pushPm: 1_100 } },
  },
  보병: {
    name: '방패 전진',
    field: { move: 'phalanx', effect: { ownLossPm: 400, pushPm: 1_700 } },
    attack: { move: 'ladder', effect: { ownLossPm: 800, pushPm: 1_100 } },
    defend: { move: 'innerWall', effect: { ownLossPm: 500, pushPm: 1_400 } },
  },
  창극: {
    name: '창의 벽',
    field: { move: 'phalanx', effect: { foeLossPm: 1_800, lostOwnPm: 400 } },
    attack: { move: 'ladder', effect: { foeLossPm: 1_800, lostOwnPm: 400 } },
    defend: { move: 'innerWall', effect: { foeLossPm: 2_500, lostOwnPm: 400 } },
  },
  돌격: {
    name: '전군 돌격',
    field: { move: 'charge', effect: { foeLossPm: 2_000, pushPm: 2_500, lostOwnPm: 1_300 } },
    attack: { move: 'ladder', effect: { pushPm: 1_200, lostOwnPm: 1_300 } },
    defend: { move: 'sortie', effect: { pushPm: 1_100, lostOwnPm: 1_300 } },
  },
  무쌍: {
    name: '일당백',
    field: { move: 'charge', effect: { foeLossPm: 1_800, foeMorale: -17 } },
    attack: { move: 'ladder', effect: { foeLossPm: 1_400, foeMorale: -8 } },
    defend: { move: 'sortie', effect: { foeLossPm: 1_100, foeMorale: -3 } },
  },
  반계: {
    name: '계책 되치기',
    field: { move: 'feint', effect: { foeLossPm: 2_400, lostFoePm: 2_500 } },
    attack: { move: 'tunnel', effect: { foeLossPm: 2_100, lostFoePm: 2_500 } },
    defend: { move: 'counterTunnel', effect: { foeLossPm: 1_800, lostFoePm: 2_500 } },
  },
  신산: {
    name: '신묘한 계책',
    field: { move: 'feint', effect: { foeLossPm: 2_200, tieWins: true } },
    attack: { move: 'tunnel', effect: { foeLossPm: 1_200, tieWins: true } },
    defend: { move: 'counterTunnel', effect: { foeLossPm: 2_000, foeMorale: -20, tieWins: true } },
  },
  신중: {
    name: '신중한 포진',
    field: { move: 'phalanx', effect: { foeLossPm: 1_800, lostOwnPm: 400 } },
    attack: { move: 'rest', effect: { ownMorale: 10, healBp: 500 } },
    defend: { move: 'counterTunnel', effect: { foeLossPm: 2_500, lostOwnPm: 400 } },
  },
  위압: {
    name: '위풍당당',
    field: { move: 'phalanx', effect: { foeLossPm: 1_600, foeMorale: -20 } },
    attack: { move: 'ram', effect: { foeMorale: -12 } },
    defend: { move: 'sortie', effect: { foeMorale: -3 } },
  },
  의술: {
    name: '부상병 치료',
    field: { move: 'phalanx', effect: { healBp: 700 } },
    attack: { move: 'rest', effect: { ownMorale: 10, healBp: 700 } },
    defend: { move: 'innerWall', effect: { ownMorale: 8, healBp: 500 } },
  },
  저격: {
    name: '적장 저격',
    field: { move: 'volley', effect: { foeLossPm: 2_000, foeMorale: -20, woundPercent: 80 } },
    attack: { move: 'tower', effect: { foeMorale: -13, woundPercent: 80 } },
    defend: { move: 'fireArrows', effect: { foeMorale: -20, woundPercent: 80 } },
  },
  집중: {
    name: '집중 공격',
    field: { move: 'volley', effect: { foeLossPm: 2_500 } },
    attack: { move: 'tunnel', effect: { foeLossPm: 2_300 } },
    defend: { move: 'fireArrows', effect: { foeLossPm: 2_300, foeMorale: -13 } },
  },
  징병: {
    name: '예비대 투입',
    field: { move: 'phalanx', effect: { ownMorale: 7, healBp: 700 } },
    attack: { move: 'rest', effect: { ownMorale: 9, healBp: 900 } },
    defend: { move: 'sortie', effect: { ownMorale: 3, healBp: 100 } },
  },
  척사: {
    name: '이민족 토벌',
    field: { move: 'charge', effect: { regionalFoePm: 2_200 } },
    attack: { move: 'ladder', effect: { regionalFoePm: 1_200 } },
    defend: { move: 'sortie', effect: { regionalFoePm: 1_100 } },
  },
  필살: {
    name: '필살의 일격',
    field: { move: 'charge', effect: { foeLossPm: 2_000 } },
    attack: { move: 'ram', effect: { foeLossPm: 2_500 } },
    defend: { move: 'sortie', effect: { foeLossPm: 1_100 } },
  },
  환술: {
    name: '환영 군대',
    field: { move: 'feint', effect: { foeLossPm: 1_600, foeMorale: -20 } },
    attack: { move: 'tunnel', effect: { foeMorale: -12 } },
    defend: { move: 'counterTunnel', effect: { foeLossPm: 1_600, foeMorale: -20 } },
  },
  // 더한 특기의 전법이다. 균형을 이미 잰 전법과 같은 수치를 쓴다.
  연격: {
    name: '연속 타격',
    field: { move: 'charge', effect: { foeLossPm: 2_000 } },
    attack: { move: 'ladder', effect: { foeLossPm: 1_400 } },
    defend: { move: 'sortie', effect: { foeLossPm: 1_100 } },
  },
  수성: {
    name: '굳게 지키기',
    field: { move: 'phalanx', effect: { foeLossPm: 1_800, lostOwnPm: 400 } },
    attack: { move: 'ladder', effect: { foeLossPm: 1_800, lostOwnPm: 400 } },
    defend: { move: 'innerWall', effect: { foeLossPm: 2_500, lostOwnPm: 400 } },
  },
  유격: {
    name: '치고 빠지기',
    field: { move: 'detour', effect: { foeLossPm: 2_500 } },
    attack: { move: 'ladder', effect: { foeLossPm: 1_400 } },
    defend: { move: 'sortie', effect: { foeLossPm: 1_100 } },
  },
  명철: {
    name: '속셈 꿰뚫기',
    field: { move: 'feint', effect: { foeLossPm: 2_500 } },
    attack: { move: 'tunnel', effect: { foeLossPm: 2_000 } },
    defend: { move: 'counterTunnel', effect: { foeLossPm: 2_000, foeMorale: -17 } },
  },
  용맹: {
    name: '앞장서 베기',
    field: { move: 'charge', effect: { foeLossPm: 2_000 } },
    attack: { move: 'ram', effect: { foeLossPm: 2_500 } },
    defend: { move: 'sortie', effect: { foeLossPm: 1_100 } },
  },
  호신: {
    name: '호위 진형',
    field: { move: 'phalanx', effect: { ownMorale: 10, lostOwnPm: 500 } },
    attack: { move: 'ladder', effect: { ownMorale: 6, lostOwnPm: 700 } },
    defend: { move: 'innerWall', effect: { ownMorale: 10, lostOwnPm: 500 } },
  },
};

/** 특정한 땅이나 도시에서만 모집하는 병종. 병종 판 expanded의 모집 조건과 같다(tools/unitset/expanded.test.ts). */
export const REGIONAL_CREWS: ReadonlySet<number> = new Set([
  1101, 1102, 1103, 1104, 1105, 1106, 1110, 1111, 1112, 1113, 1201, 1202, 1203, 1204, 1210, 1301, 1302, 1303, 1304,
  1305, 1306, 1307, 1310, 1401, 1402, 1403, 1502, 1503,
]);

export const SIGNATURE_SLOTS = ['corps', 'talent'] as const satisfies readonly SignatureSlot[];
export function signatureOf(army: Pick<ClashArmy, 'crewTypeId' | 'specialty'>, slot: SignatureSlot): Signature | null {
  if (slot === 'corps') return army.crewTypeId === null ? null : (CORPS_SIGNATURES[army.crewTypeId] ?? null);
  return army.specialty === null ? null : (TALENT_SIGNATURES[army.specialty] ?? null);
}
export const useOf = (signature: Signature, mode: ClashMode, side: ClashSide): SignatureUse<ClashMove> =>
  signature[mode === 'field' ? 'field' : side];

const percent = (pm: number) => Math.round(Math.abs(pm - 1_000) / 10);
/** 두 배부터는 백분율보다 몇 배인지가 읽기 쉽다. */
const times = (pm: number) => (pm >= 2_000 ? `${pm / 1_000}배` : null);
/** 화면에 쓰는 효과 문장. 표의 수치에서 만든다. */
export function effectText(effect: SignatureEffect, mode: ClashMode, side: ClashSide): string {
  const loss = (who: string, pm: number) =>
    times(pm) ? `${who} ${times(pm)}가 된다` : `${who} ${percent(pm)}% ${pm > 1_000 ? '는다' : '준다'}`;
  const push = (pm: number) => {
    if (mode === 'field') return times(pm) ? `전선을 ${times(pm)}로 민다` : `전선을 ${percent(pm)}% 더 민다`;
    return side === 'attack'
      ? `성벽을 ${percent(pm)}% 더 허문다`
      : `성벽이 ${percent(Math.round(1_000_000 / pm))}% 덜 무너진다`;
  };
  const e = effect;
  // 성벽 위의 수비는 막지 못해도 절반이 듣는다. 져도 그대로 듣는 효과만 있으면 적지 않는다.
  const halved = mode === 'siege' && side === 'defend' && (e.foeLossPm ?? e.pushPm ?? e.foeMorale ?? e.ownMorale);
  return [
    e.foeLossPm && loss('적 손실이', e.foeLossPm),
    e.regionalFoePm && loss('적의 주력이 지역 병종이면 적 손실이', e.regionalFoePm),
    e.ownLossPm && loss('우리 손실이', e.ownLossPm),
    e.pushPm && push(e.pushPm),
    e.foeMorale && `적 사기를 ${-e.foeMorale} 더 꺾는다`,
    e.ownMorale && `우리 사기가 ${e.ownMorale} 오른다`,
    e.healBp && `병력 ${e.healBp / 100}%를 되찾는다`,
    e.tieWins && '비기면 이긴다',
    e.lostOwnPm && loss(e.lostOwnPm > 1_000 ? '지면 우리 손실이' : '져도 우리 손실이', e.lostOwnPm),
    e.lostFoePm && loss('져도 적 손실이', e.lostFoePm),
    e.woundPercent && '앞장선 적 부장을 다치게 하기 쉽다',
    halved && '막지 못해도 절반은 듣는다',
    e.except && '화공에는 듣지 않는다',
  ]
    .filter((row) => typeof row === 'string')
    .join(', ');
}
