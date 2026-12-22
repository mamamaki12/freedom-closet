import { afterEach, describe, expect, it, vi } from 'vitest';
import { PhotoReadError, shrinkPhoto } from '../src/storage/photo';

/** 何をどの順に描いたかだけ記録する、にせの canvas */
function stubCanvas(jpegBytes: number) {
  const calls: string[] = [];
  const ctx = {
    fillStyle: '',
    fillRect: () => calls.push(`fill ${ctx.fillStyle}`),
    drawImage: () => calls.push('draw'),
  };
  vi.stubGlobal('createImageBitmap', async () => ({ width: 10, height: 10, close() {} }));
  vi.stubGlobal(
    'OffscreenCanvas',
    class {
      getContext = () => ctx;
      convertToBlob = async () => new Blob([new Uint8Array(jpegBytes)], { type: 'image/jpeg' });
    },
  );
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

describe('写真を縮める', () => {
  it('透明な背景が黒くならないよう、白く塗ってから描く', async () => {
    const calls = stubCanvas(100);
    const png = new Blob([new Uint8Array(50)], { type: 'image/png' });
    // JPEG のほうが大きくても、透明なままの PNG は残さない
    expect((await shrinkPhoto(png)).type).toBe('image/jpeg');
    expect(calls).toEqual(['fill #fff', 'draw']);
  });

  it('もとの JPEG のほうが小さければ、そのまま使う', async () => {
    stubCanvas(100);
    const jpeg = new Blob([new Uint8Array(50)], { type: 'image/jpeg' });
    expect(await shrinkPhoto(jpeg)).toBe(jpeg);
  });

  it('写真として開けないファイルは断る', async () => {
    vi.stubGlobal('createImageBitmap', async () => {
      throw new DOMException('decode');
    });
    await expect(shrinkPhoto(new Blob(['memo']))).rejects.toBeInstanceOf(PhotoReadError);
  });
});
