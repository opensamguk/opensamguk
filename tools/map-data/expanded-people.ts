import type { ScenarioResource } from '../../packages/rules/src/world/resources';

// 원본 시나리오의 인물 자료를 사서에 맞춘다(D-124, 큰 지도 4판).
// 1. 능력치 다섯이 모두 같고 이름도 같은데 한쪽만 "사마의(161년생)"처럼 생년 꼬리가 붙은 줄은 같은 사람을 두 번
//    적은 것이다. 사서의 생몰년이 있는 줄을 남기고, 벼슬이 있는 쪽의 소속을 쓴다.
// 2. 촉의 군주는 유선(劉禅)이다. 제갈량, 강유, 유선의 아들 유선(劉璿)이 군주로 적힌 판을 바로잡는다.
// 3. 노숙은 217년에 죽을 때까지 손권의 장수였다.
type General = ScenarioResource['general'][number];
const NAME = 1,
  NATION = 3,
  CITY = 4,
  LEVEL = 8;
const RULER = 12;
const BIRTH_TAG = /^(.+)\(\d+년생\)$/u;
const baseName = (name: string) => name.replace(/\(.*\)$/u, '');
/** 위의 낙양에 적힌 줄은 자리만 채운 것이다. 유약(留略)은 오의 장수다. */
const KEEP_OWN_PLACE = new Set(['유약(留略)']);
const move = (to: General, from: General) => {
  const row = [...to] as unknown[];
  for (const at of [NATION, CITY, LEVEL]) row[at] = from[at];
  return row as General;
};

export function correctExpandedPeople(source: ScenarioResource): ScenarioResource {
  const general = [...source.general];
  const abilities = (source.generalStats ?? []).map((row) => JSON.stringify(row.stats));
  const dropped = new Set<number>();
  const name = (index: number) => String(general[index]![NAME]);

  const twins = new Map<string, number[]>();
  general.forEach((_, index) => {
    const key = `${baseName(name(index))} ${abilities[index]}`;
    twins.set(key, [...(twins.get(key) ?? []), index]);
  });
  for (const rows of twins.values()) {
    const seen = new Set<string>();
    for (const index of rows) {
      const text = JSON.stringify(general[index]);
      if (seen.has(text)) dropped.add(index);
      seen.add(text);
    }
    const left = rows.filter((index) => !dropped.has(index));
    const tagged = left.filter((index) => BIRTH_TAG.test(name(index)));
    const known = left.filter((index) => !BIRTH_TAG.test(name(index)));
    if (tagged.length !== 1 || known.length !== 1) continue;
    const [copy, real] = [tagged[0]!, known[0]!];
    if (Number(general[copy]![LEVEL]) > Number(general[real]![LEVEL]) && !KEEP_OWN_PLACE.has(name(real)))
      general[real] = move(general[real]!, general[copy]!);
    dropped.add(copy);
  }

  const find = (wanted: string) => general.findIndex((row, index) => row[NAME] === wanted && !dropped.has(index));
  const nation = source.nation.map((row) => [...row] as typeof row);
  const emperor = find('유선(劉禅)');
  if (emperor >= 0)
    for (const wanted of ['유선(劉璿)', '제갈량', '강유']) {
      const other = find(wanted);
      if (other < 0 || general[other]![LEVEL] !== RULER || general[other]![NATION] !== general[emperor]![NATION])
        continue;
      const [a, b] = [general[emperor]!, general[other]!];
      general[emperor] = move(a, b);
      // 물러난 쪽은 있던 도시에 그대로 둔다.
      general[other] = b.map((value, at) => (at === LEVEL ? 1 : value)) as General;
      nation[Number(a[NATION]) - 1]![0] = '유선';
    }
  const lu = find('노숙(魯粛)');
  const sun = nation.findIndex((row) => row[0] === '손권') + 1;
  if (lu >= 0 && sun && source.startYear >= 210 && source.startYear <= 217 && general[lu]![NATION] === 0)
    general[lu] = move(general[lu]!, general[find('손권')]!).map((value, at) => (at === LEVEL ? 1 : value)) as General;

  const kept = general.flatMap((_, index) => (dropped.has(index) ? [] : [index]));
  return {
    ...source,
    nation,
    general: kept.map((index) => general[index]!),
    ...(source.generalStats
      ? { generalStats: kept.map((index, at) => ({ ...source.generalStats![index]!, generalId: at + 1 })) }
      : {}),
  };
}
