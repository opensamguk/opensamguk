// 고른 그림을 이 기기에서 다시 그려 PNG로 바꾼다. 원본 파일과 그 이름은 서버에 보내지 않는다.
export const PORTRAIT_FILE_LIMIT = 5_000_000;
const SIDE = 256;
const FAILED = '초상 이미지를 읽지 못했습니다.';

export class ImageFileError extends Error {}

/** 긴 변이 side를 넘으면 줄인다. 앞부분(data:...)을 뺀 base64 글을 돌려준다. */
export async function readImageFile(
  file: File,
  { side, type }: { side: number; type: 'image/png' | 'image/webp' },
): Promise<string> {
  if (file.size > PORTRAIT_FILE_LIMIT) throw new ImageFileError('5MB 이하의 이미지 파일을 선택하세요.');
  let image: ImageBitmap;
  try {
    image = await createImageBitmap(file);
  } catch {
    throw new ImageFileError('이미지 파일이 아닙니다.');
  }
  const canvas = document.createElement('canvas');
  try {
    const scale = Math.min(1, side / Math.max(image.width, image.height));
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new ImageFileError(FAILED);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
  } finally {
    image.close();
  }
  const [head, body] = canvas.toDataURL(type, 0.85).split(',');
  if (!body || !head?.endsWith(`${type};base64`)) throw new ImageFileError(FAILED);
  return body;
}

export const readPortraitFile = (file: File) => readImageFile(file, { side: SIDE, type: 'image/png' });
