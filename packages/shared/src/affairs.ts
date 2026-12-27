// 장수 신상, 이민족 소환, 설문 화면이 읽는 응답 형이다(INT-32). 흐름과 수치는 devsam core2026을 따른다.
import type { ContestAllowed, ContestBase, ContestNation, ContestTime } from './contest';

export const EQUIPMENT_SLOT_NAMES = { horse: '명마', weapon: '무기', book: '서적', tool: '도구' } as const;
export type EquipmentSlotName = keyof typeof EQUIPMENT_SLOT_NAMES;
export const INVASION_LEVEL_NAMES = { easy: '쉬움', normal: '보통', hard: '어려움' } as const;
export type InvasionLevelName = keyof typeof INVASION_LEVEL_NAMES;

/** 내용 없이 보내는 신상 요청이다. */
export const SIMPLE_AFFAIRS = ['buyUnique', 'vacation', 'retreat', 'leave', 'uprise'] as const;
export type SimpleAffair = (typeof SIMPLE_AFFAIRS)[number];

/** 변경 요청의 응답이자 request 조회의 응답이다. 엔진이 처리하기 전에는 pending이다. */
export type AffairRequestState =
  | { status: 'pending'; requestId: string; kind: string }
  | { status: 'applied'; requestId: string; kind: string; text: string | null }
  | { status: 'rejected'; requestId: string; kind: string; code: string; reason: string };

export type AffairPerson = { id: number; name: string; nation: ContestNation | null };
export type AffairBoard = Omit<ContestBase, 'pending'> & {
  pending: { requestId: string; kind: string }[];
  /** 내 유산 포인트다. */
  points: number;
  costs: { buyUnique: number; checkOwner: number };
  /** key는 버리기를 확인한 물건이 지금 든 물건과 같은지 대조하는 값이다. */
  items: { slot: EquipmentSlotName; key: string; name: string; unique: boolean }[];
  allowed: Record<SimpleAffair, ContestAllowed>;
  uniqueOrdered: boolean;
  /** 내 장수가 지금 쓰는 초상과 내 계정에 올린 초상이다. */
  portrait: { current: number | null; own: number | null };
  vacationing: boolean;
  /** 아직 첫 달이 지나지 않아 장수를 지우거나 바로 거병할 수 있는 월드다. */
  early: boolean;
  /** 후보에서 고른 장수만 값이 있다. */
  repick: { from: ContestTime; allowed: ContestAllowed } | null;
  /** 주인을 확인할 수 있는 다른 사람의 장수다. */
  people: AffairPerson[];
  invasion: {
    allowed: ContestAllowed;
    current: { level: InvasionLevelName; started: ContestTime; won: boolean | null } | null;
  };
};

export type GeneralCandidate = {
  index: number;
  name: string;
  sex: 'MALE' | 'FEMALE';
  stats: { leadership: number; strength: number; intel: number; politics?: number; charm?: number };
  specialty: string;
  proficiency: { name: string; value: number; grade: string }[];
  /** 같은 이름의 장수가 이미 있으면 고를 수 없다. */
  taken: boolean;
};
export type CandidateBoard = {
  enabled: true;
  worldId: string;
  window: number;
  /** 새 후보로 바뀌는 때다. */
  changes: ContestTime;
  rows: GeneralCandidate[];
};

export const SURVEY_REVEALS = { after_vote: '투표한 뒤', after_end: '설문이 끝난 뒤' } as const;
export type SurveyReveal = keyof typeof SURVEY_REVEALS;
export type SurveyItem = {
  id: number;
  /** 설문 내용을 고칠 때마다 1씩 오른다. 투표할 때 본 값을 함께 보낸다. */
  revision: number;
  title: string;
  body: string;
  options: string[];
  /** 고를 수 있는 수다. 0이면 제한이 없다. */
  multiple: number;
  reveal: SurveyReveal;
  createdAt: string;
  endsAt: string | null;
  open: boolean;
  /** 내 장수가 고른 항목이다. 아직 투표하지 않았으면 null이다. */
  mine: number[] | null;
  voters: number;
  /** 결과를 보일 때만 값이 있다. */
  counts: number[] | null;
  comments: number;
};
export type SurveyBoard = {
  worldId: string;
  admin: boolean;
  me: { generalId: number; name: string } | null;
  /** 투표하면 받는 금이다. 끝난 월드에는 보상이 없다. */
  gold: number | null;
  rows: SurveyItem[];
};
export type SurveyComment = { id: number; name: string; nation: string | null; text: string; createdAt: string };
