import { describe, expect, it } from 'vitest';
import {
  courtOfficeTitle,
  courtTitles,
  formerOfficeTitle,
  localOfficeTitle,
  nationTitles,
  officeNote,
  seatTitle,
  type OfficeCity,
} from './officeNames';

const city = (over: Partial<OfficeCity> = {}): OfficeCity => ({
  cityKey: 1,
  name: '허창',
  level: 8,
  region: 3,
  ...over,
});
const nation = { level: 4, name: '조조', capitalCityKey: 1 };
const names = (target: OfficeCity, owner = nation) =>
  ([4, 3, 2] as const).map((level) => localOfficeTitle(level, target, owner));

describe('관직 이름 (D-119)', () => {
  it('등급마다 자리 수는 그대로이고 한 등급 안에서 이름이 겹치지 않는다', () => {
    expect(courtTitles.map((row) => row.length)).toEqual([2, 2, 4, 4, 6, 6, 8, 8]);
    expect(nationTitles).toHaveLength(8);
    for (const nationName of [undefined, '조조', '유비', '손권', '원소', '원술'])
      courtTitles.forEach((row, level) => {
        const titles = row.map((_, index) => courtOfficeTitle(level, 12 - index, nationName));
        expect(new Set(titles).size).toBe(row.length);
      });
    expect(courtOfficeTitle(2, 8)).toBeNull();
  });
  it('세력이 쓰던 이름이 있으면 그 이름을 쓴다', () => {
    expect(courtOfficeTitle(5, 9)).toBe('군사');
    expect(courtOfficeTitle(5, 9, '조조')).toBe('군사좨주');
    expect(courtOfficeTitle(2, 9, '유비')).toBe('군사중랑장');
    expect(courtOfficeTitle(7, 10, '손권')).toBe('상대장군');
    expect(courtOfficeTitle(4, 11, '원소')).toBe('감군');
  });
  it('도시 관직은 왕국, 서울, 변경, 이민족 거점에 따라 다르다', () => {
    expect(names(city())).toEqual(['태수', '군승', '공조']);
    expect(names(city({ name: '낙양' }))).toEqual(['하남윤', '군승', '공조']);
    expect(names(city({ name: '북해' }))).toEqual(['국상', '장사', '공조']);
    expect(names(city({ name: '무위', region: 11 }))).toEqual(['태수', '장사', '공조']);
    expect(names(city({ name: '오환', level: 4, region: 16 }))).toEqual(['오환교위', '장사', '종사']);
    expect(names(city({ name: '산월', level: 4, region: 16 }))).toEqual(['속국도위', '군승', '공조']);
  });
  it('호족은 군주가 태수라 지방관을 행태수와 장사로 부르고, 원술의 수도는 회남윤이 다스린다', () => {
    expect(names(city(), { ...nation, level: 1 })).toEqual(['행태수', '장사', '공조']);
    expect(localOfficeTitle(4, city({ name: '수춘' }), { level: 7, name: '원술', capitalCityKey: 1 })).toBe('회남윤');
    expect(localOfficeTitle(4, city({ name: '여남' }), { level: 7, name: '원술', capitalCityKey: 2 })).toBe('태수');
  });
  it('군주를 뺀 모든 자리에 맡은 일과 원전이 있다', () => {
    for (const nationName of [undefined, '조조', '유비', '손권', '원소', '원술'])
      courtTitles.forEach((row, level) =>
        row.slice(1).forEach((_, index) => {
          const officerLevel = 11 - index;
          expect(officeNote(officerLevel, courtOfficeTitle(level, officerLevel, nationName)!)).not.toBeNull();
        }),
      );
    for (const name of ['허창', '낙양', '장안', '북해', '흉노', '오환', '강', '남만'])
      for (const level of [2, 3, 4] as const)
        for (const region of [3, 11])
          for (const cityLevel of [4, 8])
            for (const rank of [1, 4])
              expect(
                officeNote(level, localOfficeTitle(level, city({ name, region, level: cityLevel }), { level: rank })),
              ).not.toBeNull();
    expect(officeNote(4, '회남윤')).not.toBeNull();
  });
  it('자리가 없으면 이름도 없고 예전 이름은 재생에만 남긴다', () => {
    expect(seatTitle(1, nation)).toBeNull();
    expect(seatTitle(4, null)).toBeNull();
    expect(formerOfficeTitle(2, 10)).toBe('비장군');
    expect(formerOfficeTitle(7, 3)).toBe('군사');
  });
});
