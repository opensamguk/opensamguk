import { CITY_UPGRADE_RULES } from '../cityUpgrade/upgrade';
import { BASIC_GENERAL_RULES } from '../basicCommands/general';
import { CAPITAL_RULES } from './capital';
import { developmentCostText, DEVELOPMENT_FACTORS } from './developmentCost';
import { BALANCE } from '../balance';
import { JOIN_OPENING } from '../personnel/joining';
import { nationResearchSpecs } from '../nationResearch/commands';
import { DOMESTIC_SPECS } from './domestic/investment';

interface PlayerDoc {
  summary: string;
  requires: readonly string[];
  /** 정해진 턴 수. 인자에 따라 달라지면 null, 적지 않으면 한 턴이다. */
  turns?: number | null;
  cost: string | null;
}

const ownCity = '보급이 이어진 자국 도시';
const authorized = '국가 예턴에서 그 명령을 쓸 권한';
const recruit = [ownCity, '모집할 수 있는 병종과 충분한 인구', '지휘 병력 상한 이내'];
const recruitCost = '모집 인원과 병종에 따른 금, 모집 인원만큼의 도시 인구';
// 원장이 있는 월드에서만 걸린다.
const joinWait = '하야하거나 나라를 해산했다면 그 뒤 12턴';
const twoTurns = '연속해서 두 번 실행(다른 명령이 성공하면 처음부터)';
const joinOpening = `시작 뒤 ${JOIN_OPENING.years}년 동안은 사람이 맡은 장수가 ${JOIN_OPENING.members}명 미만인 국가`;
const founding = [joinWait, '시작 뒤 3년 안', '건국 보호 기간이 끝난 뒤'];
const stratagem = ['계략을 쓸 수 있는 월드', ownCity, '불가침 중이 아닌 다른 국가의 도시'];
const strategyCost = '실행한 뒤 9개월 동안 국가 전략 금지, 같은 전략은 더 오래 금지';
const development = (factor: number) => `금 ${developmentCostText(factor)}`;
const developmentBoth = (factor: number) => `금과 쌀 각각 ${developmentCostText(factor)}`;
const stratagemCost = developmentBoth(DEVELOPMENT_FACTORS.stratagem);
const domesticSummary: Readonly<Record<string, string>> = {
  farm: '도시의 농업을 높입니다.',
  commerce: '도시의 상업을 높입니다.',
  security: '도시의 치안을 높입니다.',
  settle: '도시의 인구를 늘립니다.',
  goodwill: '도시의 민심을 높입니다.',
  defence: '도시의 수비를 강화합니다.',
  wall: '도시의 성벽을 보수합니다.',
  research: '국가의 기술을 높입니다.',
};

// 화면 설명은 명령 키에 붙인다. 카탈로그가 등록부와 설명의 누락·잔여를 함께 검사한다.
export const commandPlayerDocs: Readonly<Record<string, PlayerDoc>> = {
  nation_expand: {
    summary: '자국 도시를 한 등급 증축합니다.',
    requires: ['수뇌', ownCity, '경 미만 도시', '같은 도시와 명령으로 국가 예턴 다섯 칸 연속 예약'],
    cost: `실행할 때 국고 금 ${CITY_UPGRADE_RULES.extraCost}에 개발비의 ${DEVELOPMENT_FACTORS.cityUpgrade}배를 더한 값, 도시 수치는 그대로`,
  },
  nation_shrink: {
    summary: '증축한 도시를 한 등급 감축합니다. 지도의 원래 규모보다 작게는 줄이지 못합니다.',
    requires: ['수뇌', ownCity, '지도의 원래 규모보다 큰 도시', '같은 도시와 명령으로 국가 예턴 다섯 칸 연속 예약'],
    cost: `실행할 때 국고 금 ${CITY_UPGRADE_RULES.extraRefund}에 개발비의 ${DEVELOPMENT_FACTORS.cityUpgrade}배를 더해 돌려받음, 사라지는 칸의 건물과 공사는 환급 없이 철거`,
  },
  forced_march: {
    summary:
      '3칸 안의 도시로 한 번에 갑니다. 함께 가는 부곡의 훈련과 사기가 5씩 떨어져 20까지 내려갑니다. 방랑 군주가 쓰면 소속 장수가 함께 갑니다.',
    requires: ['공백지, 자국 도시, 통행을 허락받은 도시만 지나 3칸 안에 닿는 도시'],
    cost: development(DEVELOPMENT_FACTORS.march),
  },
  procure: {
    summary:
      '금이나 쌀을 구해 국고에 넣습니다. 무엇을 구할지는 실행할 때 정해집니다. 싸움이 가까운 전선 도시에서는 덜 거둡니다.',
    requires: ['방랑 중이 아닌 국가 소속', ownCity],
    cost: null,
  },
  scout_talent: {
    summary: '숨은 인재를 찾습니다. 찾은 장수는 아무 도시에서나 재야로 나타납니다.',
    requires: ['판에 새 장수를 둘 자리'],
    cost: development(DEVELOPMENT_FACTORS.scout),
  },
  gift: {
    summary: `같은 국가의 장수에게 금이나 쌀을 ${BASIC_GENERAL_RULES.giftUnit} 단위로 줍니다. 한 번에 ${BASIC_GENERAL_RULES.giftMaximum}까지, 가진 만큼만 줄 수 있습니다.`,
    requires: [
      ownCity,
      '자신이 아닌 같은 국가 장수',
      `쌀을 줄 때는 쌀 ${BASIC_GENERAL_RULES.giftRiceFloor} 이상이 있어야 하고 그만큼은 남깁니다.`,
    ],
    cost: '준 만큼의 금 또는 쌀',
  },
  join_general: {
    summary: '고른 장수가 속한 국가에 임관하고 그 장수가 있는 도시로 갑니다.',
    requires: ['재야 장수', '국가에 소속된 장수', joinWait, joinOpening],
    cost: null,
  },
  retire: {
    summary: '은퇴하고 스무 살 자손으로 이어 갑니다. 능력치는 85%만 남고 경험과 공헌과 숙련은 절반이 됩니다.',
    requires: [`나이 ${BASIC_GENERAL_RULES.retireAge}세 이상`, twoTurns],
    cost: null,
  },
  reset_domestic_trait: {
    summary: '내정 특기를 비우고 다음 해부터 새 특기를 기다립니다.',
    requires: ['내정 특기', twoTurns, `지난 초기화 뒤 ${BASIC_GENERAL_RULES.traitResetMonths - 1}개월`],
    cost: null,
  },
  reset_war_trait: {
    summary: '전투 특기를 비우고 다음 해부터 새 특기를 기다립니다.',
    requires: ['전투 특기', twoTurns, `지난 초기화 뒤 ${BASIC_GENERAL_RULES.traitResetMonths - 1}개월`],
    cost: null,
  },
  drill: {
    summary: '직접 지휘하는 부곡으로 병종 숙련을 쌓습니다.',
    requires: ['국가 소속', `훈련과 사기가 ${BASIC_GENERAL_RULES.drillMinimum} 이상인 부곡`],
    cost: developmentBoth(DEVELOPMENT_FACTORS.drill),
  },
  travel: {
    summary: '세상을 둘러보며 경험을 쌓습니다. 금과 쌀을 얻거나 잃고 다칠 수도 있습니다.',
    requires: [],
    cost: null,
  },
  nation_desperate: {
    summary: '국가의 모든 부곡 훈련과 사기를 100까지 올립니다.',
    requires: ['수뇌', '자국 도시', '교전 중', '국가 예턴 세 칸 연속 예약'],
    cost: strategyCost,
  },
  nation_flood: {
    summary: '교전국 도시의 수비와 성벽을 지금의 20%로 줄입니다.',
    requires: ['수뇌', '자국 도시', '교전국의 도시', '국가 예턴 세 칸 연속 예약'],
    cost: strategyCost,
  },
  nation_false_report: {
    summary: '상대 도시에 있는 장수들을 그 국가의 다른 도시로 흩어 놓습니다.',
    requires: ['수뇌', '자국 도시', '선포 중이거나 교전 중인 국가의 도시', '국가 예턴 두 칸 연속 예약'],
    cost: strategyCost,
  },
  nation_volunteers: {
    summary: '스무 살 장수를 새로 모아 지금 있는 도시에 둡니다.',
    requires: ['수뇌', '자국 도시', '시작 뒤 3년', '국가 예턴 세 칸 연속 예약'],
    cost: strategyCost,
  },
  nation_tit_for_tat: {
    summary: '상대가 고른 전략을 60개월 동안 더 못 쓰게 묶습니다. 우리도 그 전략을 한동안 못 씁니다.',
    requires: [
      '수뇌',
      '자국 도시',
      '선포 중이거나 교전 중인 국가',
      '우리가 지금 쓸 수 있는 전략',
      '국가 예턴 두 칸 연속 예약',
    ],
    cost: '실행한 뒤 고른 전략은 72개월 이상, 피장파장은 7개월 금지',
  },
  nation_scorch: {
    summary: '자기 도시를 버려 공백지로 만들고 금과 쌀을 거둡니다.',
    requires: [
      '수뇌',
      ownCity,
      '수도가 아니고 보급이 이어진 대상 도시',
      '평시',
      '외교 제한이 없음',
      '국가 예턴 세 칸 연속 예약',
    ],
    cost: '수뇌 경험 10%, 24개월 동안 외교 제한(원조와 초토화 금지)',
  },
  nation_rename: {
    summary: '국호를 바꿉니다. 황제국이 한 번만 할 수 있습니다.',
    requires: ['수뇌', ownCity, '군주가 황제인 국가', '다른 국가가 쓰지 않는 전각 9자 이하의 이름'],
    cost: null,
  },
  nation_flag: {
    summary: '국기 색을 33색 가운데 하나로 바꿉니다. 건국한 뒤 한 번, 황제국이 된 뒤 한 번 할 수 있습니다.',
    requires: ['수뇌', ownCity, '새로 건국한 국가이거나 군주가 황제인 국가'],
    cost: null,
  },
  build: {
    summary: '빈 자리에 건물을 짓습니다.',
    requires: [ownCity, '건물에 맞는 자리, 등급, 지형'],
    cost: '건물표의 금과 도시 목재, 월 정산 1~2회',
  },
  demolish: {
    summary: '건물이나 진행 중인 공사를 철거합니다.',
    requires: [ownCity, '고른 자리에 있는 건물이나 공사'],
    cost: '자원 환급 없음',
  },
  ...Object.fromEntries(
    DOMESTIC_SPECS.map((spec) => {
      const summary = domesticSummary[spec.key];
      if (!summary) throw new Error(`내정 명령 도움말이 없습니다: ${spec.key}`);
      const construction = spec.field === 'defence' || spec.field === 'wall';
      return [
        spec.key,
        {
          summary,
          requires: [ownCity, '수치가 최대치 미만', ...(construction ? [] : ['도시에서 실행'])],
          cost: `${development(spec.costFactor ?? 1)}${construction ? ', 물류 월드에서는 건설 자원 추가' : ''}`,
        },
      ];
    }),
  ),
  nation_troop_expel: {
    summary: '자국 장수에게 부대를 떠나라고 지시합니다.',
    requires: ['국가 수뇌 이상', '부대장이 아닌 다른 부대원'],
    cost: null,
  },
  troop_gather: {
    summary: '부대원을 부대장이 있는 도시로 불러 모읍니다.',
    requires: [ownCity, '부대원이 있는 부대장'],
    cost: null,
  },
  convert_proficiency: {
    summary: '병종 숙련의 40%를 빼고 그중 90%를 다른 계열로 옮깁니다.',
    requires: [ownCity, '숙련이 있는 병종과 숙련을 받을 다른 병종'],
    cost: developmentBoth(DEVELOPMENT_FACTORS.proficiency),
  },
  rest: { summary: '이번 장수 턴에 쉽니다.', requires: [], cost: null },
  recruit: {
    summary: '도시 수비병이나 고른 부곡의 병사를 모집합니다. 새 부곡으로도 모집할 수 있습니다.',
    requires: recruit,
    cost: recruitCost,
  },
  conscript: {
    summary: '민심이 떨어지는 대신 더 적은 금으로 병사를 모집합니다.',
    requires: recruit,
    cost: `${recruitCost}, 민심 감소`,
  },
  train: {
    summary: '병력의 훈련도를 높입니다.',
    requires: [ownCity, '훈련도가 아직 최대치가 아닌 병력'],
    cost: `금 ${BALANCE.DRILL_COST}`,
  },
  morale: {
    summary: '병력의 사기를 높입니다.',
    requires: [ownCity, '사기가 아직 최대치가 아닌 병력'],
    cost: `금 ${BALANCE.DRILL_COST}`,
  },
  move: {
    summary: '길이 이어진 도시로 장수가 이동합니다.',
    requires: ['길이 이어진 도시', '국가에 속한 장수는 자국 도시나 공백지로 이동'],
    cost: null,
  },
  return: {
    summary: '자국 수도로 돌아갑니다.',
    requires: ['국가 소속', '돌아갈 수도가 있고 지금 수도 밖에 있음'],
    cost: null,
  },
  return_border: {
    summary: '보급이 이어진 자국 도시 가운데 가장 가까운 곳으로 돌아갑니다.',
    requires: [
      '접경귀환 기능을 켠 월드',
      '방랑 중이 아닌 국가 소속',
      '자국 밖에 있고 3칸 안에 보급이 이어진 자국 도시가 있음',
    ],
    cost: null,
  },
  dismiss: {
    summary: '병력을 해산합니다. 소속 도시에서 해산하면 병사가 인구로 돌아갑니다.',
    requires: ['해산할 병력'],
    cost: null,
  },
  attack: {
    summary: '이웃한 거점으로 출병합니다. 싸워 이기면 그곳을 점령합니다.',
    requires: [ownCity, '출병할 병력과 사기', '보호 기간이 끝난 뒤', '공백지 또는 교전 중인 국가의 인접 거점'],
    cost: '전투 군량과 피해 병력',
  },
  join: {
    summary: '고른 국가에 임관하고 그 수도로 갑니다.',
    requires: ['재야 장수', joinWait, '임관할 수 있는 국가와 그 수도', joinOpening],
    cost: null,
  },
  join_random: {
    summary: '임관할 수 있는 국가 가운데 한 곳에 들어갑니다. 약한 나라일수록 잘 뽑힙니다. 전에 떠난 나라는 피합니다.',
    requires: ['재야 장수', joinWait, '임관할 수 있는 국가가 하나 이상', joinOpening],
    cost: null,
  },
  found: {
    summary:
      '거병한 방랑군의 이름, 색, 성향을 정하고 지금 있는 도시에 나라를 세웁니다. 그 도시가 수도가 됩니다. 경험과 공헌을 1,000씩 얻고 국기를 한 번 바꿀 수 있습니다.',
    requires: [
      '거병한 방랑군의 군주',
      '소속 장수 2명 이상',
      '주인 없는 소도시나 중도시',
      '아직 쓰이지 않은 나라 이름',
      '시작한 다음 달부터',
      ...founding,
    ],
    cost: null,
  },
  uprising: {
    summary:
      '자기 이름으로 방랑군을 일으켜 군주가 됩니다. 다른 장수가 임관해 2명이 모이면 빈 소도시나 중도시로 옮겨 건국합니다. 24개월 안에 건국하지 못하면 흩어집니다. 경험과 공헌을 100씩 얻습니다.',
    requires: ['재야 장수', ...founding],
    cost: null,
  },
  resign: {
    summary:
      '지금 국가에서 나와 재야가 됩니다. 12턴 동안 다시 임관하거나 건국할 수 없습니다. 금과 쌀은 1,000까지만 가지고 나옵니다. 전에 나라를 떠난 횟수마다 경험과 공헌이 10%씩 줄어듭니다.',
    requires: ['국가 소속'],
    cost: null,
  },
  invite: {
    summary:
      '재야 장수나 다른 나라 장수에게 우리 나라로 오라고 제안합니다. 상대가 수락하면 제안한 장수도 경험과 공헌을 얻습니다.',
    requires: ['보급이 이어진 자국 도시에 있음', '군주가 아닌 다른 소속의 장수'],
    cost: `금 (개발비 + 대상의 경험과 공헌 합 ÷ 1,000) × 10. 개발비 ${developmentCostText(1)}`,
  },
  accept_invite: {
    summary:
      '등용 제안을 수락하고 그 나라 수도로 갑니다. 다른 나라에 속해 있었다면 금과 쌀은 1,000까지만 지닙니다. 전에 나라를 떠난 횟수마다 경험과 공헌이 10%씩 줄어듭니다.',
    requires: ['군주가 아닌 장수', '수락할 수 있는 등용 제안'],
    cost: null,
  },
  heal: { summary: '장수의 부상을 회복합니다.', requires: ['부상 있음'], cost: `금 ${BALANCE.HEAL_COST}` },
  trade_rice: {
    summary: '개인 금으로 쌀을 사거나 개인 쌀을 팝니다.',
    requires: [ownCity, '거래할 금이나 쌀'],
    cost: '거래 수량만큼의 금 또는 쌀',
  },
  donate: {
    summary: '개인 자원을 국고에 넣어 공헌을 쌓습니다.',
    requires: ['국가 소속', '헌납할 자원'],
    cost: '헌납 수량만큼의 금 또는 쌀',
  },
  nation_rest: { summary: '이번 국가 예턴 칸에서 쉽니다.', requires: [authorized], cost: null },
  nation_reward: {
    summary: '국고의 금이나 쌀을 자국 장수에게 줍니다.',
    requires: [authorized, '국고에 줄 자원이 있음'],
    cost: '국고에서 지급할 금 또는 쌀',
  },
  nation_seize: {
    summary: '자국 장수의 금이나 쌀을 걷어 국고에 넣습니다.',
    requires: [authorized, '대상 장수에게 걷을 자원이 있음'],
    cost: '대상 장수에게서 걷을 금 또는 쌀',
  },
  nation_assign: {
    summary: '자국 장수를 자국 도시로 발령합니다.',
    requires: [authorized, '자국 장수와 자국 도시'],
    cost: null,
  },
  nation_capital: {
    summary: '수도를 자국의 다른 도시로 옮깁니다. 지금 수도에서 멀수록 준비가 오래 걸립니다.',
    requires: [
      authorized,
      '보급이 이어진 자국 도시에 있음',
      '수도에서 자국 도시로 이어진 도시',
      `국고에 금은 개발비의 ${DEVELOPMENT_FACTORS.capital}배를 거리마다 두 배로 늘린 값, 쌀은 그 값에 ${CAPITAL_RULES.reserveRice}을 더한 값 이상`,
    ],
    cost: '없음, 국고의 금과 쌀은 있기만 하면 되고 쓰지 않습니다',
    turns: null,
  },
  nation_declare: {
    summary: '중립 국가에 선전포고합니다.',
    requires: [authorized, '보호 기간이 끝난 뒤', '중립인 다른 국가'],
    cost: null,
  },
  nation_peace: {
    summary: '교전 중인 국가에 종전을 제안합니다.',
    requires: [authorized, '교전 중인 다른 국가'],
    cost: null,
  },
  nation_pact: { summary: '중립 국가에 불가침을 제안합니다.', requires: [authorized, '중립인 다른 국가'], cost: null },
  nation_break_pact: {
    summary: '불가침 중인 국가에 협정 파기를 제안합니다.',
    requires: [authorized, '불가침 중인 다른 국가'],
    cost: null,
  },
  nation_aid: {
    summary: '국고의 금이나 쌀을 다른 나라에 원조하겠다고 제안합니다.',
    requires: [
      authorized,
      '교전 또는 선전포고 중이 아닌 다른 국가',
      '두 국가 모두 외교 제한이 없음',
      '원조할 국고 자원',
    ],
    cost: '국고에서 보내는 금 또는 쌀, 받아들여지면 12개월 동안 외교 제한',
  },
  trade: {
    summary: '이웃 도시와 교역해 국고의 금과 쌀을 늘리고 우리 도시의 상업과 농업을 높입니다.',
    requires: ['조약 교역 기능을 켠 월드', '자국 도시', '교전 중이 아닌 상대의 도시와 유효한 교역 조약'],
    cost: null,
  },
  spy: {
    summary: '도시 한 곳의 정보를 얻습니다. 가까운 도시일수록 더 자세히 알아냅니다.',
    requires: ['첩보 기능을 켠 월드', '국가 소속', '자국 밖의 도시'],
    cost: developmentBoth(DEVELOPMENT_FACTORS.spy),
  },
  equipment_trade: {
    summary: '장비를 사서 착용하거나 고른 칸의 장비를 팝니다.',
    requires: [
      '장비와 물류 기능을 켠 월드',
      ownCity,
      '살 때는 장비마다 정해진 치안과 재료, 팔 때는 그 칸에 착용한 장비',
    ],
    cost: '장비를 살 금과 도시 재료',
  },
  abdicate: {
    summary: '같은 국가의 다른 장수에게 군주 자리를 넘깁니다.',
    requires: ['국가 변천 기능을 켠 월드', '군주', '이미 등장한 같은 국가 장수'],
    cost: null,
  },
  wander: {
    summary: '가진 도시를 버리고 소속 장수들과 방랑을 떠납니다.',
    requires: ['국가 변천 기능을 켠 월드', '군주', '보호 기간이 끝나고 전쟁이나 선포가 없는 국가'],
    cost: '보유 도시',
  },
  resettle: {
    summary: '방랑을 끝내고 지금 있는 도시를 새 수도로 삼습니다.',
    requires: ['국가 변천 기능을 켠 월드', '방랑 국가의 군주', '소속 장수 두 명 이상', '주인 없는 소도시나 중도시'],
    cost: null,
  },
  disband: {
    summary: '방랑 국가를 해산하고 소속 장수를 재야로 돌려보냅니다.',
    requires: ['국가 변천 기능을 켠 월드', '방랑 국가의 군주', '월드 시작 다음 달부터'],
    cost: null,
  },
  nation_mobilize: {
    summary: '자국 도시의 수비와 성벽을 최대치의 80%까지 복구합니다.',
    requires: ['국가 전략 기능을 켠 월드', '군주, 참모, 수뇌', '다시 쓸 수 있게 된 전략'],
    cost: null,
  },
  nation_rivalry: {
    summary: '적국과의 관계를 선전포고 상태로 두고 교전 시작을 한 달 늦춥니다.',
    requires: [
      '국가 전략 기능을 켠 월드',
      '군주 또는 참모',
      '선전포고 중이거나 교전 중인 상대',
      '다시 쓸 수 있게 된 전략',
    ],
    cost: null,
  },
  nation_raid: {
    summary: '선전포고 뒤의 대기 기간을 끝냅니다. 시작 뒤의 전쟁 보호 기간이 끝나는 때보다 앞당기지는 못합니다.',
    requires: [
      '국가 전략 기능을 켠 월드',
      '군주 또는 참모',
      '선전포고 기간이 한 달 이상 남은 상대',
      '한 달 이상 앞당길 수 있는 때',
      '다시 쓸 수 있게 된 전략',
    ],
    cost: null,
  },

  nation_city_allocate: {
    summary: '도시 수비병을 같은 병종의 기존 부곡에 넣거나 고른 장수에게 새 부곡으로 맡깁니다.',
    requires: [
      '도시 자원 기능을 켠 월드',
      '군주, 참모, 수뇌',
      '부곡 주인과 지휘관이 그 도시에 모여 있음',
      '도시 병력과 지휘 한도',
    ],
    cost: '배속한 만큼의 도시 수비병',
  },
  ...Object.fromEntries(
    nationResearchSpecs.map(({ key, name, turns, cost }) => [
      key,
      {
        summary: `${name}를 마치면 국가에서 특수 병종을 쓸 수 있습니다.`,
        requires: [
          '특수 병종 연구 기능을 켠 월드',
          '자국 도시에 있는 군주, 참모, 수뇌',
          '아직 마치지 않은 연구',
          `준비까지 합쳐 ${turns}턴`,
        ],
        cost: `국고 금 ${cost}, 쌀 ${cost}`,
      },
    ]),
  ),
  fire_attack: { summary: '화계로 상대 도시의 시설에 피해를 줍니다.', requires: stratagem, cost: stratagemCost },
  sabotage: { summary: '상대 도시의 수비 시설을 부숩니다.', requires: stratagem, cost: stratagemCost },
  incite: { summary: '상대 도시의 주민을 선동해 민심을 떨어뜨립니다.', requires: stratagem, cost: stratagemCost },
  plunder: {
    summary: '상대 도시를 거쳐 그 나라 국고의 금과 쌀을 빼앗습니다.',
    requires: stratagem,
    cost: stratagemCost,
  },
};
