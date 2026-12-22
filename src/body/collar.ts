// えり：服を切り出したあとの、えりぐりのふち（輪）に沿って作る部分。
//   crew  … Tシャツ・ニット・スウェットのリブ（ふちを包む細い帯）
//   v     … Vネック（リブ）
//   plain … ふちを細く折り返しただけ（ブラウス・ワンピース）
//   collar… シャツのえり（首に沿って立つ台えりと、折り返して肩にのる羽。前は先がとがる）
//   stand … 立ちえり（ダウン・ブルゾン）
//   hood  … フード（首の後ろにたたんで垂れている）
//   lapel … ジャケット・コートのえり（後ろはシャツのえりのように立ち、前は V 字のふちに沿って折り返す）
// えりの断面（ふちに直角な切り口の形）を、ふちに沿って少しずつ変えながらつないで面にする。
// 服の上にのるところは、服の面に沿わせてから少し浮かせる（肩や胸の丸みに埋もれないように）
import * as THREE from 'three';
import type { Neck } from '../domain/look';
import type { V3 } from './human';

export type { Neck };

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (t: number) => {
  const u = clamp(t, 0, 1);
  return u * u * (3 - 2 * u);
};
const add = (a: V3, b: V3, s = 1): V3 => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const unit = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/**
 * 法線を外（首の軸から離れる向きか、上）へそろえる。服の面には裏表がそろっていないところがあり、
 * そのまま使うと、えりがそこで裏返って、縦に切れて見える
 */
const outward = (n: V3, p: V3, cz: number): V3 => {
  const r = Math.hypot(p[0], p[2] - cz) || 1;
  return (n[0] * p[0] + n[2] * (p[2] - cz)) / r + n[1] < 0 ? [-n[0], -n[1], -n[2]] : n;
};

/** えりぐりのふち：前のまん中から、首の軸のまわりの角度が増える向きに1周（同じ間隔の点） */
export interface Rim {
  p: V3[];
  /** 服の面の法線（外向き） */
  n: V3[];
  /** 首の軸のまわりの角度。前のまん中が 0、後ろのまん中が π、1周で 2π */
  psi: number[];
  /** 前のまん中からのふちに沿った長さ */
  s: number[];
  total: number;
}

/**
 * 服の面のふちのうち、首のまわりを1周するいちばん高い輪を、同じ間隔の M 点にする。
 * 面は材質ごとに頂点が分かれているので、同じ位置の頂点はまとめてから数える
 */
export function neckRim(geo: THREE.BufferGeometry, cz: number, M = 192): Rim | undefined {
  const P = geo.getAttribute('position').array as ArrayLike<number>;
  const NN = geo.getAttribute('normal').array as ArrayLike<number>;
  const I = geo.getIndex()!.array as ArrayLike<number>;
  const nv = P.length / 3;
  const ids = new Map<string, number>();
  const weld = new Int32Array(nv);
  const first: number[] = [];
  for (let i = 0; i < nv; i++) {
    const key = `${P[i * 3]},${P[i * 3 + 1]},${P[i * 3 + 2]}`;
    let w = ids.get(key);
    if (w === undefined) {
      w = first.length;
      ids.set(key, w);
      first.push(i);
    }
    weld[i] = w;
  }
  const W = first.length;
  // 1回しか使われない辺がふち（面の裏表がそろっていないところがあるので、向きは見ない）
  const uses = new Map<number, number>();
  for (let f = 0; f < I.length; f += 3)
    for (let e = 0; e < 3; e++) {
      const a = weld[I[f + e]];
      const b = weld[I[f + ((e + 1) % 3)]];
      if (a === b) continue;
      const k = Math.min(a, b) * W + Math.max(a, b);
      uses.set(k, (uses.get(k) ?? 0) + 1);
    }
  const link = new Map<number, Set<number>>();
  const join = (a: number, b: number) => link.set(a, (link.get(a) ?? new Set()).add(b));
  for (const [k, c] of uses) {
    if (c !== 1) continue;
    const a = Math.floor(k / W);
    join(a, k - a * W);
    join(k - a * W, a);
  }
  // ふちをたどって輪にする。通った点にもどったら、そこまでを1つの輪として切り離す
  const loops: number[][] = [];
  for (const s of link.keys()) {
    const path = [s];
    const at = new Map([[s, 0]]);
    while (path.length) {
      const v = path[path.length - 1];
      const [w] = link.get(v)!;
      if (w === undefined) {
        at.delete(v);
        path.pop();
        continue;
      }
      link.get(v)!.delete(w);
      link.get(w)!.delete(v);
      const k = at.get(w);
      if (k === undefined) {
        at.set(w, path.length);
        path.push(w);
        continue;
      }
      loops.push(path.slice(k));
      for (const q of path.splice(k + 1)) at.delete(q);
    }
  }
  const ang = (v: number) => Math.atan2(P[first[v] * 3], P[first[v] * 3 + 2] - cz);
  let best: number[] | undefined;
  let bestY = -Infinity;
  for (const loop of loops) {
    if (loop.length < 8) continue;
    let wind = 0;
    let y = 0;
    for (let k = 0; k < loop.length; k++) {
      let d = ang(loop[(k + 1) % loop.length]) - ang(loop[k]);
      if (d > Math.PI) d -= 2 * Math.PI;
      if (d < -Math.PI) d += 2 * Math.PI;
      wind += d;
      y += P[first[loop[k]] * 3 + 1];
    }
    y /= loop.length;
    // 首の軸を1周する輪（袖口は首の軸のまわりを回らない）
    if (Math.abs(wind) < Math.PI || y <= bestY) continue;
    bestY = y;
    best = wind > 0 ? loop : loop.reverse();
  }
  if (!best) return undefined;
  const pts: V3[] = best.map((v) => [P[first[v] * 3], P[first[v] * 3 + 1], P[first[v] * 3 + 2]]);
  const nrm: V3[] = best.map((v) =>
    unit([NN[first[v] * 3], NN[first[v] * 3 + 1], NN[first[v] * 3 + 2]]),
  );
  // 前のまん中（x が 0 をまたぐ前側の辺）から始める
  let start = 0;
  let startT = 0;
  let found = false;
  for (let k = 0; k < pts.length && !found; k++) {
    const a = pts[k];
    const b = pts[(k + 1) % pts.length];
    if (a[2] > cz && b[2] > cz && a[0] <= 0 && b[0] > 0) {
      start = k;
      startT = -a[0] / (b[0] - a[0]);
      found = true;
    }
  }
  const K = pts.length;
  const at = (k: number) => pts[((k % K) + K) % K];
  const nat = (k: number) => nrm[((k % K) + K) % K];
  // 始まりの点から1周ぶんの長さ
  const seg: number[] = [];
  let total = 0;
  for (let k = 0; k < K; k++) {
    const a = at(start + k);
    const b = at(start + k + 1);
    const l = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    seg.push(l);
    total += l;
  }
  const off = seg[0] * startT;
  const rim: Rim = { p: [], n: [], psi: [], s: [], total };
  let k = 0;
  let acc = 0;
  for (let j = 0; j < M; j++) {
    const target = off + (total * j) / M;
    while (k < K - 1 && acc + seg[k] < target) acc += seg[k++];
    const t = seg[k] > 0 ? clamp((target - acc) / seg[k], 0, 1) : 0;
    const a = at(start + k);
    const b = at(start + k + 1);
    const p: V3 = [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
    const na = nat(start + k);
    const nb = nat(start + k + 1);
    rim.p.push(p);
    rim.n.push(unit([lerp(na[0], nb[0], t), lerp(na[1], nb[1], t), lerp(na[2], nb[2], t)]));
    rim.s.push((total * j) / M);
    let psi = Math.atan2(p[0], p[2] - cz);
    if (psi < 0) psi += 2 * Math.PI;
    // 始まりの点のすぐ手前（x がわずかに負）は 2π の近く
    if (j === 0) psi = 0;
    rim.psi.push(psi);
  }
  // 角度は1周で増えていくようにそろえる（始まりの近くの 2π ↔ 0 の飛びを直す）
  for (let j = 1; j < M; j++) if (rim.psi[j] < rim.psi[j - 1] - Math.PI) rim.psi[j] += 2 * Math.PI;
  rim.n = rim.n.map((n, j) => outward(n, rim.p[j], cz));
  // 法線はふちに沿って少しならす（ふちの面は小さいので向きがばらつく）
  for (let pass = 0; pass < 10; pass++) {
    const n0 = rim.n.map((v) => [...v] as V3);
    for (let j = 0; j < M; j++) {
      const a = n0[(j + M - 1) % M];
      const b = n0[(j + 1) % M];
      rim.n[j] = unit(add(add(n0[j], a, 0.5), b, 0.5));
    }
  }
  return rim;
}

/**
 * 服の面に写す：近くの頂点（1cm ほどの範囲を重みづけ）の位置と法線をならした面に下ろして、
 * 法線の向きに h だけ浮かせる（服の面の細かいしわで、えりが波打たないように）
 */
function surfaceOf(geo: THREE.BufferGeometry, minY: number, cz: number) {
  const P = geo.getAttribute('position').array as ArrayLike<number>;
  const NN = geo.getAttribute('normal').array as ArrayLike<number>;
  const cand: number[] = [];
  for (let i = 0; i < P.length / 3; i++) if (P[i * 3 + 1] >= minY) cand.push(i);
  const normal = (i: number) =>
    outward([NN[i * 3], NN[i * 3 + 1], NN[i * 3 + 2]], [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]], cz);
  const SIG = 0.006;
  return (q: V3, h: number): { p: V3; n: V3 } => {
    let w = 0;
    const c: V3 = [0, 0, 0];
    const nr: V3 = [0, 0, 0];
    for (const i of cand) {
      // ほとんどの頂点は高さだけで外れる（1点ごとに全部を調べるので、ここが速さを決める）
      const y = P[i * 3 + 1] - q[1];
      if (y > 3 * SIG || y < -3 * SIG) continue;
      const x = P[i * 3] - q[0];
      const z = P[i * 3 + 2] - q[2];
      const d = x * x + y * y + z * z;
      if (d > 9 * SIG * SIG) continue;
      const k = Math.exp(-d / (2 * SIG * SIG));
      w += k;
      const m = normal(i);
      for (let e = 0; e < 3; e++) {
        c[e] += P[i * 3 + e] * k;
        nr[e] += m[e] * k;
      }
    }
    let v: V3;
    let n: V3;
    if (w > 1e-6) {
      v = [c[0] / w, c[1] / w, c[2] / w];
      n = unit(nr);
    } else {
      // 近くに頂点がなければ、いちばん近い頂点
      let best = -1;
      let bd = Infinity;
      for (const i of cand) {
        const d = (P[i * 3] - q[0]) ** 2 + (P[i * 3 + 1] - q[1]) ** 2 + (P[i * 3 + 2] - q[2]) ** 2;
        if (d < bd) [bd, best] = [d, i];
      }
      if (best < 0) return { p: q, n: [0, 1, 0] };
      v = [P[best * 3], P[best * 3 + 1], P[best * 3 + 2]];
      n = unit(normal(best));
    }
    const on = add(q, n, -dot(sub(q, v), n));
    return { p: add(on, n, h), n };
  };
}

/** 体の首の太さ（首の軸からの距離）を、向き（ψ）と高さで引く表 */
function neckRadius(body: Float32Array, use: (i: number) => boolean, cz: number) {
  const A = 48;
  const Y0 = 0.74;
  const DY = 0.004;
  const B = 60;
  const r = new Float32Array(A * B);
  for (let i = 0; i < body.length / 3; i++) {
    const y = body[i * 3 + 1];
    const b = Math.floor((y - Y0) / DY);
    if (b < 0 || b >= B || !use(i)) continue;
    const x = body[i * 3];
    const dz = body[i * 3 + 2] - cz;
    let psi = Math.atan2(x, dz);
    if (psi < 0) psi += 2 * Math.PI;
    const a = Math.floor((psi / (2 * Math.PI)) * A) % A;
    r[b * A + a] = Math.max(r[b * A + a], Math.hypot(x, dz));
  }
  // 頂点のないマス（あごのすぐ下など）は、すぐ下の太さを使う（0 のままだと、えりが首の中に入ってのどが前に出る）
  for (let k = A; k < A * B; k++) r[k] ||= r[k - A];
  // まわり3マスの最大（体に刺さらないように）をとってから、ならす（えりの上のふちがぎざぎざにならないように）
  const near = (t: Float32Array, a: number, b: number, f: (v: number[]) => number) => {
    const v: number[] = [];
    for (const db of [-1, 0, 1])
      for (const da of [-1, 0, 1])
        if (b + db >= 0 && b + db < B) v.push(t[(b + db) * A + ((a + da + A) % A)]);
    return f(v);
  };
  const each = (t: Float32Array, f: (v: number[]) => number) =>
    t.map((_, k) => near(t, k % A, Math.floor(k / A), f));
  let tab = each(r, (v) => Math.max(...v));
  for (let pass = 0; pass < 2; pass++)
    tab = each(tab, (v) => v.reduce((x, y) => x + y, 0) / v.length);
  return (psi: number, y: number) => {
    const fb = clamp((y - Y0) / DY - 0.5, 0, B - 1.001);
    const fa = (((psi / (2 * Math.PI)) % 1) + 1) * A - 0.5;
    const b = Math.floor(fb);
    const a = Math.floor(fa);
    const at = (bb: number, aa: number) => tab[bb * A + (aa % A)];
    return lerp(
      lerp(at(b, a), at(b, a + 1), fa - a),
      lerp(at(b + 1, a), at(b + 1, a + 1), fa - a),
      fb - b,
    );
  };
}

export interface CollarInput {
  /** 切り出した服（えりぐりのふちを探す・えりをのせる面） */
  cloth: THREE.BufferGeometry;
  cz: number;
  /** 体（首の太さを測る）と、首・胴の頂点か */
  body: Float32Array;
  bodyUse: (i: number) => boolean;
  /** あごの下の高さ（立ちえりの前は、これより上に出さない） */
  chinY?: number;
  /** 生地の見本1枚の大きさ [横, 縦] */
  tile: [number, number];
  /** ふくらみ（ダウンなど）のときに厚くする倍率 */
  puffy?: boolean;
  /** 下に着た服のえりの、その場所での首の軸からの距離（このえりはそれより外に出す） */
  outside?: (x: number, y: number, z: number) => number;
}

/** 断面の1点：ふちの点からの位置を、まわりの向きで決める */
interface Frame {
  P: V3;
  N: V3;
  /** 服の面に沿って、ふちから服の中へ向かう向き */
  D: V3;
  /** ふちに沿った向き（ψ が増える向き） */
  T: V3;
  /** 首の軸から外へ（水平） */
  R: V3;
  psi: number;
  /** 前のまん中からのふちに沿った長さ（左右どちら回りでも短いほう） */
  sFront: number;
}

/** えりの面を作る（作れないときは undefined）。材質は生地の見本（group 1）だけ */
export function buildCollar(kind: Neck, inp: CollarInput): THREE.BufferGeometry | undefined {
  const rim = neckRim(inp.cloth, inp.cz);
  if (!rim) return undefined;
  const M = rim.p.length;
  // 立ちえりは、ふちの小さな段（首の横の、面が切り口とほぼ平行なところ）を拾わず、なめらかに立てる
  // 折り返すえり・フードも同じ（V 字の先は、とがったまま残す）
  if (kind !== 'crew' && kind !== 'v' && kind !== 'plain')
    for (let pass = 0; pass < (kind === 'stand' ? 120 : 30); pass++) {
      const p0 = rim.p;
      rim.p = p0.map((v, j) => {
        const tip = Math.min(rim.s[j], rim.total - rim.s[j]);
        const w = kind === 'lapel' ? 0.25 * smooth((tip - 0.015) / 0.03) : 0.25;
        return add(add(v, sub(p0[(j + 1) % M], v), w), sub(p0[(j + M - 1) % M], v), w);
      });
    }
  let minY = Infinity;
  for (const p of rim.p) minY = Math.min(minY, p[1]);
  const surf = surfaceOf(inp.cloth, minY - 0.1, inp.cz);
  const neckR = neckRadius(inp.body, inp.bodyUse, inp.cz);
  const Y: V3 = [0, 1, 0];
  const frames: Frame[] = [];
  for (let j = 0; j < M; j++) {
    const P = rim.p[j];
    const N = rim.n[j];
    const T = unit(sub(rim.p[(j + 1) % M], rim.p[(j + M - 1) % M]));
    let D = unit(cross(T, N));
    const R = unit([P[0], 0, P[2] - inp.cz]);
    // 服の中へ向かう向き：穴（首）から離れる向き
    if (dot(D, sub(R, Y)) < 0) D = [-D[0], -D[1], -D[2]];
    const s = rim.s[j];
    frames.push({ P, N, D, T, R, psi: rim.psi[j], sFront: Math.min(s, rim.total - s) });
  }
  // ジャケットとシャツのえりは幅が広いので、ふちの小さな折れで断面の向きが1か所だけ変わると、そこが細く飛び出す。
  // 向きをとなりとならす（V 字の先は、左右で向きが違うのでそのまま）
  if (kind === 'lapel' || kind === 'collar')
    for (let pass = 0; pass < 20; pass++) {
      const d0 = frames.map((f) => f.D);
      frames.forEach((f, j) => {
        const w = 0.5 * smooth((f.sFront - 0.015) / 0.03);
        f.D = unit(add(add(d0[j], d0[(j + 1) % M], w), d0[(j + M - 1) % M], w));
      });
    }
  /** 服の面の上の点（ふちから服の中へ d、面から h 浮かせる） */
  const onCloth = (f: Frame, d: number, h: number): V3 =>
    d <= 0.0005 ? add(add(f.P, f.D, d), f.N, h) : surf(add(f.P, f.D, d), h).p;
  /**
   * ふちから首に沿って立ち上がる向きと、立ち上がった先（高さ h、首から gap 離す）。
   * hug は、首のほうへ寄せる割合（0 ならほぼまっすぐ立つ。ふちが首から遠い肩の上で、えりがとがって立たないように）
   */
  const standTop = (f: Frame, h: number, gap: number, lean: number, hug = 0): V3 => {
    const r0 = Math.hypot(f.P[0], f.P[2] - inp.cz);
    const y = f.P[1] + h;
    const near = neckR(f.psi, y) + gap;
    const r = Math.max(lerp(r0 - h * lean, near, hug), near);
    return [f.R[0] * r, y, inp.cz + f.R[2] * r];
  };
  const front = (f: Frame) => Math.cos(f.psi); // 前 1、横 0、後ろ -1
  /**
   * シャツのえりと、上着の中のフードの、立ち上がる高さ（hs は、ふちが平らなときの高さ）。ふちは首の横（肩の上）で高くなるので、
   * 同じ高さだけ立てると、そこが角のようにとがる。前から後ろへなだらかに上がる線にそろえる
   */
  const [frontY, backY] = [rim.p[0][1], rim.p[M >> 1][1]];
  const evenLine = (f: Frame, hs: number) => lerp(frontY, backY, (1 - front(f)) / 2) + hs - f.P[1];
  const evenTop = (f: Frame, hs: number) => clamp(evenLine(f, hs), hs * 0.45, hs * 1.5);
  const puff = inp.puffy ? 1.6 : 1;

  /** 断面（内側から外側へ）。ψ ごとに */
  let section: (f: Frame) => V3[];
  /** えりの切れ目（前の開き）。この長さより前のまん中に近いところには作らない */
  let gap = 0;
  switch (kind) {
    case 'crew':
    case 'v':
    case 'plain': {
      const w = kind === 'plain' ? 0.0035 : 0.0085;
      const th = kind === 'plain' ? 0.0011 : 0.0017;
      section = (f) => [
        onCloth(f, w * 0.7, -0.0011),
        onCloth(f, 0.15 * w, -0.0009),
        add(add(f.P, f.D, -0.001), f.N, 0.0002),
        add(add(f.P, f.D, -0.0007), f.N, th * 0.75),
        onCloth(f, 0.0008, th),
        onCloth(f, w * 0.5, th * 0.95),
        onCloth(f, w, th * 0.7),
        onCloth(f, w + 0.0015, 0.0002),
      ];
      break;
    }
    case 'collar': {
      // シャツのえり：台えり（首に沿って立つ）と羽（折り返して台えりをおおい、肩にのる）。
      // 前の端はとがって胸の上に下がる（えり先）
      gap = 0.0004;
      const back = (f: Frame) => (1 - front(f)) / 2;
      const base = (f: Frame) => lerp(frontY, backY, back(f)) + 0.0155;
      // 首の横のふちが高くて、そこだけ盛り上がらないように、後ろへ行くほど線を上げる（本物のえりも後ろがいちばん高い）
      const rise = clamp(
        Math.max(...frames.map((f) => (f.P[1] + 0.007 - base(f)) / Math.max(0.3, back(f)))),
        0,
        0.016,
      );
      section = (f) => {
        const fr = front(f);
        const tip = smooth((0.075 - f.sFront) / 0.06); // えり先に近いほど 1
        const hs = lerp(0.0165, 0.013, smooth((fr + 0.2) / 1.2));
        const L = lerp(0.009, 0.012, smooth((fr + 1) / 1.3)) + 0.026 * tip;
        const hh = clamp(evenLine(f, hs) + rise * back(f), 0.0065, 0.028);
        const S = standTop(f, hh, 0.004, 0.35, lerp(0.5, 0.85, back(f)));
        const U = unit(sub(S, f.P));
        const F = add(add(S, f.R, 0.0022), Y, 0.0014);
        // えり先は、前のまん中から外へ開く
        const side: V3 = f.psi < Math.PI ? f.T : [-f.T[0], -f.T[1], -f.T[2]];
        const spread = 0.016 * tip;
        const leaf = (d: number, open: number, h: number): V3 =>
          surf(add(add(f.P, f.D, d), side, open), h).p;
        return [
          onCloth(f, 0.002, -0.0006),
          add(f.P, U, hh * 0.5),
          S,
          F,
          add(add(add(f.P, U, hh * 0.55), f.R, 0.0045), side, spread * 0.25),
          // 羽は、開いた先の服の面にのせる（面からの浮きが足りないと、服にもぐってえりの形が見えない）
          leaf(0.0015, spread * 0.45, 0.0052),
          leaf(L * 0.55, spread * 0.75, 0.005),
          leaf(L, spread, 0.0042),
          leaf(L - 0.0008, spread, 0.0006),
        ];
      };
      break;
    }
    case 'lapel': {
      // ジャケット・コートのえり：後ろと横はシャツのえりのように立って折り返し、前は V 字のふちから外へ
      // 折り返して胸にのる平らな下えり（ラペル）。ラペルは V の底で幅 0、上へ広がり、肩の近くで後ろのえりにつながる
      let yV = Infinity;
      let yT = -Infinity;
      for (const p of rim.p) {
        yV = Math.min(yV, p[1]);
        yT = Math.max(yT, p[1]);
      }
      section = (f) => {
        const fr = front(f);
        const t = clamp((f.P[1] - yV) / Math.max(1e-3, yT - yV), 0, 1);
        const b = (1 - smooth((t - 0.78) / 0.17)) * smooth((fr + 0.1) / 0.4);
        // 後ろ・横のえり
        const hs = lerp(0.018, 0.015, smooth((fr + 0.2) / 1.2));
        const L = lerp(0.016, 0.019, smooth((fr + 1) / 1.3));
        const S = standTop(f, hs, 0.008, 0.3, 0.6);
        const U = unit(sub(S, f.P));
        const collar: V3[] = [
          onCloth(f, 0.002, -0.0006),
          add(f.P, U, hs * 0.5),
          S,
          add(add(S, f.R, 0.0024), Y, 0.0015),
          add(add(f.P, U, hs * 0.55), f.R, 0.0048),
          onCloth(f, 0.0015, 0.0045),
          onCloth(f, L * 0.55, 0.0032),
          onCloth(f, L, 0.0024),
        ];
        if (b <= 0) return collar;
        // ラペル
        const W = 0.045 * smooth(t / 0.55) * (1 - 0.35 * smooth((t - 0.6) / 0.3)) + 0.002;
        const lapel: V3[] = [
          onCloth(f, 0.002, -0.0006),
          add(add(f.P, f.D, -0.0012), f.N, 0.0012),
          add(add(f.P, f.D, -0.0009), f.N, 0.003),
          onCloth(f, 0.0015, 0.0038),
          onCloth(f, W * 0.3, 0.0036),
          onCloth(f, W * 0.6, 0.0033),
          onCloth(f, W * 0.9, 0.0028),
          onCloth(f, W, 0.0018),
        ];
        return collar.map((c, k) => [
          lerp(c[0], lapel[k][0], b),
          lerp(c[1], lapel[k][1], b),
          lerp(c[2], lapel[k][2], b),
        ]);
      };
      break;
    }
    case 'stand': {
      // 立ちえり：首に沿って立ち、上のふちは丸く厚い
      const h = inp.puffy ? 0.03 : 0.022;
      const t = 0.0045 * puff;
      // 上のふちは、前から後ろへなだらかに上がる1本の線にそろえる
      // （ふちの高さに合わせて立てると、肩の上で持ち上がって、つばさのようにとがる）
      const yb = rim.p[M >> 1][1] + h;
      const yf = Math.max(rim.p[0][1] + h * 0.85, yb - 0.014);
      const line = (f: Frame) => lerp(yf, yb, (1 - front(f)) / 2);
      // 肩の上ではふちが高く、この線がふちのすぐ上（か下）になる。そこだけ持ち上げると角（つの）が立つので、
      // いちばん足りないところに合わせて、線全体を上げる
      const lift = clamp(Math.max(...frames.map((f) => f.P[1] + h * 0.45 - line(f))), 0, h * 0.7);
      section = (f) => {
        const chin = (inp.chinY ?? Infinity) - 0.006 + 0.03 * (1 - front(f));
        const hh = clamp(Math.min(line(f) + lift, chin) - f.P[1], h * 0.3, h * 2.6);
        const S = standTop(f, hh, 0.007, 0.25, 0.85);
        const U = unit(sub(S, f.P));
        return [
          onCloth(f, 0.002, -0.0006),
          add(f.P, U, hh * 0.5),
          S,
          add(add(S, f.R, t * 0.6), U, t * 0.45),
          add(add(S, f.R, t), U, -t * 0.3),
          add(add(f.P, U, hh * 0.45), f.R, t * 1.05),
          onCloth(f, 0.003, t * 0.8),
          onCloth(f, 0.004 + t, 0.0015),
        ];
      };
      break;
    }
    case 'hood':
    case 'hood-in': {
      // フード：首の後ろで立ち上がって丸く折り返し、ふくらんだまま背中にたたんで垂れる。
      // 横から前は、首のまわりの太い輪になって前で合わさる。
      // 上着を重ねたときは、背中に垂れる部分を作らない（上着の背中より外へ突き出るため）
      const tail = kind === 'hood' ? 1 : 0;
      section = (f) => {
        const fr = front(f);
        const back = smooth((0.3 - fr) / 1.3); // 後ろ 1、前 0
        const hs = lerp(0.012, 0.024, back);
        const r = lerp(lerp(0.004, 0.006, tail), lerp(0.004, 0.013, tail), back);
        const L = lerp(0.01, 0.105, tail * back ** 1.5);
        const lift = lerp(lerp(0.002, 0.004, tail), 0.017, tail * back);
        const S = tail ? standTop(f, hs, 0.005, 0.2) : standTop(f, evenTop(f, hs), 0.005, 0.2, 0.3);
        const U = unit(sub(S, f.P));
        return [
          onCloth(f, 0.002, -0.0006),
          add(f.P, U, hs * 0.5),
          S,
          add(add(S, f.R, r * 0.9), U, r * 0.6),
          add(add(f.P, U, hs * 0.55), f.R, r * 1.9),
          onCloth(f, 0.004, lift),
          onCloth(f, L * 0.45, lift * 1.05),
          onCloth(f, L * 0.8, lift * 0.7),
          onCloth(f, L, 0.0035),
        ];
      };
      break;
    }
  }
  // 断面を並べる（前に切れ目があるえりは、切れ目の左から後ろを回って右まで）
  const cols: { pts: V3[]; s: number }[] = [];
  const open = gap > 0;
  /** ふちの点 j と j+1 の間（t）の断面の向き */
  const between = (j: number, t: number): Frame => {
    const a = frames[j];
    const b = frames[(j + 1) % M];
    const mix = (u: V3, v: V3): V3 => [
      lerp(u[0], v[0], t),
      lerp(u[1], v[1], t),
      lerp(u[2], v[2], t),
    ];
    let psi = lerp(a.psi, b.psi < a.psi - Math.PI ? b.psi + 2 * Math.PI : b.psi, t);
    if (psi >= 2 * Math.PI) psi -= 2 * Math.PI;
    return {
      P: mix(a.P, b.P),
      N: unit(mix(a.N, b.N)),
      D: unit(mix(a.D, b.D)),
      T: unit(mix(a.T, b.T)),
      R: unit(mix(a.R, b.R)),
      psi,
      sFront: lerp(a.sFront, j + 1 === M ? 0 : b.sFront, t),
    };
  };
  const step = rim.total / M;
  // 前に切れ目があるえりは、切れ目のちょうどそのところから始めて、そのところで終える
  if (open) cols.push({ pts: section(between(0, gap / step)), s: gap });
  for (let j = 0; j < M; j++) {
    const f = frames[j];
    if (open && f.sFront <= gap) continue;
    cols.push({ pts: section(f), s: rim.s[j] });
  }
  if (open) cols.push({ pts: section(between(M - 1, 1 - gap / step)), s: rim.total - gap });
  if (cols.length < 4) return undefined;
  // 下に着た服のえりと重なるところは、断面ごとに外へ広げる（となりの断面となめらかに。ふちの根もとは動かさない）
  if (inp.outside) {
    const need = cols.map((c) => {
      let s = 1;
      // 断面の点のあいだも調べる（中のフードが、点と点のあいだから突き出ないように）
      const between = c.pts.flatMap((p, k) =>
        k ? [0.33, 0.67].map((t) => add(c.pts[k - 1], sub(p, c.pts[k - 1]), t)) : [],
      );
      for (const p of [...c.pts, ...between]) {
        const o = inp.outside!(p[0], p[1], p[2]);
        const r = Math.hypot(p[0], p[2] - inp.cz);
        if (o > 0 && r > 1e-5) s = Math.max(s, (o + 0.0025) / r);
      }
      return Math.min(s, 1.6);
    });
    const C0 = cols.length;
    const smoothNeed = need.map((_, j) => {
      let m = 0;
      for (let d = -4; d <= 4; d++) {
        const k = open ? clamp(j + d, 0, C0 - 1) : (j + d + C0) % C0;
        m = Math.max(m, (need[k] - 1) * (1 - Math.abs(d) / 6));
      }
      return 1 + m;
    });
    cols.forEach((c, j) => {
      const sc = smoothNeed[j];
      if (sc <= 1) return;
      c.pts = c.pts.map((p, k) => {
        const w = smooth(k / 2.5);
        const f = 1 + (sc - 1) * w;
        return [p[0] * f, p[1], inp.cz + (p[2] - inp.cz) * f];
      });
    });
  }
  // シャツのえり先は、前のはしも服の面まで折り下ろす（布の厚みの陰が出て、えり先の形が見えるように）
  if (kind === 'collar') {
    const edge = (c: (typeof cols)[number]) => ({
      ...c,
      // 台えりは、前のまん中を少し越えて重ねる（すき間から首が白い線に見えないように）
      pts: c.pts.map(
        (p, k): V3 =>
          k >= 5 ? surf(p, 0.0006).p : [-Math.sign(p[0] || 1) * 0.0012, p[1], p[2] - 0.0003],
      ),
    });
    cols.unshift(edge(cols[0]));
    cols.push(edge(cols[cols.length - 1]));
  }
  // 断面ごとの小さなずれが縦のひだやぎざぎざに見えるので、まわりの向きにならす（ふちの根もとは動かさない）。
  // シャツのえりは前が切れているので、前のはしの断面と、服にのっている羽の先は動かさない
  if (kind === 'stand' || kind === 'collar') {
    const n = cols.length;
    for (let pass = 0; pass < (open ? 25 : 60); pass++) {
      const p0 = cols.map((c) => c.pts);
      cols.forEach((c, j) => {
        if (open && (j < 3 || j > n - 4)) return;
        const a = p0[(j + 1) % n];
        const b = p0[(j + n - 1) % n];
        c.pts = c.pts.map((p, k) =>
          k === 0 || (open && k > 5) ? p : add(add(p, sub(a[k], p), 0.25), sub(b[k], p), 0.25),
        );
      });
    }
  }
  // 中のえりやフードを避けて外へ広げた分、えりの下のはしが服から浮くので、服の面に下ろし直す
  if (kind === 'stand' && inp.outside)
    for (const c of cols) {
      const e = c.pts.length - 1;
      c.pts[e - 1] = surf(c.pts[e - 1], 0.0035).p;
      c.pts[e] = surf(c.pts[e], -0.0005).p;
    }
  // 1周するえりは、はじめの断面を終わりにもう一度置く（模様の座標が 1 周ぶん進んだところで閉じる）
  if (!open) cols.push({ pts: cols[0].pts, s: rim.total });
  const K = cols[0].pts.length;
  const pos: number[] = [];
  const uv: number[] = [];
  const [tx, ty] = inp.tile;
  for (const c of cols) {
    let acc = 0;
    for (let k = 0; k < K; k++) {
      if (k > 0) acc += Math.hypot(...sub(c.pts[k], c.pts[k - 1]));
      pos.push(...c.pts[k]);
      uv.push(c.s / tx, acc / ty);
    }
  }
  const index: number[] = [];
  const C = cols.length;
  for (let j = 0; j + 1 < C; j++) {
    const a = j;
    const b = j + 1;
    for (let k = 0; k + 1 < K; k++) {
      const p = a * K + k;
      const q = b * K + k;
      index.push(p, q, p + 1, p + 1, q, q + 1);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(index);
  geo.computeVertexNormals();
  if (!open) {
    // 閉じたところ（はじめと終わりの断面）の法線をそろえる（陰の筋が出ないように）
    const nr = geo.getAttribute('normal').array as Float32Array;
    const last = (C - 1) * K;
    for (let k = 0; k < K; k++) {
      const a = k * 3;
      const b = (last + k) * 3;
      const v = unit([nr[a] + nr[b], nr[a + 1] + nr[b + 1], nr[a + 2] + nr[b + 2]]);
      for (let e = 0; e < 3; e++) nr[a + e] = nr[b + e] = v[e];
    }
  }
  // 材質は服の本体と同じ並び（0: 前の写真・1: 生地の見本・2: 袖の見本）。えりは生地の見本だけ
  geo.addGroup(0, 0, 0);
  geo.addGroup(0, index.length, 1);
  geo.addGroup(index.length, 0, 2);
  return geo;
}
