import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LORE_FILES } from './lore';

// 사료집 자료 검사 (D-120). 형식, 서로 가리키는 이름, 글 규칙을 본다.
const read = (path: string): unknown =>
  JSON.parse(readFileSync(new URL(`../../../resources/${path}`, import.meta.url), 'utf8'));
const lore = {
  sites: LORE_FILES.sites.parse(read('lore/sites.json')).sites,
  landmarks: LORE_FILES.landmarks.parse(read('lore/landmarks.json')).landmarks,
  chronology: LORE_FILES.chronology.parse(read('lore/chronology.json')).chronology,
  terms: LORE_FILES.terms.parse(read('lore/terms.json')).terms,
  events: LORE_FILES.events.parse(read('lore/events.json')).events,
  people: LORE_FILES.people.parse(read('lore/people.json')).people,
  intros: LORE_FILES.intros.parse(read('lore/intros.json')).intros,
};
const twice = (values: string[]) => values.filter((value, index) => values.indexOf(value) !== index);
const texts = [
  ...Object.values(lore.sites),
  ...lore.landmarks,
  ...lore.chronology,
  ...lore.terms,
  ...lore.events,
  ...Object.values(lore.intros),
].map((row) => row.text);

describe('사료집 자료', () => {
  it('큰 지도의 거점마다 연혁이 하나씩 있다', () => {
    const map = read('map/san10-expanded-descriptions.json') as { descriptions: Record<string, string> };
    expect(Object.keys(lore.sites).sort()).toEqual(Object.keys(map.descriptions).sort());
    expect(twice(Object.values(lore.sites).map((site) => site.name))).toEqual([]);
  });
  it('명승과 사건은 있는 거점과 인물만 가리킨다', () => {
    const places = [...lore.landmarks.map((row) => row.site), ...lore.events.flatMap((row) => row.sites)];
    expect(places.filter((id) => !(id in lore.sites))).toEqual([]);
    const names = [
      ...lore.events.flatMap((row) => row.people),
      ...Object.keys(lore.intros),
      ...Object.values(lore.people).flatMap((row) => row.sworn ?? []),
    ];
    expect(names.filter((name) => !(name in lore.people))).toEqual([]);
  });
  it('이름과 글이 겹치지 않고 해가 순서대로다', () => {
    expect(twice(lore.events.map((row) => row.name))).toEqual([]);
    expect(twice(lore.terms.map((row) => row.name))).toEqual([]);
    expect(twice(texts)).toEqual([]);
    for (const rows of [lore.chronology, lore.events])
      expect(rows.map((row) => row.year)).toEqual(rows.map((row) => row.year).sort((a, b) => a - b));
  });
  it('AC-INT-32-7 아버지 링크는 관계표가 아는 그 사람을 가리킨다', () => {
    const table = JSON.parse(
      readFileSync(new URL('../../rules/src/relations/people.json', import.meta.url), 'utf8'),
    ) as { people: [string, number][]; parent: [number, number][] };
    const bare = (name: string) => name.replace(/\(.*\)/, '');
    const listed = new Set(Object.entries(lore.people).map(([name, { birth }]) => `${bare(name)} ${birth}`));
    const wrong = Object.entries(lore.people).flatMap(([name, person]) => {
      const { father } = person;
      if (!father) return [];
      const known = table.parent
        .filter(([, child]) => table.people[child]![0] === bare(name) && table.people[child]![1] === person.birth)
        .map(([parent]) => table.people[parent]!)
        // 사료집에 없는 사람은 링크로 가리킬 수 없다.
        .filter(([parent, birth]) => parent === bare(father) && listed.has(`${parent} ${birth}`));
      return known.length && !known.some(([, birth]) => lore.people[father]?.birth === birth) ? [[name, father]] : [];
    });
    expect(wrong).toEqual([]);
    expect(lore.people['사마소']!.father).toBe('사마의(司馬懿)');
  });
  it('기록한 인물은 태어난 해가 죽은 해보다 앞선다', () => {
    expect(Object.entries(lore.people).filter(([, row]) => row.birth > row.death)).toEqual([]);
  });
  it('가운뎃점과 장수 이름의 한자 괄호를 쓰지 않는다', () => {
    expect(texts.filter((text) => /[·—–]|[（(][一-鿿]+[)）]|\s{2}/u.test(text))).toEqual([]);
  });
});
