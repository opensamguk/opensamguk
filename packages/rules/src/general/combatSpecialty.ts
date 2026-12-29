import { BALANCE } from '../balance';

type Specialty = {
  description: string;
  armType?: number;
  dealt?: readonly [attacking: number, defending: number];
  taken?: readonly [attacking: number, defending: number];
  wallDamage?: number;
  regional?: boolean;
  avoid?: number;
  // 부상 판정과 저격 부상을 받지 않는다.
  injuryImmune?: true;
  // 공격할 때 더하는 교전 단계 수
  attackPhases?: number;
  // 대등하거나 유리한 병종을 공격하면 한쪽이 물러날 때까지 이어 싸운다.
  charge?: true;
  counterTactics?: number;
  snipe?: { chance: number; morale: number; injury: readonly [min: number, max: number] };
  // 첫 교전 단계에서 상대의 공격, 회피, 필살, 전투계략을 막고 사기를 이만큼 깎는다.
  intimidate?: number;
  rage?: true;
  // 교전 단계마다 치료할 확률
  heal?: number;
  leadershipPercent?: number;
  // 승리 수의 로그에 비례해 피해가 늘고 받는 피해가 준다.
  veteran?: true;
  // 새 병사의 훈련과 사기 [징병, 모병]. 이 값이 있으면 모집할 때 도시 인구를 쓰지 않고, 그 병사는 해산해도 인구로 돌아가지 않는다.
  recruitTraining?: readonly [conscript: number, recruit: number];
  stratagemBonus?: number;
};

// core2026 c81d304, packages/logic/src/actionModules/traits/war와 war/triggers (MIT).
const specialties: Readonly<Record<string, Specialty>> = {
  보병: {
    description: '보병 징병과 모병 비용 10% 감소, 공격 시 받는 피해 10% 감소, 수비 시 20% 감소',
    armType: 1,
    taken: [0.9, 0.8],
  },
  궁병: { description: '궁병 징병과 모병 비용 10% 감소, 회피 확률 20%p 증가', armType: 2, avoid: 0.2 },
  기병: {
    description: '기병 징병과 모병 비용 10% 감소, 공격 피해 20% 증가, 수비 중 가하는 피해 10% 증가',
    armType: 3,
    dealt: [1.2, 1.1],
  },
  귀병: { description: '창극병 징병과 모병 비용 10% 감소, 전투계략 성공 확률 20%p 증가, 창극병 숙련 가산', armType: 4 },
  공성: { description: '차병 징병과 모병 비용 10% 감소, 성벽에 가하는 피해 100% 증가', armType: 5, wallDamage: 2 },
  견고: {
    description: '상대 필살 확률 20%p, 상대 전투계략 성공 확률 10%p 감소, 부상 없음, 받는 피해 10% 감소',
    taken: [0.9, 0.9],
    injuryImmune: true,
  },
  돌격: {
    description: '공격 시 대등하거나 유리한 병종과는 퇴각 전까지 전투, 교전 단계 2 증가, 피해 5% 증가',
    dealt: [1.05, 1],
    attackPhases: 2,
    charge: true,
  },
  필살: { description: '필살 확률 30%p 증가, 필살 피해 증가와 대상 회피 차단' },
  무쌍: {
    description:
      '피해 5% 증가, 받는 피해 2% 감소, 공격 시 필살 확률 10%p 증가. 승리가 쌓이면 피해가 더 늘고 받는 피해가 더 준다(10승 피해 5%, 40승 15% 추가)',
    dealt: [1.05, 1.05],
    taken: [0.98, 0.98],
    veteran: true,
  },
  신산: {
    description: '계략 성공 확률 10%p 증가, 전투계략 시도와 성공 확률 20%p 증가',
    stratagemBonus: 0.1,
  },
  환술: { description: '전투계략 성공 확률 10%p 증가, 성공 피해 30% 증가' },
  반계: {
    description: '상대 전투계략 성공 확률 10%p 감소, 상대 전투계략을 40% 확률로 되돌림, 반목 피해 60%에서 150%로 증가',
    counterTactics: 0.4,
  },
  척사: {
    description: '지역 제한 병종 상대 피해 20% 증가, 받는 피해 20% 감소',
    dealt: [1.2, 1.2],
    taken: [0.8, 0.8],
    regional: true,
  },
  격노: {
    description:
      '상대가 필살을 쓰면 격노, 회피하면 25% 확률로 격노. 공격 중 격노하면 절반 확률로 교전 단계 1 증가, 격노할 때마다 피해 20% 누적',
    rage: true,
  },
  위압: { description: '첫 교전 단계에 상대의 공격과 회피를 막고 사기 5 감소', intimidate: 5 },
  의술: {
    description:
      '매 턴 자신과 같은 도시 장수(50% 확률)의 부상 회복, 교전 단계마다 40% 확률로 부상을 고치고 받는 피해 30% 감소',
    heal: 0.4,
  },
  저격: {
    description: '새 상대와 싸울 때 50% 확률로 저격, 성공하면 사기 20 증가',
    snipe: { chance: 0.5, morale: 20, injury: [20, 40] },
  },
  집중: { description: '전투계략 성공 피해 50% 증가' },
  징병: {
    description:
      '징병한 병사는 훈련과 사기 70, 모병한 병사는 84. 통솔 25% 증가, 인구를 줄이지 않고 모집하며 그 병사는 해산해도 인구로 돌아가지 않음',
    leadershipPercent: 25,
    recruitTraining: [70, 84],
  },
  신중: { description: '전투계략 성공 확률 100%' },
  // 아래 여섯은 우리 게임이 더했다(D-121). 갈래는 후삼국지11의 특기에서 골랐고 효과는 위의 틀로 새로 정했다.
  연격: { description: '공격 시 교전 단계 1 증가, 피해 5% 증가', dealt: [1.05, 1.05], attackPhases: 1 },
  수성: { description: '받는 피해가 공격 시 5%, 수비 시 25% 감소', taken: [0.95, 0.75] },
  유격: { description: '회피 확률 15%p 증가, 공격 피해 5% 증가', dealt: [1.05, 1], avoid: 0.15 },
  명철: {
    description: '상대 전투계략을 25% 확률로 되돌림, 받는 피해 5% 감소',
    taken: [0.95, 0.95],
    counterTactics: 0.25,
  },
  용맹: { description: '공격 피해 12% 증가, 수비 중 가하는 피해 8% 증가', dealt: [1.12, 1.08] },
  호신: { description: '부상 없음, 받는 피해 8% 감소', taken: [0.92, 0.92], injuryImmune: true },
};

export const combatSpecialtyNames = Object.keys(specialties);
export function combatSpecialtyKey(general: { special: string | null; combatSpecial?: string | null }) {
  return general.combatSpecial === undefined ? general.special : general.combatSpecial;
}

// wins는 무쌍에만 쓴다. 원작처럼 승리 수를 5로 나눈 값의 로그 2에 따라 피해가 1/20, 받는 피해가 1/50씩 바뀐다.
export function combatSpecialty(key: string | null | undefined, wins = 0) {
  const name = key?.replace(/^che_/, '');
  if (!name || !Object.hasOwn(specialties, name)) return undefined;
  const specialty = { name, ...specialties[name]! };
  if (!specialty.veteran) return specialty;
  const growth = Math.log2(Math.max(1, wins / 5));
  const [attack, defend] = specialty.dealt ?? [1, 1];
  const [takenAttacking, takenDefending] = specialty.taken ?? [1, 1];
  return {
    ...specialty,
    dealt: [attack + growth / 20, defend + growth / 20] as const,
    taken: [Math.max(0, takenAttacking - growth / 50), Math.max(0, takenDefending - growth / 50)] as const,
  };
}
export type CombatSpecialty = NonNullable<ReturnType<typeof combatSpecialty>>;

type SpecialtyOwner = { special: string | null; combatSpecial?: string | null };

// 장수가 싸움에 가져가는 전투 특기. 쌓은 승리까지 반영한다.
export function fightingSpecialty(general: SpecialtyOwner & { battleWins?: number }) {
  return combatSpecialty(combatSpecialtyKey(general), general.battleWins);
}

export const storedBattleWins = (wins: number | null | undefined) => (wins ? { battleWins: wins } : {});
export function addBattleWin(general: { battleWins?: number }) {
  general.battleWins = Math.min(2_147_483_647, (general.battleWins ?? 0) + 1);
}

// 지휘 병력과 훈련에 쓰는 통솔. 특기 가산은 타고난 통솔에만 붙는다.
export function commandLeadership(general: SpecialtyOwner & { leadership: number }) {
  return general.leadership + specialtyLeadership(general);
}

export function specialtyLeadership(general: SpecialtyOwner & { leadership: number }) {
  const percent = combatSpecialty(combatSpecialtyKey(general))?.leadershipPercent ?? 0;
  return Math.floor((general.leadership * percent) / 100);
}

// 새 병사의 훈련과 사기는 징병 특기가 정한 값이고, 특기가 없으면 징병 40, 모병 70이다.
export function recruitedForce(general: SpecialtyOwner, forced: boolean) {
  const training = combatSpecialty(combatSpecialtyKey(general))?.recruitTraining;
  return {
    drill: training?.[forced ? 0 : 1] ?? (forced ? BALANCE.CONSCRIPT_DRILL : BALANCE.RECRUIT_DRILL),
    usesPopulation: !training,
  };
}
