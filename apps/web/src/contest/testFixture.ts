import type {
  AuctionBoard,
  UniqueAuctionRow,
  AuctionRow,
  ContestPerson,
  ContestTime,
  NationBettingBoard,
  NationBettingDetail,
  TournamentBettingBoard,
  TournamentBoard,
  TournamentBracketMatch,
  TournamentCurrent,
  TournamentDetail,
  TournamentFight,
  TournamentGroup,
  TournamentRankings,
} from '@opensamguk/shared';

// 겨루기 화면 시험이 쓰는 응답이다. 형은 packages/shared의 contest.ts를 따른다.
const NAMES =
  '관우 장비 조운 마초 황충 여포 장료 서황 장합 하후돈 전위 허저 태사자 감녕 주태 문추 안량 화웅 방덕 위연 고순 악진 우금 이전 조인 하후연 문빙 능통 황개 정보 한당 서성'.split(
    ' ',
  );
export const person = (id: number): ContestPerson => ({
  id,
  name: NAMES[id - 1] ?? `무명장수${id - NAMES.length}`,
  portraitId: null,
});
export const when = (month: number, at: string | null = null): ContestTime => ({
  tick: month * 10_000,
  year: 194,
  month,
  at,
});
const ok = { ok: true } as const;
const base = {
  enabled: true as const,
  worldId: 'world',
  status: 'RUNNING' as const,
  now: when(3),
  settling: false,
  me: { generalId: 3, name: '조운', nationId: 1, gold: 4200, rice: 3100 },
  pending: [],
};
const fight = (attacker: number, defender: number): TournamentFight => ({
  attacker: person(attacker),
  defender: person(defender),
  result: 'attacker',
  initialEnergy: { attacker: 180, defender: 170 },
  exchanges: [
    {
      phase: 1,
      attackerEnergy: 150,
      defenderEnergy: 90,
      attackerDamage: 30,
      defenderDamage: 80,
      attackerFury: false,
      defenderFury: false,
    },
    {
      phase: 2,
      attackerEnergy: 120,
      defenderEnergy: -10,
      attackerDamage: 30,
      defenderDamage: 100,
      attackerFury: true,
      defenderFury: false,
    },
  ],
  lines: [
    `${person(attacker).name}(180)과 ${person(defender).name}(170)이 마주 섰다.`,
    '1합: 150 (-30) 대 90 (-80)',
    `2합: 120 (-30) 대 -10 (-100). ${person(attacker).name}의 분노의 일격!`,
    `${person(attacker).name}이 이겼다.`,
  ],
});
const group = (index: number, size: number, played: boolean): TournamentGroup => ({
  index,
  rows: Array.from({ length: size }, (_, seat) => ({
    person: person(index * size + seat + 1),
    manual: seat === 0,
    kind: index * size + seat < 32 ? (seat === 0 ? ('human' as const) : ('npc' as const)) : ('nameless' as const),
    stat: 97 - seat * 3 - index,
    level: 7,
    seat,
    win: played ? size - 1 - seat : 0,
    draw: 0,
    lose: played ? seat : 0,
    points: played ? (size - 1 - seat) * 3 : 0,
    score: played ? 120 - seat * 40 : 0,
    rank: seat + 1,
    advanced: played ? seat < size / 2 : null,
  })),
  lastFight: played ? fight(index * size + 1, index * size + 2) : null,
});
export function bracket(done: number): TournamentBracketMatch[] {
  const matches: TournamentBracketMatch[] = [];
  let seats: (ContestPerson | null)[] = Array.from({ length: 16 }, (_, index) => person(index + 1));
  for (const stage of [7, 8, 9, 10] as const) {
    const next: (ContestPerson | null)[] = [];
    for (let index = 0; index < seats.length / 2; index++) {
      const [attacker, defender] = [seats[index * 2] ?? null, seats[index * 2 + 1] ?? null];
      const played = matches.length < done && attacker !== null && defender !== null;
      matches.push({
        stage,
        index,
        attacker,
        defender,
        winnerId: played ? attacker.id : null,
        fight: played ? fight(attacker.id, defender.id) : null,
      });
      next.push(played ? attacker : null);
    }
    seats = next;
  }
  return matches;
}
const groups = (size: number, played: boolean) => Array.from({ length: 8 }, (_, index) => group(index, size, played));

export function current(stage: TournamentCurrent['stage']): TournamentCurrent {
  const done = stage === 7 ? 3 : stage === 8 ? 10 : stage === 9 ? 13 : stage === 10 ? 14 : 0;
  return {
    seq: 5,
    event: 'strength',
    stage,
    phase: done,
    opened: when(1),
    next: when(3, '2026-12-25T10:30:00.000Z'),
    matchTicks: 167,
    matchSeconds: 10,
    maxEntrants: 64,
    entrantCount: 64,
    preliminary: groups(8, stage >= 2),
    final: stage >= 3 ? groups(4, stage >= 4) : [],
    bracket: stage >= 6 ? bracket(done) : [],
    lastMatch: done > 0 ? { stage: 7, index: Math.min(7, done - 1) } : null,
    mine: { entered: true, reach: stage >= 6 ? '16강 진출' : null },
  };
}
const rewards = [
  { reach: 'round16' as const, gold: 100, experience: 20 },
  { reach: 'quarterfinal' as const, gold: 300, experience: 40 },
  { reach: 'semifinal' as const, gold: 600, experience: 80 },
  { reach: 'final' as const, gold: 1200, experience: 160 },
  { reach: 'champion' as const, gold: 2000, experience: 300 },
];
export type Enabled<T> = Extract<T, { enabled: true }>;
export const tournamentBoard = (stage: TournamentCurrent['stage'] | null): Enabled<TournamentBoard> => ({
  ...base,
  current: stage === null ? null : current(stage),
  last:
    stage === null
      ? {
          seq: 4,
          event: 'total',
          opened: when(1),
          closed: when(2),
          outcome: 'finished',
          champion: person(1),
          runnerUp: person(6),
        }
      : null,
  fee: 120,
  rewards,
  canJoin: stage === 1 ? ok : { ok: false, code: 'NOT_RECRUITING', reason: '지금은 참가 신청을 받지 않습니다.' },
  auto: true,
  canSetAuto: ok,
  admin: null,
});
export const bettingBoard = (): Enabled<TournamentBettingBoard> => ({
  ...base,
  current: current(6),
  open: true,
  closes: when(3, '2026-12-25T10:30:00.000Z'),
  rows: Array.from({ length: 16 }, (_, index) => ({
    person: person(index + 1),
    total: 400 - index * 20,
    mine: index === 2 ? 100 : 0,
    odds: Math.round((4000 / (400 - index * 20)) * 100) / 100,
    expected: index === 2 ? 1111 : 0,
    bettable: true,
  })),
  total: 4000,
  mine: 100,
  rules: { min: 10, max: 1000, keepGold: 500 },
  remaining: 900,
  canBet: ok,
});
const nations = [
  { name: '원소', color: '#c9a227' },
  { name: '조조', color: '#3b5ba5' },
  { name: '유비', color: '#2f7d4f' },
  { name: '손책', color: '#b5432f' },
  { name: '유표', color: '#7a5aa6' },
  { name: '유장', color: '#8c6b3f' },
];
const betting = {
  id: 2,
  name: '최후 4국 예상',
  selectCount: 4,
  opened: when(1),
  closes: when(12),
  phase: 'open' as const,
  total: 5200,
  bonus: 2000,
};
export const nationList = (): Enabled<NationBettingBoard> => ({
  ...base,
  bettings: [betting, { ...betting, id: 1, name: '천통국 예상', selectCount: 1, phase: 'finished' }],
  points: 2400,
  rules: { min: 10, max: 1000, step: 10 },
});
export const nationDetail = (): Enabled<NationBettingDetail> => ({
  ...base,
  betting,
  candidates: nations.map((nation, index) => ({
    index,
    nation: { id: index + 1, ...nation },
    power: 9000 - index * 1100,
    generals: 42 - index * 4,
    cities: 9 - index,
    standing: index !== 5,
    staked: 3200 - index * 500,
    won: null,
  })),
  choices: [
    {
      selection: [0, 1, 2, 3],
      names: ['원소', '조조', '유비', '손책'],
      staked: 2000,
      mine: 200,
      multiplier: 2.6,
      expected: 520,
      matched: null,
    },
    {
      selection: [0, 1, 2, 4],
      names: ['원소', '조조', '유비', '유표'],
      staked: 1200,
      mine: 0,
      multiplier: 4.33,
      expected: 0,
      matched: null,
    },
  ],
  result: null,
  points: 2400,
  mine: 200,
  remaining: 800,
  rules: { min: 10, max: 1000, step: 10 },
  canBet: ok,
});
const auction = (id: number, kind: AuctionRow['kind'], bid: boolean): AuctionRow => ({
  id,
  kind,
  host: id === 1 ? null : person(id + 6),
  lot: { resource: kind === 'buyRice' ? 'rice' : 'gold', amount: 1000 * id },
  pay: kind === 'buyRice' ? 'gold' : 'rice',
  startBid: 500 * id,
  finishBid: 2000 * id,
  highest: bid ? { person: person(6), amount: 900 * id, mine: false, at: when(3) } : null,
  unitPrice: bid ? 0.9 : null,
  opened: when(2),
  closes: when(4, '2026-12-25T13:20:00.000Z'),
  nextBid: bid ? 900 * id + 1 : 500 * id,
  hostedByMe: false,
  canBid: ok,
});
export const auctionBoard = (): Enabled<AuctionBoard> => ({
  ...base,
  rules: {
    amount: { min: 100, max: 10_000 },
    startBidPercent: { min: 50, max: 200 },
    finishBidPercent: { min: 110, max: 200 },
    finishOverStartPercent: 110,
    turns: { min: 1, max: 24 },
    keep: { gold: 1000, rice: 1000 },
    bidKeep: 1000,
  },
  canOpen: ok,
  buyRice: [auction(1, 'buyRice', false), auction(2, 'buyRice', true)],
  sellRice: [auction(3, 'sellRice', true)],
  recent: [
    {
      id: 9,
      kind: 'buyRice',
      host: person(8),
      lot: { resource: 'rice', amount: 2000 },
      pay: 'gold',
      closed: when(2),
      outcome: 'sold',
      winner: person(1),
      price: 1800,
      text: '9번 쌀 2,000 경매를 관우가 금 1,800에 샀습니다.',
    },
    {
      id: 8,
      kind: 'sellRice',
      host: null,
      lot: { resource: 'gold', amount: 500 },
      pay: 'rice',
      closed: when(1),
      outcome: 'unsold',
      winner: null,
      price: null,
      text: '8번 금 500 경매는 사는 사람이 없어 끝났습니다.',
    },
  ],
  unique: { available: false, reason: '이 월드에는 유니크 장비가 없습니다.' },
});
export const uniqueRow = (id: number, phase: UniqueAuctionRow['phase'] = 'open'): UniqueAuctionRow => ({
  id,
  title: '적토마 경매',
  item: { key: 'horse_15', name: '적토마', slot: 'horse' },
  hostAlias: '태사준',
  hostedByMe: false,
  phase,
  opened: when(1),
  closes: when(4),
  latestCloses: when(5),
  extendable: phase === 'open',
  startBid: 5000,
  highest: { alias: '하후옥', amount: 6000, mine: false },
  nextBid: 6060,
  canBid: phase === 'open' ? ok : { ok: false, code: 'AUCTION_CLOSED', reason: '경매가 끝났습니다.' },
});
export const uniqueBoard = (): Enabled<AuctionBoard> => ({
  ...auctionBoard(),
  unique: {
    available: true,
    alias: '제갈청',
    points: 9000,
    open: [uniqueRow(4)],
    finished: [uniqueRow(3, 'finished')],
    items: [
      { key: 'weapon_15', name: '의천검', slot: 'weapon', description: '무력 +15', canOpen: ok },
      {
        key: 'horse_15',
        name: '적토마',
        slot: 'horse',
        description: '통솔 +15',
        canOpen: { ok: false, code: 'ALREADY_OPEN', reason: '그 유니크는 이미 경매 중입니다.' },
      },
    ],
    minBid: 5000,
    canOpen: ok,
  },
});
export const rankings = (): TournamentRankings =>
  (['total', 'leadership', 'strength', 'intel'] as const).map((event) => ({
    event,
    rows: Array.from({ length: event === 'intel' ? 0 : 12 }, (_, index) => ({
      rank: index + 1,
      person: person(index + 1),
      human: index % 3 === 0,
      stat: 98 - index,
      games: 40 - index,
      win: 30 - index * 2,
      draw: 3,
      lose: 7 + index,
      score: 900 - index * 60,
      prizes: index === 0 ? 2 : 0,
    })),
  }));
export const detail = (): TournamentDetail => ({
  seq: 4,
  event: 'strength',
  opened: when(1),
  closed: when(2),
  outcome: 'finished',
  champion: person(1),
  runnerUp: person(9),
  preliminary: groups(8, true),
  final: groups(4, true),
  bracket: bracket(15),
  rewards: [
    { person: person(1), reach: 'champion', gold: 2000, experience: 300, paidTo: person(1) },
    { person: person(9), reach: 'final', gold: 1200, experience: 160, paidTo: null },
  ],
  betting: { total: 4000, paid: 4000, winnerTotal: 400 },
});
