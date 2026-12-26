import { describe, expect, it } from 'vitest';
import catalog from './publicImageCatalog.json' with { type: 'json' };
import { packImagePaths, packPublicImages, unpackImagePaths, unpackPublicImages } from './publicImagePaths';

describe('화면에 싣는 그림 경로 목록', () => {
  it('숫자로 시작하는 이름과 겹치는 앞부분을 되살린다', () => {
    const paths = ['art/a/1.webp', 'art/a/10.webp', 'art/a/10/2.webp', 'b.svg'];
    expect(unpackImagePaths(packImagePaths(paths)).sort()).toEqual([...paths].sort());
    expect(unpackImagePaths(packImagePaths([]))).toEqual([]);
    expect(() => packImagePaths(['a|b'])).toThrow('쓸 수 없는 글자');
  });
  it('실제 승인 목록의 주소가 하나도 바뀌지 않는다', () => {
    const base = catalog.find((image) => image.url.endsWith('.webp'))!.url.split('/public/')[0]!;
    const packed = packPublicImages(catalog, base);
    expect(packed.others.length).toBeLessThan(10);
    const urls = unpackPublicImages(packed);
    expect(urls.size).toBe(catalog.length);
    for (const image of catalog) expect(urls.get(image.source)).toBe(image.url);
  });
});
