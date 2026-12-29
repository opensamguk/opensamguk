import { APPOINTEE, endsNumbered } from '../game/names';
// 글 속 이름 찾기 (INT-29, 사용자 2026-11-14: 로그나 모든 텍스트에 장수·세력 이름 등에 효과를).
// 서버 기록은 평문이라, 월드의 장수·세력·도시 이름 목록으로 글 안에서 이름을 찾아 조각으로 나눈다.
// - 긴 이름부터 맞춘다(하내·하내군 같은 겹침에서 긴 쪽).
// - 이름 앞은 글의 시작이거나 한글 음절이 아닌 글자여야 한다("자유비행" 안의 "유비"를 잡지 않게).
// - 한 글자 이름(위·촉·오, 업·완)은 뒤가 띄어쓰기·문장부호·끝이거나 조사일 때만 잡는다.
// - 부호가 붙은 숫자(+1,200 / -300)와 그냥 숫자도 조각으로 나눈다.

export type EntityKind = 'general' | 'nation' | 'city';
export interface TextEntity {
  kind: EntityKind;
  name: string;
  /** 장수: 초상 번호 */
  portraitId?: number | null;
  /** 세력색(장수·도시는 소속 세력색) */
  color?: string | null;
  /** 장수 id, 국가 id, 도시 key */
  id?: number;
}
export type TextPiece =
  | { type: 'text'; text: string }
  | { type: 'entity'; text: string; entity: TextEntity }
  | { type: 'number'; text: string; sign: -1 | 0 | 1 };

const HANGUL = /[가-힣]/;
// 보통 낱말과 글자가 같은 장수 이름. "이 장수를 맡았습니다"의 장수를 張繡로 읽지 않는다.
// 장비(張飛)와 이전(李典)은 뒤에 사람에게 붙는 말이 오면 이름으로 본다. 나머지는 낱말로만 읽는다.
// 장수 동향 줄의 주인공은 글 앞에서 따로 붙이므로(RichText의 actor) 여기 걸리지 않는다.
const WORD_LIKE: Record<string, RegExp | null> = {
  장비: /^(?:가|는|와|에게서?)(?![가-힣])/,
  이전: /^(?:이|은|과|에게서?)(?![가-힣])/,
  ...Object.fromEntries(
    [
      '장수',
      '정보',
      '부하',
      '소유',
      '소비',
      '정비',
      '정도',
      '고정',
      '공지',
      '신의',
      '정원',
      '장막',
      '추정',
      '주지',
    ].map((word) => [word, null]),
  ),
};
// 서버가 장수 이름을 넣어 만드는 문장(rules의 generalPart). 낱말과 같은 이름도 이 자리에서는 장수다:
// 등용 제안과 수락, 인재 발견, 증여, 포상과 몰수, 은퇴, 부대 탈퇴 지시, 천도, 국가 전략, 국기 변경, 거병과 건국, NPC 군주의 포상과 발령 제안, 국가 연구 완료, 해임과 추방, 선양, 주인 확인, 대회 우승.
const GENERAL_BEFORE = /(?:^|: |의 )$/;
const GENERAL_AFTER =
  /^(?:의 \S+ 발령을 제안했습니다|에게 공헌 순위에|에게서? (?:등용 제안|[금쌀] [\d,]+을|부대를 떠나라)| \S+ 연구 완료$| (?:해임|추방|선양|등장)$|의 주인(?: 확인$|을 확인했습니다)|[이가] (?:세력을 결성|홀연히 모습을|우승, )|이?라는 인재|[이가] 은퇴하고| 등용에 성공| (?:포상|몰수): |: \S+ 천도$|[이가] .+(?:발동했습니다\.|국기를 바꿨습니다\.|에서 거병|에 \S+ 건국)$)/;
// 교전 문장 뒤에 붙는 약탈과 특기(rules의 equipment/battle, traits)는 앞이 쉼표일 수 있다. 대회의 준우승도 같다.
const CLAUSE_AFTER = /^(?: 약탈, 금 | 부상(?: 치료)?(?=$|[,.])| 저격(?=$|[,.])|[이가] 준우승을 )/;
// 가계 기록(rules의 lineage/history): 출생, 사망과 은퇴, 계승, 군주 취임, 혼인.
const LINEAGE_AFTER = /^(?:, \S+의 자녀 |의 자녀 | 출생$| (?:사망|은퇴), | 계승$| \S+ 군주 취임$|, \S+ 혼인$| 혼인$)/;
// 역사 사건(rules의 worldEvents)에서 인물이 서는 자리: 【다리를 끊은 장비】, 【장수의 귀순】, 대사의 `장비: “…”`. 【…주고받은 두 장수】는 낱말이다.
const HISTORY_AFTER =
  /^(?:】|의 (?:귀순|죽음|최후)】|가 가후의 말을 따라|가 마음을 바꾸어|을 베(?:고|었습니다)|이 조조가 자리를|의 부하에게 죽|: “)/;
const EXPELLED_BEFORE = /부대 탈퇴 지시: $/;
// 교전 기록에서 언제나 장수 이름인 자리: `공격자 대 수비자: …`와 `공격자 도시 점령: 병력 …`. 이름 뒤에 부곡 번호가 붙기도 한다.
const BATTLE_ATTACKER = /^(?: 부곡\d+)? (?:대 \S+(?: 부곡\d+)?: |\S+ 점령)/;
const BATTLE_BEFORE = /\S 대 $/;
const BATTLE_AFTER = /^(?: 부곡\d+)?: /;
// 한 글자 이름 뒤에 올 수 있는 조사.
const PARTICLES = [
  '에게서',
  '에게',
  '에서',
  '으로',
  '로',
  '의',
  '가',
  '이',
  '는',
  '은',
  '를',
  '을',
  '와',
  '과',
  '도',
  '만',
  '에',
  '께',
  '군',
  '나라',
  '국',
];
// 같은 이름이 둘 이상 종류에 있으면 이 순서로 고른다(세력 이름이 군주 이름인 경우가 많아 세력을 먼저).
const PRIORITY: Record<EntityKind, number> = { nation: 0, general: 1, city: 2 };

export interface EntityMatcher {
  pieces(text: string): TextPiece[];
}

export function buildMatcher(entities: readonly TextEntity[]): EntityMatcher {
  // 첫 글자별로 이름 후보를 긴 순서로 모은다.
  const byFirst = new Map<string, TextEntity[]>();
  const seen = new Map<string, TextEntity>();
  for (const entity of entities) {
    const name = entity.name.trim();
    if (name.length === 0) continue;
    const prev = seen.get(name);
    if (prev && PRIORITY[prev.kind] <= PRIORITY[entity.kind]) continue;
    seen.set(name, { ...entity, name });
  }
  for (const entity of seen.values()) {
    const first = entity.name[0]!;
    const list = byFirst.get(first) ?? [];
    list.push(entity);
    byFirst.set(first, list);
  }
  for (const list of byFirst.values()) list.sort((a, b) => b.name.length - a.name.length);

  const rightOk = (text: string, end: number) => {
    if (end >= text.length) return true;
    const next = text[end]!;
    if (!HANGUL.test(next)) return true;
    return PARTICLES.some((p) => text.startsWith(p, end));
  };

  const isName = (entity: TextEntity, text: string, start: number, end: number) => {
    // 안개로 지도에 없는 장수 유표1의 앞부분은 국호 유표가 아니다.
    if (entity.kind === 'nation' && /\d/.test(text[end] ?? '')) return false;
    const person = entity.kind === 'general' ? WORD_LIKE[entity.name] : undefined;
    if (entity.kind === 'general') {
      // 순욱12, 순욱1세, A순욱1은 순욱1이 아니다.
      const next = String.fromCodePoint(text.codePointAt(end) ?? 32);
      if (/\p{N}/u.test(next)) return false;
      if (/\d$/.test(entity.name)) {
        if (/[\p{L}\p{N}]$/u.test(text.slice(0, start))) return false;
        if (/\p{L}/u.test(next) && !(HANGUL.test(next) && rightOk(text, end))) return false;
      }
      const before = text.slice(0, start);
      if (GENERAL_BEFORE.test(before) && GENERAL_AFTER.test(text.slice(end))) return true;
      if (LINEAGE_AFTER.test(text.slice(end)) || CLAUSE_AFTER.test(text.slice(end))) return true;
      if (HISTORY_AFTER.test(text.slice(end)) && !before.endsWith('두 ')) return true;
      if (EXPELLED_BEFORE.test(before) && text.startsWith(', ', end)) return true;
    }
    if (person !== undefined) {
      const rest = text.slice(end);
      if (BATTLE_ATTACKER.test(rest) || (BATTLE_AFTER.test(rest) && BATTLE_BEFORE.test(text.slice(0, start))))
        return true;
      return person !== null && person.test(rest);
    }
    return entity.name.length > 1 || rightOk(text, end);
  };

  return {
    pieces(text) {
      const out: TextPiece[] = [];
      let buffer = '';
      const flush = () => {
        if (buffer) out.push({ type: 'text', text: buffer });
        buffer = '';
      };
      let i = 0;
      // 인사 기록의 첫 낱말은 통째로 장수 이름이다. 낱말이나 더 짧은 이름으로 읽지 않는다.
      const appointee = APPOINTEE.exec(text);
      while (i < text.length) {
        if (appointee && i === appointee[1]!.length) {
          const word = appointee[2]!;
          const hit = seen.get(word);
          if (hit) {
            flush();
            out.push({ type: 'entity', text: word, entity: hit });
          } else buffer += word;
          i += word.length;
          continue;
        }
        const ch = text[i]!;
        const leftOk = i === 0 || !HANGUL.test(text[i - 1]!);
        // 숫자: 앞이 글자 경계일 때만(이름 안 숫자 아님). 부호 +/−/- 를 함께 잡는다.
        const numberMatch =
          leftOk || !/[0-9A-Za-z]/.test(text[i - 1] ?? '')
            ? /^([+\-−]?)(\d[\d,]*(?:\.\d+)?)/.exec(text.slice(i))
            : null;
        // 지도 목록에 없는 자료 장수(순욱1)의 번호는 이름과 떼지 않는다. 화면이 번호와 조사를 함께 고친다.
        if (numberMatch && /^1,?$/.test(numberMatch[0]) && endsNumbered(buffer)) {
          buffer += ch;
          i += 1;
          continue;
        }
        if (numberMatch && (numberMatch[1] === '' || i === 0 || /[\s(:·,]/.test(text[i - 1]!))) {
          flush();
          const sign = numberMatch[1] === '+' ? 1 : numberMatch[1] ? -1 : 0;
          out.push({ type: 'number', text: numberMatch[0], sign });
          i += numberMatch[0].length;
          continue;
        }
        if (leftOk) {
          const hit = byFirst
            .get(ch)
            ?.find((entity) => text.startsWith(entity.name, i) && isName(entity, text, i, i + entity.name.length));
          if (hit) {
            flush();
            out.push({ type: 'entity', text: hit.name, entity: hit });
            i += hit.name.length;
            continue;
          }
        }
        buffer += ch;
        i += 1;
      }
      flush();
      return out;
    },
  };
}
