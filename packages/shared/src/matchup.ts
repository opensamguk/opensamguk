// 병종 상성. 전투 계산과 병종 고르기 화면이 함께 읽는다.
type Coef = Readonly<Record<string, number>> | readonly unknown[];
interface Unit {
  readonly id: number;
  readonly armType: number;
  readonly attackCoef: Coef;
  readonly defenceCoef: Coef;
  readonly requirements?: readonly { readonly kind: string }[] | undefined;
}

export function coefficient(table: Coef, target: Pick<Unit, 'id' | 'armType'>, idFirst: boolean) {
  if (Array.isArray(table)) return 1;
  const values = table as Readonly<Record<string, number>>;
  // 기존 월드는 사용자 병종의 ID 계수도 당시처럼 건너뛴다.
  return (idFirst ? values[String(target.id)] : undefined) ?? values[String(target.armType)] ?? 1;
}

/** 가장 작은 배율과 가장 큰 배율. 같은 병과라도 병종마다 계수가 다를 수 있다. */
export type MatchupRange = readonly [min: number, max: number];
export interface ArmMatchup {
  armType: number;
  /** 이 병종이 그 병과에게 주는 피해의 배율. */
  dealt: MatchupRange;
  /** 이 병종이 그 병과에게서 받는 피해의 배율. */
  taken: MatchupRange;
}

/**
 * 고른 병종이 병과마다 주고받는 피해의 상성 배율이다. 전투처럼 때리는 쪽의 공격 계수에 맞는 쪽의 방어 계수를 곱한다.
 * 성벽과 뽑을 수 없는 병종은 뺀다.
 */
export function armMatchups(unitSet: { readonly crewTypes: readonly Unit[] }, unitId: number): ArmMatchup[] {
  const me = unitSet.crewTypes.find((unit) => unit.id === unitId);
  if (!me) return [];
  const others = unitSet.crewTypes.filter(
    (unit) => unit.armType !== 0 && !unit.requirements?.some(({ kind }) => kind === 'impossible'),
  );
  const hit = (from: Unit, to: Unit) =>
    coefficient(from.attackCoef, to, true) * coefficient(to.defenceCoef, from, true);
  const range = (values: number[]): MatchupRange => [Math.min(...values), Math.max(...values)];
  return [...new Set(others.map((unit) => unit.armType))]
    .sort((a, b) => a - b)
    .map((armType) => {
      const foes = others.filter((unit) => unit.armType === armType);
      return {
        armType,
        dealt: range(foes.map((foe) => hit(me, foe))),
        taken: range(foes.map((foe) => hit(foe, me))),
      };
    });
}
