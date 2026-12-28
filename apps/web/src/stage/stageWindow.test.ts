import { describe, expect, it } from 'vitest';
import { pagePath, pageTone } from './stageWindow';

describe('AC-INT-29 게임 화면 위에 뜨는 창', () => {
  it('게임 화면 자체는 창이 아니고 나머지 주소는 모두 창이다', () => {
    expect(pagePath('/w/w1', 'w1')).toBeNull();
    expect(pagePath('/w/w1/', 'w1')).toBeNull();
    expect(pagePath('/w/w1/nation/personnel', 'w1')).toBe('nation/personnel');
  });
  it('창 색은 일의 종류를 따른다', () => {
    expect(['nation/3', 'nation/turns', 'operations/9', 'diplomacy', 'turns'].map(pageTone)).toEqual(
      Array(5).fill('realm'),
    );
    expect(['me', 'campaign', 'inbox', 'messages', 'affairs'].map(pageTone)).toEqual(Array(5).fill('self'));
    expect(['auction', 'tournament', 'survey', 'simulator'].map(pageTone)).toEqual(Array(4).fill('fair'));
    expect(['map', 'city/3', 'records', 'ranking', 'lore'].map(pageTone)).toEqual(Array(5).fill('info'));
  });
});
