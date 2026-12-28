import type { LorePerson, LoreSite } from '@opensamguk/shared/lore';
import { displayName } from '../game/names';
import { josa } from '../mapEditor/josa';

// 사료집의 순수 함수. 월드 상태는 읽지 않는다. 여기 나오는 것은 누구나 보는 역사 자료다.
export const LORE_TABS = [
  { tab: 'people', label: '인물' },
  { tab: 'places', label: '도시와 명승' },
  { tab: 'years', label: '연표' },
  { tab: 'terms', label: '용어와 사건' },
] as const;
export type LoreTab = (typeof LORE_TABS)[number]['tab'];
/** name은 인물 이름이나 도시 이름이다. */
export type LoreSearch = { tab: LoreTab; name?: string };
export function parseLoreSearch(search: Record<string, unknown>): LoreSearch {
  const tab = LORE_TABS.find((item) => item.tab === search.tab)?.tab ?? 'people';
  // 이름이 숫자뿐이면 주소 해석기가 숫자로 바꾼다.
  const name = typeof search.name === 'string' ? search.name.trim().slice(0, 40) : '';
  return name && (tab === 'people' || tab === 'places') ? { tab, name } : { tab };
}

const INITIALS = [...'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ'];
const PLAIN: Record<string, string> = { ㄲ: 'ㄱ', ㄸ: 'ㄷ', ㅃ: 'ㅂ', ㅆ: 'ㅅ', ㅉ: 'ㅈ' };
export const INITIAL_FILTERS = INITIALS.filter((letter) => !(letter in PLAIN));
export function initialOf(name: string): string {
  const letter = INITIALS[Math.floor((name.charCodeAt(0) - 0xac00) / 588)] ?? '';
  return PLAIN[letter] ?? letter;
}

const flat = (value: string) => value.replace(/\s+/g, '').toLowerCase();
/** 띄어쓰기를 무시하고 글 안에서 찾는다. */
export const matches = (query: string, ...fields: Array<string | undefined>) =>
  fields.some((field) => field !== undefined && flat(field).includes(flat(query)));

/** 이름이 그대로 있으면 그것을, 없으면 괄호를 뗀 이름이 하나로 정해질 때만 그 인물을 고른다. */
export function findPerson(people: Record<string, LorePerson>, name: string): string[] {
  if (Object.hasOwn(people, name)) return [name];
  const shown = displayName(name);
  return Object.keys(people).filter((key) => displayName(key) === shown);
}

/** 도시 이름으로 거점을 찾는다. 작은 지도의 다른 이름도 본다. */
export const findSite = (sites: Record<string, LoreSite>, name: string) =>
  Object.entries(sites).find(([, site]) => site.name === name || site.also === name);

export const lifeText = (person: LorePerson) => `${person.birth}~${person.death}`;

const list = (names: readonly string[]) => names.map(displayName).join(', ');

/** 표의 사실로 만드는 글. 소개가 있는 인물에는 붙이지 않는다. */
export function factText(name: string, person: LorePerson): string {
  const lines: string[] = [];
  const shown = displayName(name);
  if (person.home)
    lines.push(
      `${josa(shown, '은/는')} ${person.home} 사람이다.${person.courtesy ? ` 자는 ${person.courtesy}라고 했다.` : ''}`,
    );
  else if (person.courtesy) lines.push(`${shown}의 자는 ${person.courtesy}다.`);
  if (person.father) lines.push(`${displayName(person.father)}의 자식으로 나온다.`);
  if (person.served)
    lines.push(
      person.served.length === 1
        ? `역사 시나리오에서는 ${list(person.served)} 세력에 있다.`
        : `역사 시나리오에서는 ${list(person.served)} 순서로 여러 세력에 나온다.`,
    );
  if (lines.length === 0) lines.push(`${josa(shown, '은/는')} 이름과 생몰년만 전한다.`);
  return lines.join(' ');
}
