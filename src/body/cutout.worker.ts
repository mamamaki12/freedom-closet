// 切り抜きAIを、画面とは別のスレッドで動かす（計算のあいだも、タップやスクロールが止まらないように）
import * as ort from 'onnxruntime-web/webgpu';
import { createModel, type Ort, type RunModel } from './cutoutModel';

/** 最初に model（と ONNX Runtime の置き場所）を、そのあと写真を1枚ずつ受け取る */
export type CutoutRequest =
  { model: Uint8Array; wasm: Partial<Ort['env']['wasm']> } | { input: Float32Array };
/** ok: false は、このスレッドでは動かせなかった */
export type CutoutReply = { ok: boolean; out?: Float32Array };

let run: RunModel | undefined;

self.addEventListener('message', async (e: MessageEvent<CutoutRequest>) => {
  let reply: CutoutReply = { ok: false };
  try {
    if ('model' in e.data) {
      Object.assign(ort.env.wasm, e.data.wasm);
      run = await createModel(ort as unknown as Ort, e.data.model);
      reply = { ok: !!run };
    } else if (run) reply = { ok: true, out: await run(e.data.input) };
  } catch {
    // ok: false を返す
  }
  self.postMessage(reply);
});
