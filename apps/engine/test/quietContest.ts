import { CONTEST_FEATURE, DEFAULT_CONTEST_CONFIG, type JsonValue } from '@opensamguk/rules';

/**
 * 대회와 상인 매물이 저절로 열리지 않는 생성 자료다. 기능은 켜져 있어 상태와 재생에는 그대로 들어간다.
 * 행동 순번이나 월 정산 한 번, 유산 잔액을 정확히 견주는 시험이 쓴다.
 */
export function quietContest(): Record<string, JsonValue> {
  const config = structuredClone(DEFAULT_CONTEST_CONFIG);
  config.tournament.startPercent = 0;
  config.auction.neutral.chanceBase = 2_000_000_000;
  config.nationBetting.schedule = [];
  return { [CONTEST_FEATURE]: { version: 1, config } };
}
