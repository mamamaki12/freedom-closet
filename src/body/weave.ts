// 布の表面の細かい凹凸（編み目・織り目・起毛など）を、つなぎ目なくくり返せる小さな模様にする。
//   R：高さ（0〜1）、G：糸の色のむら（0.5 が平均）、B：デニムの白い横糸が見えるところ（0〜1）
// 3Dでは、服の上の位置から前・横・上の3方向に当てて使う（model3d.ts の fabric。服の縦の向きが糸のたての向き）。
import * as THREE from 'three';
import type { Weave } from './fabric';

const S = 256;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const fade = (t: number) => t * t * (3 - 2 * t);

/** 決まった種からの乱数（格子の点ごと） */
function hash(x: number, y: number, seed: number): number {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 982451653);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** くり返す値のノイズ（period × period の格子で1周） */
function noise(u: number, v: number, period: number, seed: number): number {
  const x = u * period;
  const y = v * period;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = fade(x - x0);
  const fy = fade(y - y0);
  const P = (i: number) => ((i % period) + period) % period;
  const a = hash(P(x0), P(y0), seed);
  const b = hash(P(x0 + 1), P(y0), seed);
  const c = hash(P(x0), P(y0 + 1), seed);
  const d = hash(P(x0 + 1), P(y0 + 1), seed);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

function fbm(
  u: number,
  v: number,
  base: number,
  octaves: number,
  seed: number,
  gain = 0.5,
): number {
  let s = 0;
  let w = 1;
  let tot = 0;
  for (let o = 0; o < octaves; o++) {
    s += noise(u, v, base << o, seed + o * 17) * w;
    tot += w;
    w *= gain;
  }
  return s / tot;
}

/** 糸の断面のふくらみ（-1〜1 で 0〜1〜0） */
const yarn = (t: number) => Math.sqrt(Math.max(0, 1 - t * t));

/** 編み目1つ（セルの中の位置 fx, fy は 0〜1）の高さ：上の左右のはしから下のまん中へ向かう2本の脚（V の字） */
function stitch(fx: number, fy: number): number {
  const leg = (ax: number) => {
    const ay = 1.15;
    const dx = 0.5 - ax;
    const dy = -0.15 - ay;
    const t = clamp(((fx - ax) * dx + (fy - ay) * dy) / (dx * dx + dy * dy), 0, 1);
    // 横に細長いだ円の糸
    return yarn(Math.hypot((fx - (ax + dx * t)) / 0.27, (fy - (ay + dy * t)) / 0.42));
  };
  return Math.max(leg(0.08), leg(0.92));
}

/** 天竺編み（V の字がたてに並ぶ）：cols × rows の目。目ごとに少し高さと色を変える */
function stockinette(
  u: number,
  v: number,
  cols: number,
  rows: number,
  seed: number,
): [number, number] {
  const x = u * cols;
  const y = v * rows;
  const i = Math.floor(x);
  const j = Math.floor(y);
  const r = hash(((i % cols) + cols) % cols, ((j % rows) + rows) % rows, seed);
  return [stitch(x - i, y - j) * (0.85 + 0.3 * r), r];
}

function generate(kind: Weave): Uint8Array {
  const data = new Uint8Array(S * S * 4);
  for (let py = 0; py < S; py++)
    for (let px = 0; px < S; px++) {
      const u = (px + 0.5) / S;
      const v = (py + 0.5) / S;
      let h = 0.5;
      let g = 0.5;
      let b = 0;
      switch (kind) {
        case 'jersey': {
          const [k, r] = stockinette(u, v, 16, 20, 3);
          h = k * 0.9 + fbm(u, v, 32, 2, 5) * 0.1;
          g = 0.5 + (r - 0.5) * 0.25 + (fbm(u, v, 8, 3, 9) - 0.5) * 0.5;
          break;
        }
        case 'knit': {
          const [k, r] = stockinette(u, v, 8, 10, 4);
          // 毛羽
          h = k * 0.85 + fbm(u, v, 64, 2, 7) * 0.15;
          g = 0.5 + (r - 0.5) * 0.35 + (fbm(u, v, 16, 3, 11) - 0.5) * 0.6;
          break;
        }
        case 'rib': {
          // ゴム編み：表目の列（V の目が浮き出る）と裏目の列（奥に沈む）が交互
          const x = u * 8;
          const f = x - Math.floor(x);
          const y = v * 10;
          if (f < 0.6) {
            h = 0.35 + 0.65 * stitch(f / 0.6, y - Math.floor(y)) * yarn((f / 0.6 - 0.5) * 1.6);
            g = 0.5;
          } else {
            h = 0.12 * yarn(((y * 2) % 1) * 2 - 1);
            g = 0.42;
          }
          g += (fbm(u, v, 16, 3, 13) - 0.5) * 0.4;
          break;
        }
        case 'twill':
        case 'fineTwill':
        case 'plain': {
          // 織り目：たて糸 N 本・よこ糸 N 本。あや織りはたて糸が3本（細かいあやは2本）またいで、1本ずつずれる
          const N = kind === 'twill' ? 40 : kind === 'fineTwill' ? 48 : 40;
          const x = u * N;
          const y = v * N;
          const i = Math.floor(x);
          const j = Math.floor(y);
          const fx = x - i - 0.5;
          const fy = y - j - 0.5;
          const rep = kind === 'twill' ? 4 : kind === 'fineTwill' ? 3 : 2;
          const warpUp = kind === 'plain' ? (i + j) % 2 === 0 : (i + (N - j)) % rep !== 0;
          // たて糸ごとの太さ・色のむら（スラブ）。たてに長く続く
          const slub = noise(i / N, v, 6, 21 + i) - 0.5;
          if (warpUp) {
            h = 0.25 + 0.75 * yarn(fx * 2.1) * (0.85 + 0.3 * fade(1 - Math.abs(fy) * 2));
            g = 0.5 + slub * (kind === 'twill' ? 0.7 : 0.3);
            b = 0;
          } else {
            h = 0.2 + 0.7 * yarn(fy * 2.1);
            g = 0.5 + slub * 0.2;
            b = kind === 'twill' ? 0.6 + 0.4 * yarn(fy * 2) : 0;
          }
          break;
        }
        case 'felt': {
          h = fbm(u, v, 16, 5, 31, 0.6);
          g = 0.5 + (fbm(u, v, 4, 4, 33) - 0.5) * 0.7;
          break;
        }
        case 'crinkle': {
          // しゃりっとしたしわ：とがった尾根のノイズ
          const r1 = 1 - Math.abs(fbm(u, v, 6, 3, 41) * 2 - 1);
          const r2 = 1 - Math.abs(fbm(u, v, 12, 2, 43) * 2 - 1);
          h = r1 ** 3 * 0.7 + r2 ** 4 * 0.3;
          g = 0.5;
          break;
        }
        case 'pebble': {
          // 革のしぼ：くり返すボロノイの小部屋（部屋がふくらみ、境目がみぞ）
          const C = 14;
          const x = u * C;
          const y = v * C;
          let d1 = 9;
          let d2 = 9;
          for (let oy = -1; oy <= 1; oy++)
            for (let ox = -1; ox <= 1; ox++) {
              const cx = Math.floor(x) + ox;
              const cy = Math.floor(y) + oy;
              const W = ((cx % C) + C) % C;
              const H = ((cy % C) + C) % C;
              const qx = cx + hash(W, H, 51);
              const qy = cy + hash(W, H, 53);
              const d = Math.hypot(x - qx, y - qy);
              if (d < d1) {
                d2 = d1;
                d1 = d;
              } else if (d < d2) d2 = d;
            }
          h = clamp((d2 - d1) * 2.2, 0, 1) ** 0.5;
          g = 0.5 + (fbm(u, v, 8, 3, 55) - 0.5) * 0.3;
          break;
        }
        case 'wale': {
          // コーデュロイ：たての畝
          const x = u * 10;
          const f = x - Math.floor(x);
          h = yarn((f - 0.5) * 2.2) * (0.9 + 0.1 * fbm(u, v, 32, 2, 61));
          g = 0.5 + (h - 0.5) * 0.15;
          break;
        }
        case 'fleece': {
          h = fbm(u, v, 24, 4, 71, 0.55) ** 1.3;
          g = 0.5 + (fbm(u, v, 12, 3, 73) - 0.5) * 0.5;
          break;
        }
        case 'smooth':
          break;
      }
      const o = (py * S + px) * 4;
      data[o] = Math.round(clamp(h, 0, 1) * 255);
      data[o + 1] = Math.round(clamp(g, 0, 1) * 255);
      data[o + 2] = Math.round(clamp(b, 0, 1) * 255);
      data[o + 3] = 255;
    }
  return data;
}

const cache = new Map<Weave, THREE.DataTexture>();

/** 布の表面の模様（同じ種類は1回だけ作る） */
export function weaveTexture(kind: Weave): THREE.DataTexture {
  let t = cache.get(kind);
  if (!t) {
    t = new THREE.DataTexture(generate(kind), S, S, THREE.RGBAFormat);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 4;
    t.colorSpace = THREE.NoColorSpace;
    t.needsUpdate = true;
    cache.set(kind, t);
  }
  return t;
}

/** 開発用：模様の高さ（R）を返す（テスト・確認用） */
export function weavePixels(kind: Weave): Uint8Array {
  return generate(kind);
}
