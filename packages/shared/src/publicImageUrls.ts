import catalog from './publicImageCatalog.json' with { type: 'json' };

// 화면 빌드에서는 apps/web/packedImages.ts가 이 파일을 경로만 묶은 표로 바꿔 끼운다. 내용은 같다.
export const publicImageUrls: ReadonlyMap<string, string> = new Map(catalog.map((image) => [image.source, image.url]));
