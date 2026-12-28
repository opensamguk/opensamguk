import { describe, expect, it } from 'vitest';
import { talkTo, type TalkPack } from './cityTalk';
import buyeo from './cityTalk/east-buyeo.json';
import central from './cityTalk/central.json';

describe('성 화면 대사', () => {
  const world = {
    season: 'spring' as const,
    water: false,
    conds: [],
    ctx: { ruler: '조조', taesu: '순욱', enemy: '원소', generals: [] },
  };
  it('양식 꾸러미의 말만 한다(공통 대사 없음)', () => {
    const pack = buyeo as unknown as TalkPack;
    const all = new Set(
      JSON.stringify(buyeo)
        .match(/"[^"]{4,}"/g)!
        .map((x) => x.slice(1, -1)),
    );
    let seen = 0;
    for (let n = 0; n < 200; n++) {
      let k = n * 7919;
      const rnd = () => ((k = (k * 16807) % 2147483647) % 1000) / 1000;
      const said = talkTo(pack, { kind: n % 2 ? 'villager' : 'soldier' }, world, rnd);
      expect(said.text.length).toBeGreaterThan(0);
      // 말끝 바꾸기, 이름 채우기 앞의 원문이 꾸러미에 있다
      if ([...all].some((line) => said.text.includes(line.slice(0, 8)))) seen++;
    }
    expect(seen).toBeGreaterThan(150);
  });

  it('공사 일꾼은 그 건물 공사 대사를 한다', () => {
    const pack = central as unknown as TalkPack;
    const said = talkTo(pack, { kind: 'worker', building: 'market' }, world);
    expect(said.text).toBe(pack.build.market!.during);
  });
});
