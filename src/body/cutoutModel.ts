// 切り抜きAI（U2-Netp）を ONNX Runtime で動かすところ。
// ふだんは別のスレッド（cutout.worker.ts）で、そこで動かせない端末では画面と同じスレッド（cutout.ts）で使う。
import type { Tensor } from 'onnxruntime-web';

/** モデルに入れる写真の大きさ（正方形） */
export const SIZE = 320;

export type Ort = typeof import('onnxruntime-web');
/** 写真（cutout.ts の toInput）を入れると、各点の服らしさが返る */
export type RunModel = (input: Float32Array) => Promise<Float32Array>;

/** 動かせる方法がなければ undefined */
export async function createModel(ort: Ort, model: Uint8Array): Promise<RunModel | undefined> {
  const gpu = typeof navigator !== 'undefined' && 'gpu' in navigator;
  for (const ep of gpu ? ['webgpu', 'wasm'] : ['wasm']) {
    try {
      const session = await ort.InferenceSession.create(model, { executionProviders: [ep] });
      return async (input) => {
        const feeds: Record<string, Tensor> = {
          [session.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, SIZE, SIZE]),
        };
        const out = await session.run(feeds);
        const data = (await out[session.outputNames[0]].getData()) as Float32Array;
        const first = data.slice(0, SIZE * SIZE);
        for (const t of Object.values(out)) t.dispose?.();
        return first;
      };
    } catch {
      // WebGPU で作れない端末は wasm（CPU）で
    }
  }
  return undefined;
}
