import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { koreanName, matchExpanded, matchPortraits, parseRegistry } from './convert';

const readings = JSON.parse(readFileSync(new URL('hanja-readings.json', import.meta.url), 'utf8')).readings as Record<
  string,
  string
>;
const registry = parseRegistry(readFileSync(new URL('registry.tsv', import.meta.url), 'utf8'));
describe('AC-M1-20 초상 이름 대응', () => {
  it('한자 독음과 이름 첫 음절의 두음법칙·성씨 예외를 적용한다', () => {
    for (const [kanji, name] of [
      ['曹操', '조조'],
      ['劉備', '유비'],
      ['李', '이'],
      ['呂布', '여포'],
      ['羅憲', '나헌'],
      ['諸葛亮', '제갈량'],
      ['樂進', '악진'],
    ])
      expect(koreanName(kanji!, readings)).toBe(name);
    expect(() => koreanName('🙂', readings)).toThrow('독음');
  });
  it('동명이인은 자동 선택하지 않고 후보·근거가 있는 수동 선택만 허용한다', () => {
    const result = matchPortraits(['조조', '고승', '한충', '없는이름'], registry, readings);
    expect(result.portraits).toEqual({ 조조: 10405 });
    expect(result.ambiguous.map((entry) => entry.name)).toEqual(['고승', '한충']);
    expect(result.unmatched).toEqual(['없는이름']);
    const candidates = result.ambiguous[0]!.candidates;
    expect(candidates.map((officer) => officer.kanji)).toEqual(['顧承', '高昇']);
    const manual = { 고승: { id: candidates[0]!.id, reason: '테스트에서 확인한 한자 顧承' } };
    expect(matchPortraits(['고승'], registry, readings, manual).portraits['고승']).toBe(10932);
    expect(() => matchPortraits(['고승'], registry, readings, { 고승: { id: 10405, reason: '조조' } })).toThrow('후보');
    expect(() => matchPortraits(['고승'], registry, readings, { 고승: { id: 10932, reason: '' } })).toThrow('근거');
    expect(
      matchPortraits(['조조1'], registry, readings, {
        조조1: { id: 10405, reason: '테스트용 번호 별칭, 曹操 확인' },
      }).portraits['조조1'],
    ).toBe(10405);
    expect(() =>
      matchPortraits(['없는이름'], registry, readings, {
        없는이름: { id: 99999, reason: 'registry에 없음' },
      }),
    ).toThrow('registry');
  });
  it('중복·범위 밖 registry ID를 거부한다', () => {
    const header = 'id\tname_kanji\treading\n';
    expect(() => parseRegistry(header + '9999\t曹操\tソウソウ')).toThrow('행');
    expect(() => parseRegistry(header + '10001\t曹操\tソウソウ\n10001\t劉備\tリュウビ')).toThrow('행');
  });
  it('큰 지도는 한자 꼬리표, 하나뿐인 독음 순으로 잇고 한 초상을 두 사람에게 주지 않는다', () => {
    const names = ['유기(劉琦)', '조조', '한충', '한충(180년생)', '없는이름', '조조2'];
    const manual = { 한충: { id: 10916, reason: '황건의 한충' } };
    const portraits = matchExpanded(names, registry, readings, { 조조2: 10405 }, manual);
    expect(portraits).toEqual({ '유기(劉琦)': expect.any(Number), 조조: 10405, 한충: 10916 });
    expect(() => matchExpanded(['조조'], registry, readings, {}, manual)).toThrow('한충');
  });
  it('AC-INT-27 큰 지도의 초상 표는 이름마다 다른 초상을 하나씩 준다', () => {
    const { portraits } = JSON.parse(
      readFileSync(new URL('../../resources/portraits/san10-expanded-map.json', import.meta.url), 'utf8'),
    ) as { portraits: Record<string, number> };
    const ids = Object.values(portraits);
    expect(ids.length).toBeGreaterThan(990);
    expect(new Set(ids).size).toBe(ids.length);
    expect(portraits).toMatchObject({ '조조(曹操)': 10405, '이풍(李豊)': 10458, 응소: 10375 });
  });
});
