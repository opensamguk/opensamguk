import { koreanParticle } from '@opensamguk/shared';

// 예턴 미리보기에 쓸 명령 이름. 서버 응답에는 commandKey만 있어 이름은 화면이 붙인다.
// 출처: packages/rules/src/commands의 name (eedd815, MVP 37개). 모르는 키는 키를 그대로 보여 준다.
const COMMAND_NAMES: Record<string, string> = {
  rest: '휴식',
  farm: '농지 개간',
  commerce: '상업 투자',
  security: '치안 강화',
  settle: '정착 장려',
  goodwill: '주민 선정',
  defence: '수비 강화',
  wall: '성벽 보수',
  research: '기술 연구',
  recruit: '모병',
  conscript: '징병',
  train: '훈련',
  morale: '사기진작',
  move: '이동',
  return: '귀환',
  dismiss: '소집해제',
  attack: '출병',
  found: '건국',
  uprising: '거병',
  join: '임관',
  join_random: '무작위 임관',
  resign: '하야',
  invite: '등용',
  accept_invite: '등용 수락',
  heal: '요양',
  trade_rice: '군량매매',
  donate: '헌납',
  nation_rest: '휴식',
  nation_reward: '포상',
  nation_seize: '몰수',
  nation_assign: '발령',
  nation_capital: '천도',
  nation_declare: '선전포고',
  nation_peace: '종전 제의',
  nation_pact: '불가침 제의',
  nation_break_pact: '불가침 파기 제의',
  nation_aid: '원조',
};

export const commandName = (key: string) => COMMAND_NAMES[key] ?? key;

// 직책. 규칙의 직책 표(packages/rules/src/personnel/permissions.ts)를 따른다: 12 군주, 11 참모, 5~10 수뇌, 1 일반, 0 재야.
// 시나리오 장수는 소속이 있어도 0으로 시작하므로, 소속이 있으면 0도 일반으로 본다. 표에 없는 2~4는 단계로 보여 준다.
export function officerName(level: number, hasNation = level !== 0): string {
  if (level === 12) return '군주';
  if (level === 11) return '참모';
  if (level >= 5 && level <= 10) return '수뇌';
  if (level === 1 || (level === 0 && hasNation)) return '일반';
  if (level === 0) return '재야';
  return `관직 ${level}단계`;
}

// 서버가 준 관직 이름이 있으면 그것을 쓴다. 군주는 등급이 바뀌어도 군주로 부른다 (D-119).
export function seatName(general: {
  officerLevel: number;
  nationId: number | null;
  courtTitle?: string | null;
}): string {
  const { officerLevel, courtTitle } = general;
  return courtTitle && officerLevel >= 2 && officerLevel <= 11
    ? courtTitle
    : officerName(officerLevel, general.nationId !== null);
}

// 옛 시나리오 자료가 동명이인을 가르려고 이름 끝에 붙인 번호(순욱1, 순욱2). 1번만 빼고 2번과 3번은 남긴다.
// 모두 빼면 우금1과 우금2가 같은 글자가 되어 임명, 포상, 추방에서 누구인지 가릴 수 없다.
// 자료에 있는 이름만 적는다. 사람이 지은 이름의 숫자(관우1)는 그대로 둔다. names.test.ts가 시나리오 자료와 맞춰 본다.
const NUMBERED =
  '노숙|마충|소제|순욱|양봉|양부|양조|양추|왕기|우금|유선|유표|이풍|장소|장양|장제|장포|전위|정봉|조홍|주태';
const NUMBERED_NAME = new RegExp(`^(${NUMBERED})1$`);
// 글에서는 이름이 끝나는 자리나 조사 앞일 때만 뺀다. 순욱12, 순욱1세, 순욱1A는 다른 이름이다.
const NUMBERED_IN_TEXT = new RegExp(
  `(?<![\\p{L}\\p{N}])(${NUMBERED})1(?=$|[^\\p{L}\\p{N}]|이|가|은|는|을|를|의|에|와|과|도|만|로|께|군)`,
  'gu',
);

const NUMBERED_END = new RegExp(`(?<![\\p{L}\\p{N}])(?:${NUMBERED})$`, 'u');
/** 번호 1이 붙을 수 있는 자료 이름으로 끝나는 글인가. */
export const endsNumbered = (text: string): boolean => NUMBERED_END.test(text);

/** 국호 표시. 괄호만 뺀다. 번호는 사람이 지은 국호일 수 있어 그대로 둔다. */
export function plainName(name: string): string {
  return name.replace(/\s*[（(][^()（）]*[)）]\s*/g, '').trim() || name;
}

// 장수 이름 표시 (D-085). 괄호와 그 안, 자료의 1번 꼬리를 뺀다. 조조(曹操) → 조조, 유도(145년생) → 유도, 순욱1 → 순욱.
export const displayName = (name: string): string => plainName(name).replace(NUMBERED_NAME, '$1');

const distinct = new WeakMap<object, (name: string) => string>();
/**
 * 고르거나 맡기거나 돈을 거는 목록에서 쓸 이름. 줄인 이름이 목록의 다른 장수와 겹치면 원래 이름을 그대로 보여 가릴 수 있게 한다 (INT-25).
 * 같은 목록이면 한 번만 센다.
 */
export function distinctNames(all: readonly { name: string }[]): (name: string) => string {
  const known = distinct.get(all);
  if (known) return known;
  const originals = new Map<string, string | null>();
  for (const { name } of all) {
    const shown = displayName(name);
    const prior = originals.get(shown);
    originals.set(shown, prior === undefined || prior === name ? name : null);
  }
  const nameOf = (name: string) => {
    const shown = displayName(name);
    return originals.get(shown) === null ? name : shown;
  };
  distinct.set(all, nameOf);
  return nameOf;
}

// 서버는 숫자로 끝난 이름을 받침이 없는 것으로 보고 조사를 붙인다(순욱1가). 번호를 뺀 이름에 맞춰 다시 고른다.
const PAIRS = ['이/가', '은/는', '을/를', '과/와'] as const;
const PARTICLE = '(이\\(가\\)|[이가은는을를과와])(?![가-힣])';
const LEADING_PARTICLE = new RegExp(`^${PARTICLE}`);
const NUMBERED_PARTICLE = new RegExp(`(?<![\\p{L}\\p{N}])(${NUMBERED})1${PARTICLE}`, 'gu');
const refit = (name: string, particle: string) =>
  koreanParticle(
    name,
    PAIRS.find((pair) => pair.includes(particle[0]!))!,
  );

/** 기록에서 찾은 장수 이름 바로 뒤의 글. 이름에서 번호를 뺐으면 조사를 다시 맞춘다. */
export function afterName(name: string, rest: string): string {
  const shown = displayName(name);
  return shown === name ? rest : rest.replace(LEADING_PARTICLE, (particle) => refit(shown, particle));
}

/** 줄의 주인공 이름으로 시작하는 글이면 뒤따르는 조사와 나머지 글. 이름이 더 긴 다른 장수(순욱과 순욱이)로 읽지 않으려고 조사까지 본다. */
export function afterLead(shown: string, text: string): readonly [particle: string, rest: string] | null {
  for (const name of [`${shown}1`, shown]) {
    if (displayName(name) !== shown || !text.startsWith(name)) continue;
    const rest = text.slice(name.length);
    const particle = LEADING_PARTICLE.exec(rest)?.[0];
    if (particle) return [name === shown ? particle : refit(shown, particle), rest.slice(particle.length)];
    if (!/^[\d가-힣]/.test(rest)) return ['', rest];
  }
  return null;
}

/** 인사 기록. 장수 이름 바로 뒤에 조사 없이 관직이나 도시와 '임명', '해임', '추방', '발령'이 온다(장비 해임, 발령: 장비 허창 발령). */
export const APPOINTEE = /^((?:[^:]{1,12}: )?)([가-힣]\S*)(?= (?:\S+ )?(?:임명|해임|추방|발령)$)/;

/** 서버가 만든 기록 글에서 이름 뒤의 한자와 생년만 뺀다. 다른 괄호와 번호는 그대로 둔다. */
export const plainNames = (text: string): string =>
  text.replace(/([가-힣]\d?)[（(](?:[\u3400-\u9fff]+|\d+년생)[)）]/gu, '$1');

/** 기록 글에서 자료의 1번 꼬리를 뺀다. 누구인지 이름으로 찾은 뒤 마지막에 쓴다. */
export const plainNumbers = (text: string): string =>
  APPOINTEE.test(text)
    ? text.replace(APPOINTEE, (_, before: string, name: string) => before + displayName(name))
    : text
        .replace(NUMBERED_PARTICLE, (_, name: string, particle: string) => name + refit(name, particle))
        .replace(NUMBERED_IN_TEXT, '$1');
