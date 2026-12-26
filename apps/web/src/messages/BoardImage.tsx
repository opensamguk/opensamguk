import { useEffect, useRef, useState } from 'react';
import { ImageFileError, readImageFile } from '../portrait/readPortraitFile';

/** 서버가 받는 그림의 한도다. 넘으면 더 작게 다시 그린다. */
export const BOARD_IMAGE_BYTES = 700_000;
const SIDES = [1024, 800, 640, 480];

/** 고른 그림을 한도에 들 때까지 줄여 PNG로 바꾼다. */
export async function readBoardImage(file: File): Promise<string> {
  for (const side of SIDES) {
    const png = await readImageFile(file, { side, type: 'image/png' });
    if (Math.ceil((png.length * 3) / 4) <= BOARD_IMAGE_BYTES) return png;
  }
  throw new ImageFileError('그림이 너무 큽니다. 더 단순한 그림을 고르세요.');
}

/** 글에 붙은 그림. 그 게시판을 읽을 수 있는 사람만 서버가 내준다. */
export function BoardImage({ id, title }: { id: string | null; title: string }) {
  const [failed, setFailed] = useState(false);
  if (id === null) return null;
  if (failed) return <p>그림을 불러오지 못했습니다.</p>;
  return (
    <img
      src={`/trpc/board-image/${encodeURIComponent(id)}`}
      alt={`${title}에 붙은 그림`}
      loading="lazy"
      style={{ display: 'block', maxWidth: '100%', height: 'auto' }}
      onError={() => setFailed(true)}
    />
  );
}

/** 보내기 전의 그림이다. 보안 정책이 글자로 된 그림 주소를 막으므로 그림판에 그린다. */
function Preview({ png }: { png: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let live = true;
    const bytes = Uint8Array.from(atob(png), (letter) => letter.charCodeAt(0));
    createImageBitmap(new Blob([bytes], { type: 'image/png' })).then(
      (image) => {
        const target = canvas.current;
        if (live && target) {
          const scale = Math.min(1, 240 / Math.max(image.width, image.height));
          target.width = Math.max(1, Math.round(image.width * scale));
          target.height = Math.max(1, Math.round(image.height * scale));
          target.getContext('2d')?.drawImage(image, 0, 0, target.width, target.height);
        }
        image.close();
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, [png]);
  return <canvas ref={canvas} role="img" aria-label="붙일 그림" width={240} height={1} style={{ display: 'block' }} />;
}

/** 글이나 댓글에 붙일 그림 한 장을 고른다. */
export function BoardImageField({
  image,
  onChange,
}: {
  image: string | null;
  onChange: (image: string | null) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  return (
    <div>
      <label>
        그림{' '}
        <input
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            if (!file) return;
            setError(null);
            readBoardImage(file).then(onChange, (reason: unknown) =>
              setError(reason instanceof ImageFileError ? reason.message : '그림을 붙이지 못했습니다.'),
            );
          }}
        />
      </label>
      {error ? <p role="alert">{error}</p> : null}
      {image ? (
        <>
          <Preview png={image} />
          <button type="button" onClick={() => onChange(null)}>
            그림 빼기
          </button>
        </>
      ) : null}
    </div>
  );
}
