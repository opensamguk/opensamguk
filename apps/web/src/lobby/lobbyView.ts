import type { TagTone } from '../ui/Tag';
import type { LobbyWorld, UnreadWorld } from './contract';

// 로비 카드에 쓰는 글자와 버튼 고르기. 기준은 docs/plans/T2-04.md 화면 절.

export const STATUS_LABEL: Record<LobbyWorld['status'], { text: string; tone: TagTone }> = {
  RUNNING: { text: '진행 중', tone: 'accent' },
  PREOPEN: { text: '가오픈', tone: 'info' },
  PAUSED: { text: '멈춤', tone: 'warning' },
  ENDED: { text: '끝남', tone: 'muted' },
};

// 월/일은 보는 사람의 시간대로 쓴다.
export function shortDate(iso: string): string {
  const date = new Date(iso);
  return `${date.getMonth() + 1}/${date.getDate()}`;
}

export function startedText(startedAt: string | null): string {
  return startedAt === null ? '시작 전' : `시작 ${shortDate(startedAt)}`;
}

// D-025 승인 전이라 응답에 정원이 없다. 인원만 쓴다.
export function generalsText(world: Pick<LobbyWorld, 'humanGenerals'>): string {
  return `장수 ${world.humanGenerals}`;
}

export function metaText(world: LobbyWorld): string[] {
  return [
    `${world.scenarioTitle}(${world.startYear})`,
    `${world.gameDate.year}년 ${world.gameDate.month}월`,
    `턴 ${world.turnTermMinutes}분`,
    generalsText(world),
    startedText(world.startedAt),
  ];
}

export function myGeneralText(general: LobbyWorld['myGeneral']): string {
  if (!general) return '내 장수 없음';
  return `내 장수: ${general.name} (${general.nationName ?? '재야'})`;
}

// 진행 중 카드와 지난 기수 목록으로 나눈다. 각 묶음 안의 순서는 서버 순서 그대로다.
export function splitWorlds(worlds: readonly (LobbyWorld | UnreadWorld)[]): {
  live: LobbyWorld[];
  ended: LobbyWorld[];
  unread: UnreadWorld[];
} {
  const known = worlds.filter((world): world is LobbyWorld => world.status !== 'UNKNOWN');
  return {
    live: known.filter((world) => world.status !== 'ENDED'),
    ended: known.filter((world) => world.status === 'ENDED'),
    unread: worlds.filter((world): world is UnreadWorld => world.status === 'UNKNOWN'),
  };
}

// 끝난 월드의 gameDate는 서버가 WorldResult의 끝난 연월로 준다. 결과 기록이 없으면 마지막 게임 날짜다.
export function endedText(world: Pick<LobbyWorld, 'gameDate'>): string {
  return `${world.gameDate.year}년 ${world.gameDate.month}월 끝남`;
}

export type LobbyAction =
  { kind: 'enter' } | { kind: 'create'; blocked: string | null } | { kind: 'login'; blocked: string | null };

// 버튼은 auth.me와 myGeneral, createBlockedReason만 보고 고른다. 월드 상태로 추측하지 않는다.
export function lobbyAction(
  loggedIn: boolean,
  world: Pick<LobbyWorld, 'myGeneral' | 'createBlockedReason'>,
): LobbyAction {
  if (!loggedIn) return { kind: 'login', blocked: world.createBlockedReason };
  if (world.myGeneral) return { kind: 'enter' };
  return { kind: 'create', blocked: world.createBlockedReason };
}
