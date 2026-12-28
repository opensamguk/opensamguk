import type { ContestPerson, ContestTime, TournamentBracketMatch, TournamentStage } from '@opensamguk/shared';

// 겨루기 화면(INT-32)의 순수 함수. 값은 서버가 정하고 여기서는 글로 바꾸기만 한다.
export const number = (value: number) => value.toLocaleString('ko-KR');

/** 게임 연월에 실제 시각을 붙인다. 월드가 멈췄으면 시각이 없다. 하루를 넘으면 날짜도 적는다. */
export function formatWhen(time: ContestTime, now = new Date()): string {
  const month = `${time.year}년 ${time.month}월`;
  const at = time.at === null ? null : new Date(time.at);
  if (at === null || Number.isNaN(at.getTime())) return month;
  const clock = at.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false });
  const day = at.toDateString() === now.toDateString() ? '' : `${at.getMonth() + 1}월 ${at.getDate()}일 `;
  return `${month} (${day}${clock})`;
}

export const TOURNAMENT_TABS = [
  { tab: 'board', label: '대회' },
  { tab: 'betting', label: '우승 베팅' },
  { tab: 'nations', label: '국가 베팅' },
  { tab: 'rankings', label: '토너먼트 랭킹' },
  { tab: 'history', label: '지난 대회' },
] as const;
export type TournamentTab = (typeof TOURNAMENT_TABS)[number]['tab'];
export type TournamentSearch = { tab: TournamentTab; id?: number };
const whole = (value: unknown) => {
  const id = Number(value);
  return value !== undefined && Number.isInteger(id) && id >= 0 && id <= 2_147_483_647 ? id : undefined;
};
export function parseTournamentSearch(search: Record<string, unknown>): TournamentSearch {
  const tab = TOURNAMENT_TABS.find((item) => item.tab === search.tab)?.tab ?? 'board';
  const id = tab === 'nations' || tab === 'history' ? whole(search.id) : undefined;
  return id === undefined ? { tab } : { tab, id };
}

export const AUCTION_TABS = [
  { tab: 'resource', label: '금과 쌀' },
  { tab: 'unique', label: '유니크' },
] as const;
export type AuctionTab = (typeof AUCTION_TABS)[number]['tab'];
export const parseAuctionSearch = (search: Record<string, unknown>): { tab: AuctionTab } => ({
  tab: search.tab === 'unique' ? 'unique' : 'resource',
});

export const ROUNDS = [
  { stage: 7, name: '16강' },
  { stage: 8, name: '8강' },
  { stage: 9, name: '4강' },
  { stage: 10, name: '결승' },
] as const;

/** 단계마다 보일 구역이다. 원작처럼 앞 단계의 순위는 다음 단계에서도 남긴다. */
export const sections = (stage: TournamentStage) => ({
  knockout: stage >= 6,
  final: stage >= 3,
  preliminary: stage >= 1,
});

/** 그 자리에 오른 사람이 이겼는지 졌는지 아직인지 가린다. */
export function seatState(match: TournamentBracketMatch, person: ContestPerson | null): 'win' | 'lose' | 'wait' {
  if (!person || match.winnerId === null) return 'wait';
  return match.winnerId === person.id ? 'win' : 'lose';
}

/** 베팅과 입찰 금액을 정해진 단위로 맞춰 읽는다. 쓸 수 없는 값이면 null이다. */
export function readAmount(text: string, rules: { min: number; max: number; step?: number }): number | null {
  const value = text.trim() === '' ? Number.NaN : Number(text);
  if (!Number.isInteger(value) || value < rules.min || value > rules.max) return null;
  return value % (rules.step ?? 1) === 0 ? value : null;
}
