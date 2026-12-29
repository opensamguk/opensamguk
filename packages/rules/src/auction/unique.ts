// 이름 목록, 가명, 입찰과 연장 규칙의 출처: core2026 81e101ff(MIT, resources/NOTICE.md)의
// packages/logic/src/auction/alias.ts, app/game-engine/src/auction/{opener,bidder,finalizer}.ts.
// 장비 목록에 기대지 않는 규칙만 있다. 물건과 상태를 다루는 규칙은 uniqueSale.ts에 있다.
import { rngFor } from '@opensamguk/shared';
import { TICKS_PER_MONTH } from '../clock/constants';

const FAMILY_NAMES =
  '가 간 감 강 고 공 공손 곽 관 괴 교 금 노 뇌 능 도 동 두 등 마 맹 문 미 반 방 부 비 사 사마 서 설 성 소 손 송 순 신 심 악 안 양 엄 여 염 오 왕 요 우 원 위 유 육 윤 이 장 저 전 정 제갈 조 종 주 진 채 태사 하 하후 학 한 향 허 호 화 황 공손 손 왕 유 장 조'.split(
    ' ',
  );
const GIVEN_NAMES =
  '가 간 강 거 건 검 견 경 공 광 권 규 녕 단 대 도 등 람 량 례 로 료 모 민 박 범 보 비 사 상 색 서 소 속 송 수 순 습 승 양 연 영 온 옹 완 우 웅 월 위 유 윤 융 이 익 임 정 제 조 주 준 지 찬 책 충 탁 택 통 패 평 포 합 해 혁 현 화 환 회 횡 후 훈 휴 흠 흥'.split(
    ' ',
  );

/** 성과 이름을 모두 이어 시드로 섞은 가명 목록이다. 월드마다 한 번 만들어 계속 쓴다. */
export function auctionAliasPool(
  seed: string,
  families: readonly string[] = FAMILY_NAMES,
  given: readonly string[] = GIVEN_NAMES,
): string[] {
  const pool = families.flatMap((family) => given.map((name) => `${family}${name}`));
  const rng = rngFor(seed, 'auction-alias');
  for (let last = pool.length - 1; last > 0; last--) {
    const index = rng.int(0, last);
    [pool[last], pool[index]] = [pool[index]!, pool[last]!];
  }
  return pool;
}
/** 장수 번호로 가명을 고른다. 목록을 한 바퀴 돌면 뒤에 숫자를 붙인다. */
export function auctionAlias(generalId: number, pool: readonly string[]): string {
  const lap = Math.floor(generalId / pool.length);
  return `${pool[generalId % pool.length]!}${lap === 0 ? '' : lap}`;
}

/** 원작의 분 단위를 한 턴에 대한 비율로 옮겼다. 원작이 따로 둔 최소 1분, 5분, 30분은 턴이 짧은 서버에서만 쓰여 뺐다. */
export const AUCTION_EXTEND_TICKS = Math.round(TICKS_PER_MONTH / 6);
/** 처음 부를 수 있는 가장 낮은 포인트다. */
export const UNIQUE_MIN_POINTS = 5000;
export const UNIQUE_OPEN_TICKS = 24 * TICKS_PER_MONTH;
export const UNIQUE_DELAY_TICKS = TICKS_PER_MONTH / 2;

export const uniqueSchedule = (openedTick: number) => ({
  closesTick: openedTick + UNIQUE_OPEN_TICKS,
  latestClosesTick: openedTick + UNIQUE_OPEN_TICKS + UNIQUE_DELAY_TICKS,
  /** 최고 입찰자가 바라면 마감을 한 번 미룰 수 있다. */
  extensions: 1,
});
/** 시작한 뒤 지난 해마다 한 장수가 함께 들 수 있는 유니크 수다. */
export const UNIQUE_LIMITS = [
  [0, 1],
  [3, 2],
  [10, 3],
  [20, 4],
] as const;
export const uniqueLimit = (years: number): number =>
  UNIQUE_LIMITS.reduce<number>((limit, [from, count]) => (years >= from ? count : limit), 1);
/** 앞 입찰보다 1% 넘게, 그리고 10 넘게 높아야 한다. */
export const uniqueNextBid = (highest: number): number => Math.max(Math.ceil((highest * 101) / 100), highest + 10);
/** 끝나기 직전에 입찰하면 마감을 한 턴의 6분의 1 뒤로 민다. latest가 있으면 그때를 넘지 않는다. */
export function extendAuctionClose(tick: number, closesTick: number, latestClosesTick: number | null): number {
  const extended = tick + AUCTION_EXTEND_TICKS;
  if (extended <= closesTick) return closesTick;
  return latestClosesTick === null ? extended : Math.min(extended, latestClosesTick);
}

/**
 * 마감 때 바로 넘기지 못하면 미룬다. request는 최고 입찰자의 연장 요청, slot은 같은 부위의 유니크 보유,
 * limit은 전체 보유 한도, supply는 물건을 이미 누가 가진 때다. 미룬 마감과 그 마감의 최대 지연을 돌려준다.
 */
export function delayUniqueClose(closesTick: number, reason: 'request' | 'slot' | 'limit' | 'supply') {
  const delay = {
    request: TICKS_PER_MONTH,
    slot: UNIQUE_DELAY_TICKS,
    limit: UNIQUE_OPEN_TICKS,
    supply: TICKS_PER_MONTH,
  }[reason];
  const next = closesTick + delay;
  return { closesTick: next, latestClosesTick: next + AUCTION_EXTEND_TICKS };
}

/** 받을 사람이 이 유니크를 들 수 있는지 본다. 같은 부위에 다른 유니크가 있거나 최고 입찰 중이면 막는다. */
export function uniqueBidDenied(input: {
  itemKey: string;
  equipped: string | null;
  leadingSameSlot: boolean;
}): string | null {
  if (input.equipped !== null)
    return input.equipped === input.itemKey ? '이미 그 유니크가 있습니다.' : '같은 부위에 이미 다른 유니크가 있습니다.';
  return input.leadingSameSlot ? '같은 부위의 다른 경매에서 이미 1순위입니다.' : null;
}
