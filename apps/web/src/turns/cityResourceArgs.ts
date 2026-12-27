const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
export type PreparationTarget = 'unit' | 'city';
const hasUnitId = (variant: unknown) => 'unitId' in record(record(variant).properties);
const isTargetCity = (variant: unknown) => record(record(record(variant).properties).target).const === 'city';
// 도시 수비병 갈래. 훈련과 사기는 target: 'city'로 가르고, 모병과 징병은 부곡 갈래(unitId가 있는 갈래)와 나란한
// unitId 없는 갈래가 도시 수비병 모병이다(packages/rules/src/cityResources/commands.ts의 union).
function cityVariant(variants: unknown[]): unknown {
  return (
    variants.find(isTargetCity) ??
    (variants.some(hasUnitId) ? variants.find((variant) => !hasUnitId(variant) && !isTargetCity(variant)) : undefined)
  );
}
// 도시 수비병 갈래가 target: 'city'로 가르는 갈래인지 본다(훈련, 사기). 모병, 징병의 도시 갈래는 target을 받지 않는다.
export function cityBranchUsesTarget(schema: unknown): boolean {
  const variants = record(schema).anyOf;
  return Array.isArray(variants) && variants.some(isTargetCity);
}
// 서버 schema에 도시 수비병 갈래가 있는지 본다. 어떤 명령이 갈래를 갖는지는 서버 명령 계약이 정하고
// 화면은 명령 키 목록을 따로 두지 않는다 (T4-92·AC-P2-35 레이어 분리).
export function hasCityBranch(schema: unknown): boolean {
  const variants = record(schema).anyOf;
  return Array.isArray(variants) && cityVariant(variants) !== undefined;
}
// 고른 갈래의 입력 schema. 도시 자원 판이 아니거나(월드 규칙을 받기 전 포함) 알 수 없는 union이면 null로 입력을 막는다.
// 도시 수비병을 골랐는데 서버 schema에 그 갈래가 없어도 null이다.
export function cityPreparationSchema(schema: unknown, target: PreparationTarget) {
  const variants = record(schema).anyOf;
  if (!Array.isArray(variants)) return target === 'city' ? null : schema;
  if (!hasCityBranch(schema)) return null;
  const selected = target === 'city' ? cityVariant(variants) : variants.find(hasUnitId);
  if (!selected) return null;
  if (target === 'unit') return selected;
  const branch = record(selected),
    properties = { ...record(branch.properties) };
  delete properties.target;
  return {
    ...branch,
    properties,
    required: Array.isArray(branch.required) ? branch.required.filter((key) => key !== 'target') : [],
  };
}
export function cityPreparationNote(key: string, target: PreparationTarget): string | null {
  if (key === 'recruit' || key === 'conscript')
    return target === 'city'
      ? '현재 도시의 금과 인구로 도시 수비병을 모읍니다. 도시 금이 모자라면 내 금으로 보탭니다. 부곡에 바로 들어가지는 않습니다. 비용과 민심은 사전 검사에 나옵니다.'
      : '현재 도시의 금과 인구로 고른 부곡(새 부곡 또는 내 부곡)에 병력을 모읍니다. 도시 금이 모자라면 내 금으로 보탭니다. 비용과 민심은 사전 검사에 나옵니다.';
  if (key === 'train' || key === 'morale')
    return target === 'city'
      ? '현재 도시의 금으로 고른 병종의 도시 수비병을 가다듬습니다. 도시 금이 모자라면 내 금으로 보탭니다. 개인 예약 한 칸을 씁니다.'
      : '개인 금으로 기존 부곡을 가다듬습니다. 도시 금과 수비병은 그대로입니다.';
  return null;
}
