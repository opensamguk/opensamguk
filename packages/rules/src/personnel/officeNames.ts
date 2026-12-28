// 관직 이름의 자료. 이름을 고칠 때는 이 파일만 고친다 (D-119).
// 출처: 후한서 백관지(지 24~28), 삼국지, 진서 직관지, 송서 백관지. 자리 수와 번호는 core2026 df6c926과 같다.

/** 나라 등급 이름. 세력의 크기를 나타낸다. */
export const nationTitles = ['방랑군', '호족', '군벌', '자사', '주목', '공', '왕', '황제'] as const;

/** 등급마다 12번(군주)부터 차례로 적은 자리 이름. 짝수 번호는 무관, 홀수 번호는 문관이나 모사다. */
export const courtTitles: readonly (readonly string[])[] = [
  ['두목', '부두목'],
  ['태수', '군승'],
  ['장군', '장사', '사마', '종사중랑'],
  ['자사', '별가', '병조종사', '치중'],
  ['주목', '별가', '도독', '치중', '사마', '종사중랑'],
  ['공', '장사', '중령군', '군사', '중호군', '동조연'],
  ['왕', '상국', '전장군', '상서령', '좌장군', '시중', '우장군', '어사대부'],
  ['황제', '태부', '표기장군', '태위', '거기장군', '사공', '위장군', '상서령'],
];

// core2026 df6c926, app/game-frontend/src/utils/nationFormat.ts. MIT (c) 2025 devsam.
// 이름을 바꾸기 전에 남은 임명 기록을 다시 돌릴 때만 쓴다.
const formerCourtTitles: readonly (readonly string[])[] = [
  ['두목', '부두목'],
  ['영주', '참모'],
  ['군벌', '참모', '비장군', '부참모'],
  ['주자사', '주부', '편장군', '간의대부'],
  ['주목', '태사령', '아문장군', '낭중', '호군', '종사중랑'],
  ['공', '광록대부', '안국장군', '집금오', '파로장군', '소부'],
  ['왕', '광록훈', '좌장군', '상서령', '우장군', '중서령', '전장군', '비서령'],
  ['황제', '승상', '표기장군', '사공', '거기장군', '태위', '위장군', '사도'],
];
const formerLocalTitles: Readonly<Record<number, string>> = { 2: '종사', 3: '군사', 4: '태수' };

export const formerOfficeTitle = (nationLevel: number, officerLevel: number): string | null =>
  formerLocalTitles[officerLevel] ?? formerCourtTitles[nationLevel]?.[12 - officerLevel] ?? null;

interface NationNames {
  names: readonly string[];
  /** 등급, 자리 번호 순서로 찾는다. 적지 않은 자리는 기본 이름을 쓴다. */
  court?: Readonly<Record<number, Readonly<Record<number, string>>>>;
  /** 황제국 수도의 지방관(4번) 이름. */
  imperialCapital?: string;
}
const nationNames: readonly NationNames[] = [
  { names: ['조조', '조비', '조예', '위'], court: { 5: { 9: '군사좨주' }, 7: { 11: '상국' } } },
  {
    names: ['유비', '유선', '촉', '촉한', '계한'],
    court: { 2: { 9: '군사중랑장' }, 4: { 7: '군사중랑장' }, 6: { 11: '태부' } },
  },
  {
    names: ['손견', '손책', '손권', '오'],
    court: { 2: { 10: '중호군', 9: '찬군교위' }, 7: { 10: '상대장군', 8: '좌대사마', 6: '우대사마' } },
  },
  { names: ['원소', '원상', '원담'], court: { 4: { 11: '감군', 7: '별가' } } },
  { names: ['원술'], imperialCapital: '회남윤' },
];
const nationNamesOf = (name: string | undefined) =>
  name === undefined ? undefined : nationNames.find((entry) => entry.names.includes(name));

export function courtOfficeTitle(nationLevel: number, officerLevel: number, nationName?: string): string | null {
  const title = courtTitles[nationLevel]?.[12 - officerLevel];
  if (title === undefined) return null;
  return nationNamesOf(nationName)?.court?.[nationLevel]?.[officerLevel] ?? title;
}

export type LocalOfficeLevel = 2 | 3 | 4;
export interface OfficeCity {
  cityKey: number;
  name: string;
  level: number;
  region: number;
}
export interface OfficeNation {
  level: number;
  name?: string;
  capitalCityKey?: number | null;
}
type LocalTitles = Readonly<Record<LocalOfficeLevel, string>>;

const commandery: LocalTitles = { 4: '태수', 3: '군승', 2: '공조' };
/** 후한서 군국지의 국(國) 가운데 지도에 치소가 있는 곳. */
const kingdoms = ['진', '중산', '하간', '감릉', '동평', '낭야', '팽성', '하비', '제남', '북해', '임치'];
/** 양주(涼州), 병주, 유주. 백관지의 "郡當邊戍者 丞爲長史"에 맞춰 군승을 장사로 부른다. */
const frontierRegions = [11, 12, 13];
const tribes: Readonly<Record<string, string>> = { 흉노: '중랑장', 오환: '오환교위', 강: '호강교위' };
const TRIBE_LEVEL = 4;

function localTitles(city: OfficeCity): LocalTitles {
  if (city.level === TRIBE_LEVEL) {
    const keeper = tribes[city.name];
    return keeper ? { 4: keeper, 3: '장사', 2: '종사' } : { ...commandery, 4: '속국도위' };
  }
  if (city.name === '낙양') return { ...commandery, 4: '하남윤' };
  if (city.name === '장안') return { ...commandery, 4: '경조윤' };
  if (kingdoms.includes(city.name)) return { 4: '국상', 3: '장사', 2: '공조' };
  return frontierRegions.includes(city.region) ? { ...commandery, 3: '장사' } : commandery;
}

/** 도시 관직 이름. 도시를 모르면 일반 군의 이름을 쓴다. */
export function localOfficeTitle(
  level: LocalOfficeLevel,
  city?: OfficeCity | null,
  nation?: OfficeNation | null,
): string {
  const title = (city ? localTitles(city) : commandery)[level];
  // 호족은 군주가 태수이고 11번이 군승이다. 같은 이름이 둘이 되지 않게 고쳐 부른다.
  if (nation?.level === 1) return title === '태수' ? '행태수' : title === '군승' ? '장사' : title;
  if (level === 4 && city && nation?.level === 7 && nation.capitalCityKey === city.cityKey)
    return nationNamesOf(nation.name)?.imperialCapital ?? title;
  return title;
}

/** 수뇌부와 도시 관직을 한 번에 찾는다. 자리가 없는 장수는 null이다. */
export function seatTitle(
  officerLevel: number,
  nation: OfficeNation | null | undefined,
  city?: OfficeCity | null,
): string | null {
  if (!nation) return null;
  if (officerLevel === 2 || officerLevel === 3 || officerLevel === 4)
    return localOfficeTitle(officerLevel, city, nation);
  return courtOfficeTitle(nation.level, officerLevel, nation.name);
}

/** 녹봉(석), 맡은 일 한 문장, 원전. 석을 확인하지 못한 자리는 null이다. */
export interface OfficeNote {
  salary: string | null;
  duty: string;
  source: string;
}
// 아래 표는 함수를 부르지 않는 자료로만 적는다. tools/command-coverage.mjs가 초기값을 읽는다.

const courtNotes: Readonly<Record<string, OfficeNote>> = {
  부두목: { salary: null, duty: '무리를 이끄는 두목을 돕습니다.', source: '게임에서 붙인 이름' },
  군승: { salary: '600석', duty: '태수를 도와 군의 문서를 봅니다.', source: '후한서 지 28, 백관지 5' },
  장사: { salary: '1,000석', duty: '부의 일을 총괄합니다.', source: '후한서 지 24, 백관지 1' },
  사마: { salary: '1,000석', duty: '장군부의 병사를 맡습니다.', source: '후한서 지 24, 백관지 1' },
  종사중랑: { salary: '600석', duty: '모의에 참여합니다.', source: '후한서 지 24, 백관지 1' },
  별가: { salary: '100석', duty: '장관의 순행을 인도하고 주의 일을 기록합니다.', source: '후한서 지 27, 백관지 4' },
  병조종사: { salary: '100석', duty: '주의 군사 일을 맡습니다.', source: '후한서 지 27, 백관지 4' },
  치중: { salary: '100석', duty: '주의 관리 선발과 여러 일을 맡습니다.', source: '후한서 지 28, 백관지 5' },
  도독: { salary: null, duty: '한 군을 맡아 거느립니다.', source: '삼국지 권 6' },
  감군: { salary: null, duty: '군 전체를 감독합니다.', source: '삼국지 권 6' },
  중령군: { salary: null, duty: '금군을 거느립니다.', source: '진서 권 24, 직관지' },
  군사: { salary: null, duty: '모의를 맡습니다.', source: '삼국지 권 10' },
  군사좨주: { salary: null, duty: '군의 계획에 참여합니다.', source: '삼국지 권 1' },
  군사중랑장: { salary: null, duty: '군사 계획과 물자를 맡습니다.', source: '삼국지 권 35' },
  중호군: { salary: null, duty: '금군을 맡고 군무를 총괄합니다.', source: '진서 권 24, 직관지' },
  찬군교위: { salary: null, duty: '작전을 돕습니다.', source: '삼국지 권 54' },
  동조연: { salary: '비400석', duty: '관리의 승진과 임명, 군리를 맡습니다.', source: '후한서 지 24, 백관지 1' },
  상국: { salary: null, duty: '왕국의 신하를 이끕니다.', source: '삼국지 권 1' },
  전장군: { salary: null, duty: '정벌을 맡습니다.', source: '후한서 지 24, 백관지 1' },
  좌장군: { salary: null, duty: '정벌을 맡습니다.', source: '후한서 지 24, 백관지 1' },
  우장군: { salary: null, duty: '정벌을 맡습니다.', source: '후한서 지 24, 백관지 1' },
  상서령: { salary: '1,000석', duty: '관리 선발과 상서 각 조의 문서를 총괄합니다.', source: '후한서 지 26, 백관지 3' },
  시중: { salary: '비2,000석', duty: '군주 곁에서 고문에 응합니다.', source: '후한서 지 26, 백관지 3' },
  어사대부: { salary: null, duty: '승상의 버금으로 나랏일을 돕습니다.', source: '삼국지 권 1' },
  태부: { salary: null, duty: '군주를 바른 길로 이끕니다.', source: '후한서 지 24, 백관지 1' },
  표기장군: { salary: null, duty: '정벌을 맡는 둘째 장군입니다.', source: '후한서 지 24, 백관지 1' },
  거기장군: { salary: null, duty: '정벌을 맡는 셋째 장군입니다.', source: '후한서 지 24, 백관지 1' },
  위장군: { salary: null, duty: '정벌을 맡는 넷째 장군입니다.', source: '후한서 지 24, 백관지 1' },
  태위: { salary: '공(월 350곡)', duty: '사방의 군사 공적을 매깁니다.', source: '후한서 지 24, 백관지 1' },
  사공: { salary: '공(월 350곡)', duty: '성과 물길, 둑 같은 토목을 맡습니다.', source: '후한서 지 24, 백관지 1' },
  상대장군: { salary: null, duty: '대장군 위에서 군사를 이끕니다.', source: '삼국지 권 47' },
  좌대사마: { salary: null, duty: '나라의 군사를 이끕니다.', source: '삼국지 권 47' },
  우대사마: { salary: null, duty: '나라의 군사를 이끕니다.', source: '삼국지 권 47' },
};
const localNotes: Readonly<Record<string, OfficeNote>> = {
  태수: { salary: '2,000석', duty: '백성을 다스리고 농사를 권합니다.', source: '후한서 지 28, 백관지 5' },
  행태수: { salary: null, duty: '태수의 일을 대신 봅니다.', source: '삼국지 권 36' },
  국상: { salary: '2,000석', duty: '백성을 다스리고 농사를 권합니다.', source: '후한서 지 28, 백관지 5' },
  하남윤: { salary: '2,000석', duty: '백성을 다스리고 농사를 권합니다.', source: '후한서 지 27, 백관지 4' },
  경조윤: { salary: null, duty: '장안이 있는 군을 다스립니다.', source: '후한서 지 27, 백관지 4' },
  회남윤: { salary: null, duty: '원술이 구강태수를 고쳐 부른 자리로 수도를 다스립니다.', source: '삼국지 권 6' },
  중랑장: { salary: '비2,000석', duty: '남선우를 보호하고 감독합니다.', source: '후한서 지 28, 백관지 5' },
  오환교위: { salary: '비2,000석', duty: '오환을 맡습니다.', source: '후한서 지 28, 백관지 5' },
  호강교위: { salary: '비2,000석', duty: '서강을 맡습니다.', source: '후한서 지 28, 백관지 5' },
  속국도위: { salary: '비2,000석', duty: '항복한 이민족을 군처럼 다스립니다.', source: '후한서 지 28, 백관지 5' },
  군승: { salary: '600석', duty: '태수를 돕습니다.', source: '후한서 지 28, 백관지 5' },
  장사: { salary: '600석', duty: '변경에서 군승을 대신해 장관을 돕습니다.', source: '후한서 지 28, 백관지 5' },
  공조: { salary: null, duty: '관리의 선발과 공로를 맡습니다.', source: '후한서 지 28, 백관지 5' },
  종사: { salary: null, duty: '장관의 일을 나누어 맡습니다.', source: '후한서 지 28, 백관지 5' },
};

/** 자리 이름의 녹봉, 맡은 일, 원전. 이름이 같아도 수뇌부와 도시 관직은 녹봉이 다르다. */
export function officeNote(officerLevel: number, title: string): OfficeNote | null {
  return (officerLevel <= 4 ? localNotes : courtNotes)[title] ?? null;
}

export type StaffOfficeKey = 'revenue' | 'granary' | 'secretary';
export interface StaffOfficeInfo extends OfficeNote {
  key: StaffOfficeKey;
  title: string;
  stat: 'politics' | 'intel';
}
/** 속관 직함. 자리를 맡은 장수가 자기 가신에게 준다. */
export const staffOfficeInfo: readonly StaffOfficeInfo[] = [
  {
    key: 'revenue',
    title: '호조연',
    stat: 'politics',
    salary: '비300석',
    duty: '민호와 농사를 맡습니다.',
    source: '후한서 지 24, 백관지 1',
  },
  {
    key: 'granary',
    title: '창조연',
    stat: 'politics',
    salary: '비300석',
    duty: '창고의 곡식을 맡습니다.',
    source: '후한서 지 24, 백관지 1',
  },
  {
    key: 'secretary',
    title: '주부',
    stat: 'intel',
    salary: null,
    duty: '부 안의 여러 일을 기록하고 살핍니다.',
    source: '후한서 지 24, 백관지 1',
  },
];
