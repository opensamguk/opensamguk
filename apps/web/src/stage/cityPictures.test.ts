import { expect, it } from 'vitest';
import { DISTRICTS, PICTURE_SPOTS, tagTops, type PictureName } from './cityPictures';

// 휴대폰 가로에서는 위 띠와 장수 목록에 밀려 패가 같은 높이에 모인다. 한 패가 다른 패를 덮으면 그 구역을 열 수 없다.
const [WIDTH, HEIGHT, LEFT, TAG] = [844, 390, 253, { width: 66, height: 46 }];

it.each(Object.keys(PICTURE_SPOTS) as PictureName[])('%s 그림의 구역 패는 낮은 화면에서 서로 덮지 않는다', (name) => {
  const { tags } = PICTURE_SPOTS[name];
  const tops = tagTops(tags);
  const picture = (WIDTH * 2) / 3;
  // max(), %, px만 쓰는 식이라 그대로 셈한다.
  const px = (top: string) =>
    Number(
      new Function(
        'max',
        `return ${top
          .replaceAll('var(--tag-floor)', String(picture - HEIGHT + 108))
          .replaceAll(/([\d.]+)%/g, (_, n: string) => String((Number(n) / 100) * picture))
          .replaceAll('px', '')}`,
      )(Math.max),
    );
  const boxes = DISTRICTS.map(({ key }) => ({
    key,
    x: Math.min(Math.max(LEFT, (tags[key][0] / 100) * WIDTH), WIDTH - 50),
    y: px(tops[key]),
  }));
  for (const [index, a] of boxes.entries())
    for (const b of boxes.slice(index + 1))
      expect(
        Math.abs(a.x - b.x) >= TAG.width || Math.abs(a.y - b.y) >= TAG.height - 0.01,
        `${a.key}와 ${b.key}가 겹친다`,
      ).toBe(true);
  // 아래 명령 띠에 닿지 않는다.
  for (const box of boxes) expect(box.y, box.key).toBeLessThan(picture - 77);
});
