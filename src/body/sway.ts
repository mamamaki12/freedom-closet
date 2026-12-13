// 3Dを回したときの服の揺れ。服の動きを全部計算するかわりに、服ごとに「ばね」を1つ持たせる。
//   - ひねれ：回し始めると、すそが遅れてついてきて、止めると行き過ぎて戻る（ばねと、空気の抵抗）
//   - 広がり：速く回すほど、すそが外へ広がって少し持ち上がる
//   - 波打ち：すそが動いているあいだ、すその近くが細かく波打つ（止まっているときも、ごく小さく）
// 頂点ごとの重み（drape.ts の swing 属性）に、このばねの値を掛けて、描くときに形を動かす（model3d.ts の clothShader）。
// やわらかい素材ほど大きくゆっくり、長く揺れ、硬い素材は小さく早く止まる。
import * as THREE from 'three';
import type { FabricSpec } from './fabric';

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** シェーダーに渡す値：x ひねれ（ラジアン）・y 広がり（身長＝1）・z 波打ちの深さ・w 時間（秒） */
export interface SwayUniform {
  value: THREE.Vector4;
}

interface Spring {
  u: SwayUniform;
  w0: number;
  zeta: number;
  /** やわらかさ（0 硬い〜1 やわらかい）。ひねれ・広がり・波打ちの大きさに掛ける */
  soft: number;
  th: number;
  thv: number;
  fl: number;
  flv: number;
  rip: number;
}

/** ひねれの上限（すそで約 17°）と、広がりの上限（身長の 1.6%） */
const MAX_TWIST = 0.3;
const MAX_FLARE = 0.016;

export class Sway {
  private springs: Spring[] = [];
  private omega = 0;
  private alpha = 0;
  private time = 0;
  /** 止まっているときの、すその小さな波打ち（動きを減らす設定の人には 0） */
  idle = 1;

  /** 服1着ぶんのばねを作る。返す値を、その服の材質に渡す */
  add(spec: FabricSpec): SwayUniform {
    const u = { value: new THREE.Vector4() };
    const stiff = spec.stiff;
    this.springs.push({
      u,
      // ゆれの速さ：やわらかい布は 1 秒に約 0.8 回、硬い布は約 1.4 回
      w0: lerp(5, 9, stiff),
      // 止まりやすさ：やわらかい布は何回か行き来し、硬い布はすぐ止まる
      zeta: lerp(0.13, 0.45, stiff),
      soft: 1 - stiff,
      th: 0,
      thv: 0,
      fl: 0,
      flv: 0,
      rip: 0,
    });
    return u;
  }

  /** いまの値（テスト用） */
  state(i: number): { twist: number; flare: number; ripple: number } {
    const s = this.springs[i];
    return { twist: s.th, flare: s.fl, ripple: s.rip };
  }

  /**
   * dt 秒すすめる。omega は体が回る速さ（ラジアン/秒、上から見て左回りが正）。
   * カメラが体のまわりを回るときは、カメラの向きの変化の逆
   */
  step(dt: number, omega: number): void {
    dt = clamp(dt, 0, 0.1);
    if (dt <= 0) return;
    this.time += dt;
    // 回る速さの変わり方（加速）。指の動きのがたつきを少しならす
    const a = (omega - this.omega) / dt;
    this.alpha += (a - this.alpha) * Math.min(1, dt * 30);
    this.omega = omega;
    const n = Math.ceil(dt / (1 / 240));
    const h = dt / n;
    for (const s of this.springs) {
      const gain = 0.55 + 0.45 * s.soft;
      // 空気の抵抗で、回っているあいだは、すそが少し遅れたまま
      const lag = -0.03 * omega * gain;
      // 外へ広がる量は回る速さの2乗に比べて（遠心力）
      const flare = Math.min(MAX_FLARE, 0.0045 * omega * omega * gain);
      for (let k = 0; k < n; k++) {
        const acc =
          -s.w0 * s.w0 * (s.th - lag) - 2 * s.zeta * s.w0 * s.thv - this.alpha * 0.1 * gain;
        s.thv += acc * h;
        s.th = clamp(s.th + s.thv * h, -MAX_TWIST, MAX_TWIST);
        const facc = -s.w0 * s.w0 * (s.fl - flare) - 2 * s.zeta * s.w0 * s.flv;
        s.flv += facc * h;
        s.fl = clamp(s.fl + s.flv * h, -MAX_FLARE * 0.2, MAX_FLARE);
      }
      // 波打ちは、すそが動く速さに合わせて、ゆっくり増えて減る
      const want = Math.min(
        0.004,
        Math.abs(s.thv) * 0.004 * (0.5 + s.soft) + this.idle * 0.0006 * (0.4 + s.soft),
      );
      s.rip += (want - s.rip) * Math.min(1, dt * 4);
      s.u.value.set(s.th, s.fl, s.rip, this.time);
    }
  }

  /** 揺れが止まっているか（止まっていれば描き直さなくてよい） */
  get settled(): boolean {
    return this.springs.every(
      (s) => Math.abs(s.th) < 1e-4 && Math.abs(s.thv) < 1e-3 && Math.abs(s.fl) < 1e-5,
    );
  }
}
