// 화면 묶음에 싣는 그림 경로 목록이다. 앞 경로와 겹치는 글자 수(36진수 두 글자) 뒤에 나머지만 적고 |로 잇는다.
// 줄바꿈과 따옴표가 없어 빌드한 파일에서도 같은 글자 그대로 찾을 수 있다(tools/public-assets/check.ts).
const LIMIT = 36 * 36 - 1;

export function packImagePaths(paths: readonly string[]): string {
  let previous = '';
  return [...paths]
    .sort()
    .map((path) => {
      if (!/^[\w./@-]+$/.test(path)) throw new Error(`그림 경로에 쓸 수 없는 글자가 있습니다: ${path}`);
      let shared = 0;
      while (shared < Math.min(LIMIT, previous.length, path.length) && path[shared] === previous[shared]) shared++;
      previous = path;
      return shared.toString(36).padStart(2, '0') + path.slice(shared);
    })
    .join('|');
}

export function unpackImagePaths(packed: string): string[] {
  let previous = '';
  return packed
    ? packed
        .split('|')
        .map((entry) => (previous = previous.slice(0, Number.parseInt(entry.slice(0, 2), 36)) + entry.slice(2)))
    : [];
}

const SOURCE = 'apps/web/src/';

/** 같은 고정 커밋에 있는 그림은 경로만 묶고, 주소 모양이 다른 그림은 그대로 둔다. */
export function packPublicImages(catalog: readonly { source: string; url: string }[], base: string) {
  const regular = (image: { source: string; url: string }) =>
    image.source.startsWith(SOURCE) && image.url === `${base}/public/${image.source.slice(SOURCE.length)}`;
  return {
    base,
    paths: packImagePaths(catalog.filter(regular).map((image) => image.source.slice(SOURCE.length))),
    others: catalog.filter((image) => !regular(image)).map((image) => [image.source, image.url] as const),
  };
}

export function unpackPublicImages(packed: ReturnType<typeof packPublicImages>): Map<string, string> {
  return new Map([
    ...packed.others,
    ...unpackImagePaths(packed.paths).map((path) => [SOURCE + path, `${packed.base}/public/${path}`] as const),
  ]);
}
