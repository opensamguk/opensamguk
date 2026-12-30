import { describe, expect, it } from 'vitest';
import { buildMatcher, type TextEntity } from './entities';

// INT-29 글 속 이름 찾기: 장수·세력·도시 이름을 조각으로 나누고, 한 글자 이름과 단어 속 이름은 조심해서 잡는다.
const entities: TextEntity[] = [
  { kind: 'general', name: '조조', portraitId: 1, color: '#2f5ea8', id: 1 },
  { kind: 'general', name: '유비', portraitId: 2, color: '#2f7d45', id: 2 },
  { kind: 'nation', name: '위', color: '#2f5ea8', id: 1 },
  { kind: 'city', name: '하내', color: '#2f5ea8', id: 10 },
  { kind: 'city', name: '업', color: '#b8902a', id: 11 },
];
const m = buildMatcher(entities);
const kinds = (text: string) =>
  m
    .pieces(text)
    .map((p) => (p.type === 'entity' ? `${p.entity.kind}:${p.text}` : p.type === 'number' ? `n:${p.text}` : p.text));

describe('buildMatcher', () => {
  it('장수·도시 이름 뒤에 조사가 붙어도 이름만 잡는다', () => {
    expect(kinds('조조가 하내를 점령했다')).toEqual(['general:조조', '가 ', 'city:하내', '를 점령했다']);
  });

  it('단어 안의 이름은 잡지 않는다', () => {
    expect(kinds('자유비행')).toEqual(['자유비행']);
  });

  it('한 글자 이름은 뒤가 조사·경계일 때만 잡는다', () => {
    expect(kinds('위가 업을 얻었다')).toEqual(['nation:위', '가 ', 'city:업', '을 얻었다']);
    expect(kinds('위치를 바꿨다')).toEqual(['위치를 바꿨다']);
    expect(kinds('업무를 보았다')).toEqual(['업무를 보았다']);
    expect(kinds('위에 선전포고했다')).toEqual(['nation:위', '에 선전포고했다']);
  });

  it('부호 붙은 숫자와 숫자를 나눈다', () => {
    expect(kinds('농업 +1,200 (금 -300)')).toEqual(['농업 ', 'n:+1,200', ' (금 ', 'n:-300', ')']);
  });

  it('같은 이름이면 세력을 먼저 고른다', () => {
    const both = buildMatcher([
      { kind: 'general', name: '원소' },
      { kind: 'nation', name: '원소', color: '#b8902a' },
    ]);
    const piece = both.pieces('원소의 군세')[0]!;
    expect(piece.type === 'entity' && piece.entity.kind).toBe('nation');
  });
});

describe('보통 낱말과 같은 장수 이름', () => {
  const words = buildMatcher(
    ['장수', '장비', '이전', '정보'].map((name, id) => ({ kind: 'general' as const, name, id })),
  );
  const found = (text: string) => words.pieces(text).flatMap((p) => (p.type === 'entity' ? [p.text] : []));
  it('낱말로 쓴 자리에는 얼굴을 붙이지 않는다', () => {
    expect(found('이 장수를 맡았습니다.')).toEqual([]);
    expect(found('장비를 샀습니다. 이전 기록')).toEqual([]);
  });
  it('임명과 해임 기록의 첫 이름은 장수로 본다', () => {
    expect(found('장비 해임')).toEqual(['장비']);
    expect(found('이전 태수 임명')).toEqual(['이전']);
    expect(found('장비 추방')).toEqual(['장비']);
    expect(found('발령: 장비 허창 발령')).toEqual(['장비']);
    expect(found('장비 대 이전: 공격 100')).toEqual(['장비', '이전']);
    expect(found('조운 대 장비: 공격 100')).toEqual(['장비']);
    expect(found('장비 허창 점령: 병력 100명')).toEqual(['장비']);
    expect(found('조운 대 장비: 공격 100; 조운 대 이전: 공격 90; 장비 허창 점령 실패: 병력 100명')).toEqual([
      '장비',
      '이전',
      '장비',
    ]);
    expect(found('장비12 대 조운: 공격 100')).toEqual([]);
    expect(found('장비 부곡1 대 이전 부곡2: 공격 100명')).toEqual(['장비', '이전']);
    expect(found('장비 허창 점령 ')).toEqual(['장비']);
    expect(found('장비에게서 등용 제안을 받았습니다.')).toEqual(['장비']);
    expect(found('이전 등용에 성공했습니다.')).toEqual(['이전']);
    expect(found('포상: 장비 포상: 금 100')).toEqual(['장비']);
    expect(found('부대 탈퇴 지시: 장비, 청룡대')).toEqual(['장비']);
    expect(found('장비에게 등용 제안을 보냈습니다.')).toEqual(['장비']);
    expect(found('장비: 허창 천도')).toEqual(['장비']);
    for (const text of [
      '정보가 필사즉생을 발동했습니다.',
      '조조의 정보가 아국의 허창에 수몰을 발동했습니다.',
      '정보가 조조의 국기를 바꿨습니다.',
      '정보가 허창에서 거병',
      '정보가 허창에 오 건국',
    ])
      expect(found(text), text).toContain('정보');
    expect(found('정보가 부족합니다.')).toEqual([]);
    expect(found('장비, 이전의 자녀 정보 출생')).toEqual(['장비', '이전', '정보']);
    expect(found('장비 사망, 정보 계승')).toEqual(['장비', '정보']);
    expect(found('정보, 장비 혼인')).toEqual(['정보', '장비']);
    expect(found('정보 오 군주 취임')).toEqual(['정보']);
    expect(found('【다리를 끊은 장비】 장비가 스무 기로 막았습니다.')).toEqual(['장비', '장비']);
    expect(found('【장수의 귀순】 장수가 가후의 말을 따라 다시 항복했습니다.')).toEqual(['장수', '장수']);
    expect(found('【이전의 최후】 이전을 베었습니다.')).toEqual(['이전', '이전']);
    expect(found('한번 항복했던 장수가 마음을 바꾸어 덮쳤습니다. 적의 장수를 베었습니다.')).toEqual(['장수']);
    expect(found('【술과 약을 주고받은 두 장수】 육항이 술을 보냈습니다.')).toEqual([]);
    expect(found('장수: “옛 원수에게 가라니.”')).toEqual(['장수']);
    expect(found('장비 대검병 연구 완료')).toEqual(['장비']);
    expect(found('성벽을 두드렸습니다, 장비 약탈, 금 10, 쌀 5')).toEqual(['장비']);
    expect(found('장비 연구에 힘씁니다.')).toEqual([]);
    expect(found('장비의 주인을 확인했습니다. 결과는 유산 내역에 있습니다.')).toEqual(['장비']);
    expect(found('장비의 성능을 확인했습니다.')).toEqual([]);
    expect(found('정보 추방')).toEqual(['정보']);
    expect(found('이전이 우승, 정보가 준우승을 차지해 이름을 떨칩니다.')).toEqual(['이전', '정보']);
    expect(found('교전했습니다, 정보 부상 치료')).toEqual(['정보']);
    expect(found('정보에게 공헌 순위에 따라 금 1000을 포상했습니다.')).toEqual(['정보']);
    expect(found('정보의 허창 발령을 제안했습니다.')).toEqual(['정보']);
  });
  it('사람에게 붙는 말이 오면 이름으로 본다', () => {
    expect(found('장비가 이전과 싸웠습니다.')).toEqual(['장비', '이전']);
  });
});

it('번호가 붙은 이름은 뒤에 조사나 띄어쓰기가 올 때만 읽는다', () => {
  const { pieces } = buildMatcher([{ kind: 'general', name: '순욱1', id: 1 }]);
  const names = (text: string) => pieces(text).flatMap((piece) => (piece.type === 'entity' ? [piece.text] : []));
  expect(names('순욱1 대 조운: 공격 100')).toEqual(['순욱1']);
  expect(names('순욱1가 하야했습니다.')).toEqual(['순욱1']);
  expect(names('순욱1세 대 조운: 공격 100')).toEqual([]);
  expect(names('순욱12 대 조운: 공격 100')).toEqual([]);
  expect(names('순욱1A 대 조운: 공격 100')).toEqual([]);
  expect(names('순욱1甲 대 조운: 공격 100')).toEqual([]);
  expect(names('순욱1𠮷 대 조운: 공격 100')).toEqual([]);
  expect(names('A순욱1 대 조운: 공격 100')).toEqual([]);
});
