// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BOARD_IMAGE_BYTES, BoardImage, BoardImageField, readBoardImage } from './BoardImage';

const file = new File(['x'], '../../비밀 이름.png', { type: 'image/png' });
/** 그린 크기에 비례해 바이트가 늘어나는 그림판이다. */
function stubCanvas(bytesPerSide: number) {
  const sides: number[] = [];
  vi.stubGlobal('createImageBitmap', async () => ({ width: 4000, height: 2000, close: () => {} }));
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: () => {} } as never);
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockImplementation(function (this: HTMLCanvasElement) {
    sides.push(this.width);
    return `data:image/png;base64,${'A'.repeat(this.width * bytesPerSide)}`;
  });
  return sides;
}
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('게시판 그림 (AC-INT-32-6)', () => {
  it('한도에 들 때까지 줄이고, 끝내 크면 거절한다', async () => {
    const sides = stubCanvas(1200);
    const png = await readBoardImage(file);
    expect(sides).toEqual([1024, 800, 640]);
    expect((png.length * 3) / 4).toBeLessThanOrEqual(BOARD_IMAGE_BYTES);
    vi.restoreAllMocks();
    stubCanvas(3000);
    await expect(readBoardImage(file)).rejects.toThrow('그림이 너무 큽니다');
  });
  it('고른 그림을 보이고 다시 뺄 수 있다', async () => {
    stubCanvas(100);
    const change = vi.fn();
    const { rerender } = render(<BoardImageField image={null} onChange={change} />);
    fireEvent.change(screen.getByLabelText('그림'), { target: { files: [file] } });
    await waitFor(() => expect(change).toHaveBeenCalledWith(expect.stringMatching(/^A+$/)));
    rerender(<BoardImageField image="AAAA" onChange={change} />);
    const preview = screen.getByRole('img', { name: '붙일 그림' });
    await waitFor(() =>
      expect([preview.getAttribute('width'), preview.getAttribute('height')]).toEqual(['240', '120']),
    );
    fireEvent.click(screen.getByRole('button', { name: '그림 빼기' }));
    expect(change).toHaveBeenLastCalledWith(null);
  });
  it('글에 붙은 그림은 번호로만 부르고, 못 받으면 알린다', () => {
    const { container } = render(<BoardImage id="abc" title="작전도" />);
    const image = screen.getByRole('img', { name: '작전도에 붙은 그림' });
    expect(image.getAttribute('src')).toBe('/trpc/board-image/abc');
    fireEvent.error(image);
    expect(container.textContent).toBe('그림을 불러오지 못했습니다.');
  });
});
