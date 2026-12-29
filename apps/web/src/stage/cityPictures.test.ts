import { expect, it } from 'vitest';
import { DISTRICTS, PICTURE_SPOTS, restingScroll, tagTops, type PictureName } from './cityPictures';

// 낮은 화면에서는 위 띠와 장수 목록에 밀려 패가 같은 높이에 모인다. 한 패가 다른 패를 덮거나 명령 띠에 가리면 그 구역을 열 수 없다.
const TAG = { width: 78, height: 46 };
const LOW_SCREENS = [
  {
    screen: '휴대폰 가로',
    width: 844,
    picture: 1688 / 3,
    floor: 1688 / 3 - 390 + 108,
    foot: 77,
    left: 253,
    right: 50,
    edge: 31,
  },
  {
    screen: '알림이 뜬 휴대폰 가로',
    width: 844,
    picture: 1688 / 3,
    floor: 1688 / 3 - 390 + 108,
    foot: 120,
    left: 253,
    right: 50,
    edge: 31,
  },
  { screen: '낮은 세로 창', width: 600, picture: 400, floor: 147, foot: 160, left: 0, right: 0, edge: 20 },
  {
    screen: '좁은 가로 창',
    width: 530,
    picture: 1060 / 3,
    floor: 1060 / 3 - 320 + 108,
    foot: 77,
    left: 106,
    right: 50,
    edge: 20,
  },
  {
    screen: '알림이 뜬 좁은 가로 창',
    width: 530,
    picture: 1060 / 3,
    floor: 1060 / 3 - 320 + 108,
    foot: 120,
    left: 106,
    right: 50,
    edge: 20,
  },
  {
    screen: '주소창까지 뜬 가로 창 800',
    width: 800,
    picture: 1600 / 3,
    floor: 1600 / 3 - 280 + 108,
    foot: 77,
    left: 253,
    right: 50,
    edge: 31,
  },
  {
    screen: '주소창까지 뜬 가로 창 530',
    width: 530,
    picture: 1060 / 3,
    floor: 1060 / 3 - 280 + 108,
    foot: 77,
    left: 106,
    right: 50,
    edge: 20,
  },
];

it.each(LOW_SCREENS.flatMap((at) => (Object.keys(PICTURE_SPOTS) as PictureName[]).map((name) => ({ ...at, name }))))(
  '$screen, $name 그림의 구역 패는 서로 덮지 않고 명령 띠에 가리지 않는다',
  ({ name, width, picture, floor, foot, left, right, edge }) => {
    const { tags } = PICTURE_SPOTS[name];
    const tops = tagTops(tags, edge);
    // max(), min(), %, px만 쓰는 식이라 그대로 셈한다.
    const px = (top: string) =>
      Number(
        new Function(
          'max',
          'min',
          `return ${top
            .replaceAll('var(--tag-floor)', String(floor))
            .replaceAll('var(--tag-low)', String(picture - foot - 1))
            .replaceAll(/([\d.]+)%/g, (_, n: string) => String((Number(n) / 100) * picture))
            .replaceAll('px', '')}`,
        )(Math.max, Math.min),
      );
    const boxes = DISTRICTS.map(({ key }) => ({
      key,
      x: Math.min(Math.max(left, (tags[key][0] / 100) * width), width - right),
      y: px(tops[key]),
    }));
    for (const [index, a] of boxes.entries())
      for (const b of boxes.slice(index + 1))
        expect(
          Math.abs(a.x - b.x) >= TAG.width || Math.abs(a.y - b.y) >= TAG.height - 0.01,
          `${a.key}와 ${b.key}가 겹친다`,
        ).toBe(true);
    for (const box of boxes) expect(box.y, box.key).toBeLessThanOrEqual(picture - foot);
  },
);

it.each(Object.keys(PICTURE_SPOTS) as PictureName[])(
  '%s 그림은 좁은 세로 창에서 처음 설 때 구역 패를 자르지 않는다',
  (name) => {
    const { tags } = PICTURE_SPOTS[name];
    const [view, total] = [768, 1536];
    const left = restingScroll((total * tags.gate[0]) / 100 - view / 2, total, view, tags);
    for (const [x] of Object.values(tags)) {
      const at = (x * total) / 100 - left;
      expect(Math.min(Math.abs(at), Math.abs(at - view))).toBeGreaterThanOrEqual(46);
    }
  },
);
