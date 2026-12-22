// 保存する前に写真を縮める。スマホの写真は1枚3〜5MBあり、そのまま保存すると
// 端末の容量を圧迫し、クローゼットの一覧やバックアップも重くなるため。
const MAX_SIDE = 1280;
const QUALITY = 0.85;

/** 写真として開けないファイル（画像でない・壊れている・この端末が知らない形式） */
export class PhotoReadError extends Error {}

export async function shrinkPhoto(photo: Blob): Promise<Blob> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(photo);
  } catch {
    throw new PhotoReadError('この端末では写真として開けないファイルでした');
  }
  try {
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const small = await toJpeg(bitmap, width, height);
    // JPEG 以外は背景が透明なことがあるので、大きくなっても白い背景の JPEG にそろえる
    return small && (small.size < photo.size || photo.type !== 'image/jpeg') ? small : photo;
  } finally {
    bitmap.close();
  }
}

/** JPEG は透明にできず、塗らないと透明なところが黒くなるので、先に白く塗る */
function drawOnWhite(
  ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D,
  bitmap: ImageBitmap,
  width: number,
  height: number,
) {
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(bitmap, 0, 0, width, height);
}

async function toJpeg(bitmap: ImageBitmap, width: number, height: number): Promise<Blob | null> {
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    drawOnWhite(ctx, bitmap, width, height);
    return canvas.convertToBlob({ type: 'image/jpeg', quality: QUALITY });
  }
  // 古いSafariなど OffscreenCanvas がない環境
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  drawOnWhite(ctx, bitmap, width, height);
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', QUALITY));
}
