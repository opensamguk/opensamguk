import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';
import PUBLIC_IMAGES from '@opensamguk/shared/public-image-catalog' with { type: 'json' };
import { packPublicImages } from '@opensamguk/shared/public-image-paths';

const shared = (name: string) =>
  fileURLToPath(new URL(`../../packages/shared/src/${name}`, import.meta.url)).replaceAll('\\', '/');

// 승인 목록에는 그림마다 긴 주소와 해시가 있어 그대로 실으면 첫 화면이 1MB 커진다. 빌드에서만 경로 표로 바꾼다.
export function packedImages(): Plugin {
  const target = shared('publicImageUrls.ts');
  return {
    name: 'opensamguk:packed-images',
    apply: 'build',
    enforce: 'pre',
    load(id) {
      if (id.replaceAll('\\', '/').split('?')[0] !== target) return null;
      const base = PUBLIC_IMAGES.find((image) => image.url.endsWith('.webp'))!.url.split('/public/')[0]!;
      return `import { unpackPublicImages } from ${JSON.stringify(shared('publicImagePaths.ts'))};
export const publicImageUrls = unpackPublicImages(${JSON.stringify(packPublicImages(PUBLIC_IMAGES, base))});`;
    },
  };
}
