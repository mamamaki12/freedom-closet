// 床に置いた服の写真に写ったシワ・折り目の濃淡（影）をならす。
// 写真の濃淡をそのまま3Dの服に貼ると、床に置いたときの折り目やシワが、体に着せても強調されて残る
// （着たときのシワは、体に沿った別の形になるはず）。ここでは、色や柄は残して、
// 「同じ色の生地のまわりと比べて明るい・暗い」という濃淡だけを弱める。
//   1. 縮めた絵で、色と明るさが近いところ同士の平均の明るさ（地の明るさ）を求める（ふちを守る平均）
//   2. 各画素の明るさと地の明るさの差（シワ・折り目の濃淡）を、倍率として打ち消す。色の比は変えない
// 柄のふち（色が違う・明るさが大きく違うところ）は平均に混ぜないので、プリントやボーダーは消えない。
// 粗い単位（大きな折り目・ふくらみ）から細かい単位（細いシワの線）へ、2回に分けてならす。

/** 1回ぶんの設定 */
export interface ShadingPass {
  /** 縮める倍率（大きいほど粗い。シワの大きさの目安） */
  scale: number;
  /** 地の明るさを求める窓の半径（縮めた絵の画素数） */
  radius: number;
  /** 明るさの差（対数）がこの大きさをこえるところは、柄とみなして平均に混ぜない目安 */
  rangeY: number;
  /** 色みの差がこの大きさをこえるところは、柄とみなして平均に混ぜない目安 */
  rangeC: number;
}

/** 1枚貼る用の模様（512×640）：大きな折り目 → 細いシワ */
export const WHOLE_PASSES: ShadingPass[] = [
  { scale: 5, radius: 8, rangeY: 0.4, rangeC: 0.05 },
  { scale: 3, radius: 5, rangeY: 0.5, rangeC: 0.05 },
];

/** 敷き詰める用の生地の見本（128×128）。見本は服の一部なので、細かい単位から */
export const SWATCH_PASSES: ShadingPass[] = [
  { scale: 2, radius: 6, rangeY: 0.4, rangeC: 0.05 },
  { scale: 1, radius: 4, rangeY: 0.5, rangeC: 0.05 },
];

export interface ShadingOptions {
  /** 打ち消す割合（0〜1）。1 でシワの濃淡をほぼ消す */
  strength?: number;
  passes?: ShadingPass[];
  /**
   * 明るさの差をシワとみなす幅にかける倍率（既定 1）。無地の服は柄を守る必要がないので大きくする。
   * 柄のある服は 1 のままにして、プリントやボーダーのふちを残す
   */
  range?: number;
}

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

const toLinear = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  const c = i / 255;
  toLinear[i] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}
const LIN_STEPS = 4096;
const fromLinearTable = new Uint8Array(LIN_STEPS + 1);
for (let i = 0; i <= LIN_STEPS; i++) {
  const v = i / LIN_STEPS;
  const c = v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055;
  fromLinearTable[i] = clamp(Math.round(c * 255), 0, 255);
}
const fromLinear = (v: number) => fromLinearTable[clamp(Math.round(v * LIN_STEPS), 0, LIN_STEPS)];

/** 重み exp(-q) の表（q は 0〜QMAX。それ以上は 0 とみなす） */
const QMAX = 8;
const EXP_STEPS = 512;
const expTable = new Float32Array(EXP_STEPS + 1);
for (let i = 0; i <= EXP_STEPS; i++) expTable[i] = Math.exp((-i * QMAX) / EXP_STEPS);

/** 打ち消す倍率（対数）の上限。これ以上は、柄や形とみなして直さない */
const GAIN_LIMIT = Math.log(2.2);

function smoothPass(
  px: Uint8ClampedArray,
  w: number,
  h: number,
  valid: Uint8Array,
  pass: ShadingPass,
  strength: number,
  range: number,
): void {
  const f = pass.scale;
  const R = pass.radius;
  // ---- 縮めた絵（服の部分だけの平均）
  const sw = Math.max(2, Math.ceil(w / f));
  const sh = Math.max(2, Math.ceil(h / f));
  const n = sw * sh;
  const cnt = new Float32Array(n);
  const sr = new Float32Array(n);
  const sg = new Float32Array(n);
  const sb = new Float32Array(n);
  for (let y = 0; y < h; y++) {
    const row = Math.min(sh - 1, Math.floor(y / f)) * sw;
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!valid[i]) continue;
      const o = row + Math.min(sw - 1, Math.floor(x / f));
      cnt[o]++;
      sr[o] += toLinear[px[i * 4]];
      sg[o] += toLinear[px[i * 4 + 1]];
      sb[o] += toLinear[px[i * 4 + 2]];
    }
  }
  const ok = new Uint8Array(n);
  const Y = new Float32Array(n);
  const Ca = new Float32Array(n);
  const Cb = new Float32Array(n);
  const E = 0.01;
  for (let o = 0; o < n; o++) {
    // 縮めた1画素のうち、服が 4 割以上のところだけ使う
    if (cnt[o] < f * f * 0.4) continue;
    ok[o] = 1;
    const r = sr[o] / cnt[o];
    const g = sg[o] / cnt[o];
    const b = sb[o] / cnt[o];
    Y[o] = Math.log(0.2126 * r + 0.7152 * g + 0.0722 * b + E);
    const t = r + g + b + 0.02;
    Ca[o] = (r - g) / t;
    Cb[o] = (b - g) / t;
  }

  // ---- 地の明るさ：色と明るさが近いところだけで平均する（ふちを守る平均）
  const side = 2 * R + 1;
  const spatial = new Float32Array(side * side);
  const s2 = (R * 0.6) ** 2;
  for (let dy = -R; dy <= R; dy++)
    for (let dx = -R; dx <= R; dx++)
      spatial[(dy + R) * side + dx + R] = Math.exp(-(dx * dx + dy * dy) / (2 * s2));
  const iy = 1 / (2 * (pass.rangeY * range) ** 2);
  const ic = 1 / (2 * pass.rangeC * pass.rangeC);
  const qScale = EXP_STEPS / QMAX;
  const gain = new Float32Array(n);
  for (let y = 0; y < sh; y++)
    for (let x = 0; x < sw; x++) {
      const o = y * sw + x;
      if (!ok[o]) continue;
      const y0 = Math.max(0, y - R);
      const y1 = Math.min(sh - 1, y + R);
      const x0 = Math.max(0, x - R);
      const x1 = Math.min(sw - 1, x + R);
      const Yo = Y[o];
      const Ao = Ca[o];
      const Bo = Cb[o];
      let acc = 0;
      let wsum = 0;
      for (let yy = y0; yy <= y1; yy++) {
        let k = (yy - y + R) * side + (x0 - x + R);
        for (let p = yy * sw + x0, end = yy * sw + x1; p <= end; p++, k++) {
          if (!ok[p]) continue;
          const dY = Y[p] - Yo;
          const dA = Ca[p] - Ao;
          const dB = Cb[p] - Bo;
          const q = (dY * dY * iy + (dA * dA + dB * dB) * ic) * qScale;
          if (q >= EXP_STEPS) continue;
          const wt = spatial[k] * expTable[q | 0];
          acc += wt * Y[p];
          wsum += wt;
        }
      }
      const base = wsum > 0 ? acc / wsum : Yo;
      gain[o] = clamp((base - Yo) * strength, -GAIN_LIMIT, GAIN_LIMIT);
    }

  // ---- 元の大きさへなめらかに戻して、倍率として掛ける（服の部分の縮小画素だけで補間する）
  for (let y = 0; y < h; y++) {
    const fy = clamp((y + 0.5) / f - 0.5, 0, sh - 1);
    const ya = Math.floor(fy);
    const yb = Math.min(sh - 1, ya + 1);
    const ty = fy - ya;
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!valid[i]) continue;
      const fx = clamp((x + 0.5) / f - 0.5, 0, sw - 1);
      const xa = Math.floor(fx);
      const xb = Math.min(sw - 1, xa + 1);
      const tx = fx - xa;
      const pa = ya * sw + xa;
      const pb = ya * sw + xb;
      const pc = yb * sw + xa;
      const pd = yb * sw + xb;
      const wa = (1 - tx) * (1 - ty) * ok[pa];
      const wb = tx * (1 - ty) * ok[pb];
      const wc = (1 - tx) * ty * ok[pc];
      const wd = tx * ty * ok[pd];
      const ws = wa + wb + wc + wd;
      if (ws <= 0) continue;
      const m = Math.exp((wa * gain[pa] + wb * gain[pb] + wc * gain[pc] + wd * gain[pd]) / ws);
      const j = i * 4;
      px[j] = fromLinear(toLinear[px[j]] * m);
      px[j + 1] = fromLinear(toLinear[px[j + 1]] * m);
      px[j + 2] = fromLinear(toLinear[px[j + 2]] * m);
    }
  }
}

/**
 * 服の写真の、シワ・折り目の濃淡をならす（px を書き換える）。
 * px は RGBA（w×h）で、valid[i] が 1 の画素（服の部分）だけを使い、直す。柄・色・細かい織り目は残る
 */
export function flattenShading(
  px: Uint8ClampedArray,
  w: number,
  h: number,
  valid: Uint8Array,
  opts: ShadingOptions = {},
): void {
  const strength = clamp(opts.strength ?? 1, 0, 1);
  if (strength <= 0) return;
  const range = opts.range ?? 1;
  for (const pass of opts.passes ?? WHOLE_PASSES)
    smoothPass(px, w, h, valid, pass, strength, range);
}

export interface BaseOptions {
  /** 地の色へ寄せる割合（0〜1） */
  strength?: number;
  /** 縮める倍率（この大きさより細かい織り目は残る） */
  scale?: number;
  /** くり返す回数（1回ごとに、地の色に近いところほど強く寄る。既定 2） */
  passes?: number;
  /** 明るさ（対数）が地からこれだけ離れたところまでを、シワ・影として地の色へ寄せる目安 */
  lumTol?: number;
  /** 地より暗いところの lumTol（省略は lumTol と同じ）。折り目・縫い目の影は、ロゴより暗さの差が小さい */
  darkTol?: number;
  /** 色みがこれだけ離れたところまでを、シワ・ハイライトとして地の色へ寄せる目安 */
  chromaTol?: number;
}

/** 中央値（a は書き換える） */
function median(a: Float32Array, n: number): number {
  const s = a.subarray(0, n).sort();
  return n > 0 ? s[n >> 1] : 0;
}

/**
 * 無地の服：写真に残った大きな影・シワ・ハイライトを、服の地の色（中央値）へ寄せて消す（px を書き換える）。
 * 無地の服には「柄」がないので、地の色と近い明るさ・色みのところは、すべて地の色の濃淡として扱う。
 * 地の色から大きく離れたところ（ロゴ・ポケット・切り替え・首の中の暗いところ）は、寄せない。
 * 細かい織り目は残す（寄せるのは縮めた絵の差だけ）
 */
export function pullToBase(
  px: Uint8ClampedArray,
  w: number,
  h: number,
  valid: Uint8Array,
  opts: BaseOptions = {},
): void {
  for (let i = 0; i < (opts.passes ?? 2); i++) pullOnce(px, w, h, valid, opts);
}

function pullOnce(
  px: Uint8ClampedArray,
  w: number,
  h: number,
  valid: Uint8Array,
  opts: BaseOptions,
): void {
  const strength = clamp(opts.strength ?? 0.9, 0, 1);
  if (strength <= 0) return;
  const f = opts.scale ?? 4;
  const tY = opts.lumTol ?? 0.9;
  const tD = opts.darkTol ?? tY;
  const tC = opts.chromaTol ?? 0.15;
  const sw = Math.max(2, Math.ceil(w / f));
  const sh = Math.max(2, Math.ceil(h / f));
  const n = sw * sh;
  const cnt = new Float32Array(n);
  const sr = new Float32Array(n);
  const sg = new Float32Array(n);
  const sb = new Float32Array(n);
  for (let y = 0; y < h; y++) {
    const row = Math.min(sh - 1, Math.floor(y / f)) * sw;
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!valid[i]) continue;
      const o = row + Math.min(sw - 1, Math.floor(x / f));
      cnt[o]++;
      sr[o] += toLinear[px[i * 4]];
      sg[o] += toLinear[px[i * 4 + 1]];
      sb[o] += toLinear[px[i * 4 + 2]];
    }
  }
  const ok = new Uint8Array(n);
  const Y = new Float32Array(n);
  const Ca = new Float32Array(n);
  const Cb = new Float32Array(n);
  let m = 0;
  for (let o = 0; o < n; o++) {
    if (cnt[o] < f * f * 0.4) continue;
    ok[o] = 1;
    m++;
    const r = sr[o] / cnt[o];
    const g = sg[o] / cnt[o];
    const b = sb[o] / cnt[o];
    Y[o] = Math.log(0.2126 * r + 0.7152 * g + 0.0722 * b + 0.01);
    const t = r + g + b + 0.02;
    Ca[o] = (r - g) / t;
    Cb[o] = (b - g) / t;
  }
  if (m < 4) return;
  // ---- 地の色：服の部分の中央値
  const tmp = new Float32Array(m);
  const med = (src: Float32Array) => {
    let k = 0;
    for (let o = 0; o < n; o++) if (ok[o]) tmp[k++] = src[o];
    return median(tmp, k);
  };
  const Y0 = med(Y);
  const A0 = med(Ca);
  const B0 = med(Cb);
  // ---- 地の色に近いところほど強く寄せる（近いほど 1、離れると急に 0）
  const gY = new Float32Array(n);
  const gA = new Float32Array(n);
  const gB = new Float32Array(n);
  for (let o = 0; o < n; o++) {
    if (!ok[o]) continue;
    const dy = (Y[o] - Y0) / (Y[o] < Y0 ? tD : tY);
    const ca = Ca[o] - A0;
    const cb = Cb[o] - B0;
    const dc = Math.sqrt(ca * ca + cb * cb) / tC;
    const b = strength / ((1 + dy ** 4) * (1 + dc ** 4));
    gY[o] = (Y0 - Y[o]) * b;
    gA[o] = (A0 - Ca[o]) * b;
    gB[o] = (B0 - Cb[o]) * b;
  }
  // ---- 元の大きさへなめらかに戻して、画素ごとに掛ける・ずらす
  for (let y = 0; y < h; y++) {
    const fy = clamp((y + 0.5) / f - 0.5, 0, sh - 1);
    const ya = Math.floor(fy);
    const yb = Math.min(sh - 1, ya + 1);
    const ty = fy - ya;
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!valid[i]) continue;
      const fx = clamp((x + 0.5) / f - 0.5, 0, sw - 1);
      const xa = Math.floor(fx);
      const xb = Math.min(sw - 1, xa + 1);
      const tx = fx - xa;
      const pa = ya * sw + xa;
      const pb = ya * sw + xb;
      const pc = yb * sw + xa;
      const pd = yb * sw + xb;
      const wa = (1 - tx) * (1 - ty) * ok[pa];
      const wb = tx * (1 - ty) * ok[pb];
      const wc = (1 - tx) * ty * ok[pc];
      const wd = tx * ty * ok[pd];
      const ws = wa + wb + wc + wd;
      if (ws <= 0) continue;
      const iw = 1 / ws;
      const dY = (wa * gY[pa] + wb * gY[pb] + wc * gY[pc] + wd * gY[pd]) * iw;
      const dA = (wa * gA[pa] + wb * gA[pb] + wc * gA[pc] + wd * gA[pd]) * iw;
      const dB = (wa * gB[pa] + wb * gB[pb] + wc * gB[pc] + wd * gB[pd]) * iw;
      const j = i * 4;
      const r = toLinear[px[j]];
      const g = toLinear[px[j + 1]];
      const b = toLinear[px[j + 2]];
      // 色みをずらしてから、明るさを（元の明るさ × 倍率）に合わせる
      const t = r + g + b + 0.02;
      const a = (r - g) / t + dA;
      const c = (b - g) / t + dB;
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const gg = (t * (1 - a - c)) / 3;
      const rr = gg + a * t;
      const bb = gg + c * t;
      const l2 = 0.2126 * rr + 0.7152 * gg + 0.0722 * bb;
      const k = l2 > 1e-5 ? ((lum + 0.01) * Math.exp(dY) - 0.01) / l2 : 1;
      px[j] = fromLinear(Math.max(0, rr) * k);
      px[j + 1] = fromLinear(Math.max(0, gg) * k);
      px[j + 2] = fromLinear(Math.max(0, bb) * k);
    }
  }
}

/**
 * 無地の服：地の色へ寄せたあとに、切れぎれに残った細い線（折り目・縫い目・ひもの跡）を消す（px を書き換える）。
 * 地の色との差がある画素をつながりごとに見て、どこも差が小さいものを地の色の濃淡へ戻す。
 * 色みが地と同じなら、細い線と、ほとんどが薄いかげは、一部が濃くても戻す（折り目・縫い目の陰）。
 * ロゴ・ボタン・切り替えのように、はっきり違う画素を含むつながりは、ふちまでそのまま残す。
 * neck を渡すと、首の前（上からその割合まで、横はまん中の 4 割）に収まるものは濃くても消す（えりの内側のタグの切れはし）。
 * zip（前のまん中の横の位置。0〜1）を渡すと、その近くの縦の細い線も消す（前の線は3Dで描くので、写真のファスナーと二重になる）
 */
export function dropFaintMarks(
  px: Uint8ClampedArray,
  w: number,
  h: number,
  valid: Uint8Array,
  {
    from = 0.07,
    lum = 0.75,
    chroma = 0.12,
    shade = 1.7,
    neck = 0,
    zip = undefined as number | undefined,
  } = {},
): void {
  const n = w * h;
  const Y = new Float32Array(n);
  const lin = (i: number) => [0, 1, 2].map((e) => toLinear[px[i * 4 + e]]);
  // 地の色：チャンネルごとの中央値
  const list: number[] = [];
  for (let i = 0; i < n; i++) if (valid[i]) list.push(i);
  if (list.length < 16) return;
  const base = [0, 1, 2].map((e) =>
    median(
      Float32Array.from(list, (i) => toLinear[px[i * 4 + e]]),
      list.length,
    ),
  );
  const luma = (c: number[]) => Math.log(0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2] + 0.01);
  const tint = (c: number[]) => {
    const t = c[0] + c[1] + c[2] + 0.02;
    return [(c[0] - c[1]) / t, (c[2] - c[1]) / t];
  };
  const Y0 = luma(base);
  const [A0, B0] = tint(base);
  const C = new Float32Array(n);
  const marked = new Uint8Array(n);
  for (const i of list) {
    const c = lin(i);
    const [a, b] = tint(c);
    Y[i] = luma(c) - Y0;
    C[i] = Math.hypot(a - A0, b - B0);
    if (Math.abs(Y[i]) > from || C[i] > from * 0.4) marked[i] = 1;
  }
  const stack: number[] = [];
  for (const s of list) {
    if (marked[s] !== 1) continue;
    const part: number[] = [];
    // 地との差のいちばん大きいところ（明るさ・色み）と明るさの平均、幅が 3 画素あるところの数
    let [maxY, maxC, sumY, solid] = [0, 0, 0, 0];
    stack.push(s);
    marked[s] = 2;
    while (stack.length) {
      const i = stack.pop()!;
      part.push(i);
      maxY = Math.max(maxY, Math.abs(Y[i]));
      maxC = Math.max(maxC, C[i]);
      sumY += Math.abs(Y[i]);
      const x = i % w;
      let around = 0;
      for (let dy = -w; dy <= w; dy += w)
        for (let dx = -1; dx <= 1; dx++) {
          const j = i + dy + dx;
          if (x + dx < 0 || x + dx >= w || j < 0 || j >= n || !marked[j]) continue;
          around++;
          if (marked[j] !== 1) continue;
          marked[j] = 2;
          stack.push(j);
        }
      if (around === 9) solid++;
    }
    const faint = maxY < lum && maxC < chroma;
    const shadow =
      maxY < shade &&
      maxC < chroma * 0.8 &&
      (solid < part.length * 0.3 || sumY < part.length * 0.45);
    const tag =
      neck > 0 && part.every((i) => i < neck * n && Math.abs(((i % w) + 0.5) / w - 0.5) < 0.2);
    let ratio = 0;
    if (zip !== undefined && part.every((i) => Math.abs(((i % w) + 0.5) / w - zip) < 0.2)) {
      const xs = part.map((i) => i % w);
      const wide = xs.reduce((a, b) => Math.max(a, b)) - xs.reduce((a, b) => Math.min(a, b)) + 1;
      const tall =
        Math.floor(part.reduce((a, b) => Math.max(a, b)) / w) -
        Math.floor(part.reduce((a, b) => Math.min(a, b)) / w) +
        1;
      ratio = tall / wide;
    }
    if (!faint && !shadow && !tag && ratio < 2.5) continue;
    for (const i of part) {
      // 織り目くらいの濃淡（from の半分まで）は残す
      const k = Math.exp(clamp(Y[i], -from / 2, from / 2));
      for (let e = 0; e < 3; e++) px[i * 4 + e] = fromLinear(base[e] * k);
    }
  }
}
