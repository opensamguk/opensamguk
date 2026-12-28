// 출처: core2026 81e101ff, packages/logic/src/tournament/battle.ts (MIT, resources/NOTICE.md).
import type { Rng } from '@opensamguk/shared';

export const TOURNAMENT_EVENTS = ['total', 'leadership', 'strength', 'intel'] as const;
export type TournamentEvent = (typeof TOURNAMENT_EVENTS)[number];
/** 조별 경기는 10합, 16강부터는 100합까지다. */
export const TOURNAMENT_MAX_PHASES = { group: 10, knockout: 100 } as const;
export const TOURNAMENT_MAX_LEVEL = 255;

export interface TournamentFighter {
  leadership: number;
  strength: number;
  intel: number;
  level: number;
}
export interface TournamentExchange {
  phase: number;
  attackerEnergy: number;
  defenderEnergy: number;
  attackerDamage: number;
  defenderDamage: number;
  attackerFury: boolean;
  defenderFury: boolean;
}
export interface TournamentMatchResult {
  result: 'attacker' | 'defender' | 'draw';
  initialEnergy: { attacker: number; defender: number };
  /** 모두 더해 입은 피해다. */
  totalDamage: { attacker: number; defender: number };
  exchanges: readonly TournamentExchange[];
}

type StatHolder = Pick<TournamentFighter, 'leadership' | 'strength' | 'intel'>;
/** 자리를 뽑거나 표에 적는 능력치다. 전력전은 세 능력치의 합이다. */
export const tournamentStat = (event: TournamentEvent, row: StatHolder): number =>
  event === 'total' ? row.leadership + row.strength + row.intel : row[event];
const battleStat = (event: TournamentEvent, row: StatHolder): number =>
  event === 'total' ? tournamentStat(event, row) * (7 / 15) : row[event];

/** 명성으로 센 레벨이다. 원작의 장수 레벨과 같은 식이다. */
export const tournamentLevel = (experience: number): number =>
  Math.max(
    0,
    Math.min(TOURNAMENT_MAX_LEVEL, Math.trunc(experience < 1000 ? experience / 100 : Math.sqrt(experience / 10))),
  );
const levelRatio = (left: number, right: number): number =>
  left >= right ? 1 + Math.log10(1 + left - right) / 10 : 1 - Math.log10(1 + right - left) / 10;

export function resolveTournamentMatch(
  input: {
    event: TournamentEvent;
    kind: keyof typeof TOURNAMENT_MAX_PHASES;
    attacker: TournamentFighter;
    defender: TournamentFighter;
  },
  rng: Rng,
): TournamentMatchResult {
  const { event, attacker, defender } = input;
  for (const row of [attacker, defender])
    if ([row.leadership, row.strength, row.intel, row.level].some((value) => !Number.isSafeInteger(value) || value < 0))
      throw new Error('경기 능력치와 레벨은 0 이상의 정수여야 합니다.');
  const attack = battleStat(event, attacker);
  const defend = battleStat(event, defender);
  // 원작은 수비 쪽에도 공격 쪽에서 본 비율을 곱한다.
  const ratio = levelRatio(attacker.level, defender.level);
  const initialEnergy = { attacker: Math.round(attack * ratio * 10), defender: Math.round(defend * ratio * 10) };
  let attackerEnergy = initialEnergy.attacker;
  let defenderEnergy = initialEnergy.defender;
  const totalDamage = { attacker: 0, defender: 0 };
  const exchanges: TournamentExchange[] = [];
  const done = (result: TournamentMatchResult['result']): TournamentMatchResult => ({
    result,
    initialEnergy,
    totalDamage,
    exchanges,
  });

  for (let phase = 1; phase <= TOURNAMENT_MAX_PHASES[input.kind]; phase++) {
    let attackerDamage = Math.round((defend * (rng.int(0, 21) + 90)) / 130);
    let defenderDamage = Math.round((attack * (rng.int(0, 21) + 90)) / 130);
    if (attack >= rng.int(0, 100)) defenderDamage += Math.round((attack * (rng.int(0, 41) + 10)) / 130);
    if (defend >= rng.int(0, 100)) attackerDamage += Math.round((defend * (rng.int(0, 41) + 10)) / 130);

    let attackerFury = false;
    let defenderFury = false;
    let attackerFactor = 1;
    let defenderFactor = 1;
    if (initialEnergy.attacker / 5 > attackerEnergy && attackerDamage > defenderDamage && attack >= rng.int(0, 300)) {
      defenderFactor = Math.round((rng.int(0, 301) + 200) / 100);
      attackerFury = true;
    }
    if (initialEnergy.defender / 5 > defenderEnergy && defenderDamage > attackerDamage && defend >= rng.int(0, 300)) {
      attackerFactor = Math.round((rng.int(0, 301) + 200) / 100);
      defenderFury = true;
    }
    attackerDamage = Math.round(attackerDamage * attackerFactor);
    defenderDamage = Math.round(defenderDamage * defenderFactor);

    if (phase === 1) {
      if (attack * 0.9 > defend && attack >= rng.int(0, 400))
        defenderDamage += Math.round((attack * (rng.int(0, 31) + 70)) / 100);
      if (defend * 0.9 > attack && defend >= rng.int(0, 400))
        attackerDamage += Math.round((defend * (rng.int(0, 31) + 70)) / 100);
    } else {
      if (!attackerFury && attack >= rng.int(0, 1000))
        defenderDamage += Math.round((attack * (rng.int(0, 31) + 20)) / 100);
      if (!defenderFury && defend >= rng.int(0, 1000))
        attackerDamage += Math.round((defend * (rng.int(0, 31) + 20)) / 100);
    }
    attackerEnergy -= attackerDamage;
    defenderEnergy -= defenderDamage;
    totalDamage.attacker += attackerDamage;
    totalDamage.defender += defenderDamage;
    exchanges.push({
      phase,
      attackerEnergy,
      defenderEnergy,
      attackerDamage,
      defenderDamage,
      attackerFury,
      defenderFury,
    });
    if (attackerEnergy <= 0 && defenderEnergy <= 0) {
      if (input.kind === 'group') return done('draw');
      return done(attackerEnergy > defenderEnergy ? 'attacker' : 'defender');
    }
    if (attackerEnergy <= 0) return done('defender');
    if (defenderEnergy <= 0) return done('attacker');
  }
  // 16강부터도 100합 안에 끝나지 않으면 비긴다. 다음 순서에 다시 붙는다.
  return done('draw');
}
