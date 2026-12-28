// 토너먼트, 베팅, 경매 화면이 읽는 응답 형이다(INT-32). 흐름과 수치는 devsam core2026을 따른다.
// 서버 라우터가 이 형으로 답하고 화면은 값을 다시 계산하지 않는다.
// 때는 모두 게임 tick이다. 한 턴은 10,000 tick이고 원작의 "경기당 N초"는 한 턴의 60분의 1이다.

export const CONTEST_EVENTS = ['total', 'leadership', 'strength', 'intel'] as const;
export type ContestEvent = (typeof CONTEST_EVENTS)[number];
export const CONTEST_EVENT_NAMES: Record<ContestEvent, string> = {
  total: '전력전',
  leadership: '통솔전',
  strength: '일기토',
  intel: '설전',
};
/** 표의 능력치 칸 이름이다. 전력전은 세 능력치의 합이다. */
export const CONTEST_STAT_NAMES: Record<ContestEvent, string> = {
  total: '종합',
  leadership: '통솔',
  strength: '무력',
  intel: '지력',
};

/** at은 실제로 그때가 될 시각(ISO)이다. 월드가 멈췄거나 끝났거나 빠르게 돌리는 중이면 null이다. */
export type ContestTime = { tick: number; year: number; month: number; at: string | null };
export type ContestResource = 'gold' | 'rice';
/** portraitId가 null이면 실루엣이다. 무명장수는 id가 음수다. */
export type ContestPerson = { id: number; name: string; portraitId: number | null };
export type ContestNation = { id: number; name: string; color: string };
/** 버튼을 막을 때는 reason을 그대로 보여 준다. */
export type ContestAllowed = { ok: true } | { ok: false; code: string; reason: string };

/** 이 기능이 생기기 전에 만든 월드는 enabled가 false다. 화면은 안내 한 줄만 보인다. */
export type ContestDisabled = { enabled: false; worldId: string; reason: string };
export type ContestBase = {
  enabled: true;
  worldId: string;
  status: 'PREOPEN' | 'RUNNING' | 'PAUSED' | 'ENDED';
  now: ContestTime;
  /** 월 정산이 밀려 처리되는 동안 true다. 이때는 요청을 받지 않는다. */
  settling: boolean;
  /** 이 월드에 내 장수가 없으면 null이다. gold와 rice는 내 값이다. */
  me: { generalId: number; name: string; nationId: number | null; gold: number; rice: number } | null;
  /** 보냈지만 아직 처리되지 않은 내 요청이다. 화면마다 자기 종류만 받는다. */
  pending: ContestPending[];
};

export type ContestInputKind =
  | 'tournament.join'
  | 'tournament.auto'
  | 'tournament.bet'
  | 'betting.place'
  | 'auction.open'
  | 'auction.bid'
  | 'auction.unique'
  | 'tournament.start'
  | 'tournament.cancel';
/** targetId는 대회 번호, 내기 번호, 경매 번호다. 정해지지 않은 요청은 null이다. */
export type ContestPending = { requestId: string; kind: ContestInputKind; targetId: number | null };

/** 변경 요청의 응답이자 request 조회의 응답이다. 엔진이 처리하기 전에는 pending이다. */
export type ContestRequestState =
  | { status: 'pending'; requestId: string; kind: ContestInputKind }
  | { status: 'applied'; requestId: string; kind: ContestInputKind; targetId: number; tick: number }
  | { status: 'rejected'; requestId: string; kind: ContestInputKind; code: string; reason: string };

// ---------------------------------------------------------------- 토너먼트

/** 0 경기 없음, 1 참가 모집, 2 예선, 3 본선 추첨, 4 본선, 5 16강 배정, 6 베팅, 7 16강, 8 8강, 9 4강, 10 결승이다. */
export type TournamentStage = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10;
export const TOURNAMENT_STAGE_NAMES: readonly string[] = [
  '경기 없음',
  '참가 모집 중',
  '예선 진행 중',
  '본선 추첨 중',
  '본선 진행 중',
  '16강 배정중',
  '베팅 진행 중',
  '16강 진행중',
  '8강 진행중',
  '4강 진행중',
  '결승 진행 중',
];
export const TOURNAMENT_GROUP_NAMES: readonly string[] = ['一', '二', '三', '四', '五', '六', '七', '八'];

export type TournamentReach = 'champion' | 'final' | 'semifinal' | 'quarterfinal' | 'round16';
export const TOURNAMENT_REACH_NAMES: Record<TournamentReach, string> = {
  champion: '우승',
  final: '준우승',
  semifinal: '4강',
  quarterfinal: '8강',
  round16: '16강',
};
/** 이 단계에서 끝난 장수가 받는 합계다. 금은 지금 연도의 개발비로 셈했다. */
export type TournamentReward = { reach: TournamentReach; gold: number; experience: number };

export type TournamentGroupRow = {
  person: ContestPerson;
  /** 직접 신청한 사람이면 true, 자동 신청과 NPC와 무명장수는 false다. */
  manual: boolean;
  /** human은 사람, npc는 NPC, nameless는 자리를 채운 무명장수다. */
  kind: 'human' | 'npc' | 'nameless';
  /** 종목에서 겨루는 능력치와 신청 때의 레벨이다. */
  stat: number;
  level: number;
  /** 조 안의 자리다. 0부터 센다. */
  seat: number;
  win: number;
  draw: number;
  lose: number;
  /** 승점은 이기면 3, 비기면 1이다. */
  points: number;
  /** 득실이다. */
  score: number;
  /** 지금 순위다. 1부터 센다. */
  rank: number;
  /** 이 조를 통과했으면 true, 떨어졌으면 false, 아직 모르면 null이다. */
  advanced: boolean | null;
};
/** rows는 순위 순서다. 아직 자리가 덜 찼으면 짧게 온다. */
export type TournamentGroup = { index: number; rows: TournamentGroupRow[]; lastFight: TournamentFight | null };

export type TournamentExchangeRow = {
  /** 몇 합인지다. 1부터 센다. */
  phase: number;
  /** 이 합이 끝난 뒤 남은 기력이다. 0 아래로도 내려간다. */
  attackerEnergy: number;
  defenderEnergy: number;
  /** 이 합에 입은 피해다. */
  attackerDamage: number;
  defenderDamage: number;
  /** 분노의 일격을 날렸으면 true다. */
  attackerFury: boolean;
  defenderFury: boolean;
};
export type TournamentFight = {
  attacker: ContestPerson;
  defender: ContestPerson;
  result: 'attacker' | 'defender' | 'draw';
  initialEnergy: { attacker: number; defender: number };
  exchanges: TournamentExchangeRow[];
  /** 원작의 전투 로그를 한 줄씩 적은 글이다. 태그가 없으니 그대로 보이면 된다. */
  lines: string[];
};
/** 16강부터의 대진 한 칸이다. 앞 경기가 끝나지 않은 자리는 null이다. */
export type TournamentBracketMatch = {
  stage: 7 | 8 | 9 | 10;
  /** 라운드 안의 순서로 0부터 센다. index 경기의 두 사람은 앞 라운드 2*index와 2*index+1의 승자다. */
  index: number;
  attacker: ContestPerson | null;
  defender: ContestPerson | null;
  winnerId: number | null;
  /** 끝난 경기만 온다. */
  fight: TournamentFight | null;
};

export type TournamentCurrent = {
  seq: number;
  event: ContestEvent;
  stage: TournamentStage;
  /** 이 단계에서 치른 경기 수다. */
  phase: number;
  opened: ContestTime;
  /** 다음 경기나 다음 단계가 진행될 때다. 단계 1에서는 신청 마감이다. */
  next: ContestTime;
  /** 경기 하나의 간격이다. */
  matchTicks: number;
  /** 원작의 "경기당 N초"다. */
  matchSeconds: number;
  maxEntrants: number;
  entrantCount: number;
  /** 언제나 여덟 조다. */
  preliminary: TournamentGroup[];
  /** 단계 3부터 여덟 조가 온다. 그 전에는 비어 있다. */
  final: TournamentGroup[];
  /** 단계 6부터 열다섯 경기가 온다. 그 전에는 비어 있다. */
  bracket: TournamentBracketMatch[];
  /** 바로 앞에 치른 16강 이후 경기다. */
  lastMatch: { stage: number; index: number } | null;
  mine: { entered: boolean; reach: string | null };
};
export type TournamentSummary = {
  seq: number;
  event: ContestEvent;
  opened: ContestTime;
  closed: ContestTime;
  /** cancelled는 관리자가 멈췄거나 월드가 끝나 취소된 대회다. */
  outcome: 'finished' | 'cancelled';
  champion: ContestPerson | null;
  runnerUp: ContestPerson | null;
};
/** tournament.current */
export type TournamentBoard =
  | ContestDisabled
  | (ContestBase & {
      /** 진행 중인 대회다. 없으면 null이고 last를 보인다. 매달 40% 확률로 새 대회가 열린다. */
      current: TournamentCurrent | null;
      /** 가장 최근에 끝난 대회다. */
      last: TournamentSummary | null;
      fee: number;
      rewards: TournamentReward[];
      canJoin: ContestAllowed;
      /** 자동 신청 설정이다. 켜 두면 신청이 덜 찼을 때 참가비 없이 뽑힐 수 있다. 장수가 없으면 null이다. */
      auto: boolean | null;
      canSetAuto: ContestAllowed;
      /** 관리자에게만 온다. 그 밖에는 null이다. */
      admin: { canStart: ContestAllowed; canCancel: ContestAllowed } | null;
    });
/** tournament.history. next를 before에 넣으면 다음 쪽이 온다. */
export type TournamentHistory = { rows: TournamentSummary[]; next: number | null };
/** tournament.detail. 끝난 대회의 조별 순위와 대진을 그대로 다시 본다. */
export type TournamentDetail = TournamentSummary & {
  preliminary: TournamentGroup[];
  final: TournamentGroup[];
  bracket: TournamentBracketMatch[];
  rewards: {
    person: ContestPerson;
    reach: TournamentReach;
    gold: number;
    experience: number;
    /** 상을 받은 장수다. 본인이 떠나 후계자가 받았으면 후계자다. 받을 사람이 없으면 null이다. */
    paidTo: ContestPerson | null;
  }[];
  betting: { total: number; paid: number; winnerTotal: number } | null;
};

export type TournamentRankRow = {
  rank: number;
  person: ContestPerson;
  human: boolean;
  stat: number;
  games: number;
  win: number;
  draw: number;
  lose: number;
  score: number;
  /** 우승 횟수다. */
  prizes: number;
};
/** tournament.rankings. 전력전, 통솔전, 일기토, 설전 순서로 네 벌이 오고 저마다 30명까지다. */
export type TournamentRankings = { event: ContestEvent; rows: TournamentRankRow[] }[];

/** 대진의 한 사람에게 건 금이다. */
export type TournamentBetRow = {
  person: ContestPerson;
  /** 돈을 걸 수 있는 사람인지. 무명장수에게는 걸지 못한다. */
  bettable: boolean;
  total: number;
  mine: number;
  /** 우승하면 1금에 돌아올 금이다. 소수 둘째 자리까지다. 아무도 걸지 않았으면 null이다. */
  odds: number | null;
  /** 이 사람이 우승하면 내가 지금 건 금으로 받을 금이다. */
  expected: number;
};
/** tournament.betting */
export type TournamentBettingBoard =
  | ContestDisabled
  | (ContestBase & {
      /** 화면 머리의 단계 줄과 대진에 쓴다. 대회가 없으면 null이다. */
      current: Pick<
        TournamentCurrent,
        'seq' | 'event' | 'stage' | 'phase' | 'next' | 'matchSeconds' | 'bracket' | 'lastMatch'
      > | null;
      /** 단계 6에서만 true다. */
      open: boolean;
      closes: ContestTime | null;
      /** 단계 6부터 대진 순서로 열여섯 사람이 온다. 그 전에는 비어 있다. */
      rows: TournamentBetRow[];
      total: number;
      mine: number;
      rules: { min: number; max: number; keepGold: number };
      /** 한도와 남길 금을 모두 셈해 지금 더 걸 수 있는 금이다. */
      remaining: number;
      canBet: ContestAllowed;
    });

// ---------------------------------------------------------------- 국가 베팅

/** 후보는 내기가 열릴 때의 나라다. index를 selection으로 보낸다. */
export type NationBettingCandidate = {
  index: number;
  nation: ContestNation;
  /** 열릴 때의 국력, 장수 수, 도시 수다. */
  power: number;
  generals: number;
  cities: number;
  /** 지금 망했으면 false다. */
  standing: boolean;
  /** 이 나라가 든 선택에 걸린 포인트 합이다. */
  staked: number;
  /** 끝난 내기에서만 채운다. */
  won: boolean | null;
};
export type NationBettingSummary = {
  id: number;
  /** "천통국 예상"이나 "최후 4국 예상"이다. */
  name: string;
  /** 골라야 하는 나라 수다. */
  selectCount: number;
  opened: ContestTime;
  /** 이때부터는 걸 수 없다. 열린 뒤 24턴이다. */
  closes: ContestTime;
  /** open은 접수 중, locked는 마감하고 결과를 기다리는 중, finished는 정산이 끝난 것이다. */
  phase: 'open' | 'locked' | 'finished';
  /** 처음부터 얹힌 포인트까지 더한 총액이다. */
  total: number;
  bonus: number;
};
/** 같은 나라들을 고른 표를 하나로 묶은 줄이다. */
export type NationBettingChoice = {
  selection: number[];
  names: string[];
  staked: number;
  mine: number;
  /** 지금 다 맞는다고 볼 때 1포인트에 돌아올 배율이다. 끝난 내기는 실제 배율이다. */
  multiplier: number;
  /** 내가 받을 포인트다. 끝난 내기는 실제로 받은 값이다. */
  expected: number;
  /** 끝난 내기에서 맞힌 수다. 끝나지 않았으면 null이다. */
  matched: number | null;
};
/** betting.list. 최근에 열린 것부터다. */
export type NationBettingBoard =
  | ContestDisabled
  | (ContestBase & {
      bettings: NationBettingSummary[];
      /** 내 유산 포인트 잔액이다. */
      points: number;
      /** step은 걸 수 있는 단위다. */
      rules: { min: number; max: number; step: number };
    });
/** betting.detail */
export type NationBettingDetail =
  | ContestDisabled
  | (ContestBase & {
      betting: NationBettingSummary;
      candidates: NationBettingCandidate[];
      /** 많이 걸린 순서다. */
      choices: NationBettingChoice[];
      /** 끝난 내기에서만 채운다. settled는 정산, refunded는 결과를 정하지 못해 돌려준 것이다. */
      result: { outcome: 'settled' | 'refunded'; winners: number[]; closed: ContestTime } | null;
      points: number;
      mine: number;
      remaining: number;
      /** step은 걸 수 있는 단위다. */
      rules: { min: number; max: number; step: number };
      canBet: ContestAllowed;
    });

// ---------------------------------------------------------------- 경매

/** buyRice는 쌀이 매물이라 금으로 입찰하고, sellRice는 금이 매물이라 쌀로 입찰한다. */
export type AuctionKind = 'buyRice' | 'sellRice';
export const AUCTION_KIND_NAMES: Record<AuctionKind, string> = { buyRice: '쌀 구매', sellRice: '쌀 판매' };
export type AuctionRow = {
  id: number;
  kind: AuctionKind;
  /** null이면 상인이 연 것이다. */
  host: ContestPerson | null;
  lot: { resource: ContestResource; amount: number };
  /** 입찰할 때 내는 자원이다. */
  pay: ContestResource;
  startBid: number;
  /** 마감가다. 이 값을 부르면 한 턴 뒤에 끝난다. */
  finishBid: number;
  highest: { person: ContestPerson; amount: number; mine: boolean; at: ContestTime } | null;
  /** 최고 입찰가를 매물 수량으로 나눈 단가다. 소수 둘째 자리까지고 입찰이 없으면 null이다. */
  unitPrice: number | null;
  opened: ContestTime;
  /** 이 tick까지 입찰을 받는다. 끝나기 직전에 입찰하면 한 턴의 6분의 1만큼 뒤로 밀린다. */
  closes: ContestTime;
  /** 지금 낼 수 있는 가장 낮은 값이다. 마감가까지 찼으면 null이다. */
  nextBid: number | null;
  hostedByMe: boolean;
  canBid: ContestAllowed;
};
export type AuctionOpenRules = {
  amount: { min: number; max: number };
  /** 모두 거래량에 대한 백분율이다. */
  startBidPercent: { min: number; max: number };
  finishBidPercent: { min: number; max: number };
  /** 마감가는 시작가의 이 백분율 이상이어야 한다. */
  finishOverStartPercent: number;
  turns: { min: number; max: number };
  /** 매물을 올린 뒤 남겨야 하는 값이다. */
  keep: { gold: number; rice: number };
  /** 입찰한 뒤 남겨야 하는 값이다. */
  bidKeep: number;
};
/** 지난 경매 한 건이다. text는 원작처럼 한 줄로 적은 글이다. */
export type AuctionClosed = {
  id: number;
  kind: AuctionKind;
  host: ContestPerson | null;
  lot: { resource: ContestResource; amount: number };
  pay: ContestResource;
  closed: ContestTime;
  /** sold는 낙찰, unsold는 유찰, cancelled는 주최자가 떠났거나 월드가 끝나 취소된 것이다. */
  outcome: 'sold' | 'unsold' | 'cancelled';
  winner: ContestPerson | null;
  price: number | null;
  text: string;
};
/** 유니크 경매 한 건이다. 주최자와 입찰자는 가명으로만 나온다. */
export type UniqueAuctionRow = {
  id: number;
  title: string;
  item: { key: string; name: string; slot: string };
  hostAlias: string;
  hostedByMe: boolean;
  phase: 'open' | 'finished';
  opened: ContestTime;
  closes: ContestTime;
  /** 최대 지연이다. 입찰로 밀려도 이때를 넘지 않는다. */
  latestCloses: ContestTime;
  /** 아직 한 번 더 연장할 수 있으면 true다. */
  extendable: boolean;
  startBid: number;
  highest: { alias: string; amount: number; mine: boolean } | null;
  /** 앞 입찰의 1%와 최소 단위를 모두 넘는 가장 낮은 값이다. */
  nextBid: number;
  canBid: ContestAllowed;
};
/** auction.uniqueDetail */
export type UniqueAuctionDetail = UniqueAuctionRow & {
  bids: { alias: string; amount: number; mine: boolean; at: ContestTime }[];
  points: number;
  /** 지금 낼 수 있는 가장 큰 값이다. 내가 최고 입찰자면 돌려받을 앞 입찰액을 더한다. */
  maxBid: number;
};
/** 유산 포인트로 구할 수 있는 물건이다. */
export type UniqueAuctionItem = {
  key: string;
  name: string;
  slot: string;
  description: string;
  /** 가장 낮은 포인트로 이 물건의 경매를 열 수 있는지다. */
  canOpen: ContestAllowed;
};
/** 장비 기능이 없는 월드에서는 available이 false다. 화면은 reason을 보인다. */
export type UniqueAuctionBoard =
  | { available: false; reason: string }
  | {
      available: true;
      alias: string;
      points: number;
      open: UniqueAuctionRow[];
      /** 최근에 끝난 것부터 스무 건이다. */
      finished: UniqueAuctionRow[];
      items: UniqueAuctionItem[];
      /** 경매를 열 때 부르는 가장 낮은 포인트다. */
      minBid: number;
      canOpen: ContestAllowed;
    };
/** auction.list */
export type AuctionBoard =
  | ContestDisabled
  | (ContestBase & {
      rules: AuctionOpenRules;
      canOpen: ContestAllowed;
      buyRice: AuctionRow[];
      sellRice: AuctionRow[];
      /** 최근에 끝난 것부터 스무 건이다. */
      recent: AuctionClosed[];
      unique: UniqueAuctionBoard;
    });
/** auction.history */
export type AuctionHistory = { rows: AuctionClosed[]; next: number | null };

// ---------------------------------------------------------------- 요청 입력

type ContestSubmit = { worldId: string; requestId: string; expectedGeneralId: number };
export type TournamentJoinInput = ContestSubmit & { seq: number };
export type TournamentAutoInput = ContestSubmit & { enabled: boolean };
/** targetId는 16강에 오른 장수 번호다. */
export type TournamentBetInput = ContestSubmit & { seq: number; targetId: number; amount: number };
/** 관리자만 부른다. 장수가 없어도 된다. */
export type TournamentAdminInput = { worldId: string; requestId: string };
/** selection은 후보 index를 selectCount만큼 담는다. */
export type NationBetInput = ContestSubmit & { bettingId: number; selection: number[]; amount: number };
export type AuctionOpenInput = ContestSubmit & {
  kind: AuctionKind;
  amount: number;
  turns: number;
  startBid: number;
  finishBid: number;
};
/** extend는 유니크 경매만 쓴다. 1순위로 끝날 때 마감을 한 번 미뤄 달라는 뜻이다. */
export type AuctionBidInput = ContestSubmit & { auctionId: number; amount: number; extend?: boolean };
/** 유산 포인트로 유니크 경매를 연다. 부른 사람이 첫 입찰자가 된다. */
export type UniqueAuctionOpenInput = ContestSubmit & { itemKey: string; amount: number };
