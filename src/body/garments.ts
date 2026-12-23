// 服のメッシュを、体にぴったり沿った「タイツ」「スカート」のメッシュ（human.glb）から切り出して作る。
// 裾・襟・袖の長さで切り、体から少し離し（ゆとり）、胸やおなかのいちばん出たところから下はまっすぐ垂らす。
import * as THREE from 'three';
import type { LookShape } from '../domain/look';
import type { Neck } from '../domain/look';
import { gridAt, type AlignGrid } from './align';
import { buildCollar } from './collar';
import { drape, type ClothMesh, type DrapeOpts } from './drape';
import type { FabricSpec } from './fabric';
import type { Aux, Fitted, Human, HumanMesh, Marks, V3 } from './human';

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (t: number) => {
  const u = clamp(t, 0, 1);
  return u * u * (3 - 2 * u);
};

/**
 * 生地の見本を、写真（1枚貼る模様 whole）の柄に重ねるための対応。
 * whole の座標 at のところを見本の座標 tileAt に当て、見本1枚を whole の座標で size の大きさにする
 */
export interface SwatchMatch {
  at: [number, number];
  tileAt: [number, number];
  size: [number, number];
  /**
   * whole の座標から見本の座標への対応の表（align.ts）。1枚貼る用の模様は列ごとに縦に伸ばしてあり、
   * 見本は柄の傾きを直して取ってあり、写真の柄は少しずつ曲がっているので、それを合わせたもの。
   * なければ at・size どおり（まっすぐ）
   */
  grid?: AlignGrid;
}

/**
 * はいている靴（ブーツの筒）の外側：体の座標の点 (x, y, z) の高さでの、脚の中心 [x, z] と、そのまわりの向きで
 * 服が出ていなければならない半径。ブーツの筒の高さでなければ undefined。パンツのすそをブーツの上にかぶせるのに使う
 */
export type ShoeRoom = (x: number, y: number, z: number) => [number, number, number] | undefined;

/** 見本を3Dにまっすぐ前から当てる当て方：位置 (x, y) が見本の座標 at、見本1枚が3Dで tx × ty */
export interface SwatchPlane {
  x: number;
  y: number;
  tx: number;
  ty: number;
  at: [number, number];
}

/** 面ごとの頂点法線（なめらか） */
export function vertexNormals(pos: Float32Array, index: ArrayLike<number>): Float32Array {
  const n = new Float32Array(pos.length);
  for (let f = 0; f < index.length; f += 3) {
    const a = index[f] * 3;
    const b = index[f + 1] * 3;
    const c = index[f + 2] * 3;
    const abx = pos[b] - pos[a];
    const aby = pos[b + 1] - pos[a + 1];
    const abz = pos[b + 2] - pos[a + 2];
    const acx = pos[c] - pos[a];
    const acy = pos[c + 1] - pos[a + 1];
    const acz = pos[c + 2] - pos[a + 2];
    const nx = aby * acz - abz * acy;
    const ny = abz * acx - abx * acz;
    const nz = abx * acy - aby * acx;
    for (const i of [a, b, c]) {
      n[i] += nx;
      n[i + 1] += ny;
      n[i + 2] += nz;
    }
  }
  for (let i = 0; i < n.length; i += 3) {
    const l = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1;
    n[i] /= l;
    n[i + 1] /= l;
    n[i + 2] /= l;
  }
  return n;
}

/** となりの頂点の一覧（面の辺から）。i のとなりは adj[start[i]] 〜 adj[start[i + 1] - 1]（重なりあり） */
export function neighbors(
  index: ArrayLike<number>,
  n: number,
): { start: Int32Array; adj: Int32Array } {
  const start = new Int32Array(n + 1);
  for (let f = 0; f < index.length; f++) start[index[f] + 1] += 2;
  for (let i = 0; i < n; i++) start[i + 1] += start[i];
  const adj = new Int32Array(start[n]);
  const fill = start.slice(0, n);
  for (let f = 0; f < index.length; f += 3)
    for (let e = 0; e < 3; e++) {
      const a = index[f + e];
      const b = index[f + ((e + 1) % 3)];
      adj[fill[a]++] = b;
      adj[fill[b]++] = a;
    }
  return { start, adj };
}

/** 法線をとなりの頂点と平均して、なめらかにする（times 回） */
export function smoothNormals(
  normals: Float32Array,
  index: ArrayLike<number>,
  times: number,
): Float32Array {
  const n = normals.length / 3;
  const { start: deg, adj } = neighbors(index, n);
  let cur = normals;
  for (let t = 0; t < times; t++) {
    const next = new Float32Array(cur.length);
    for (let i = 0; i < n; i++) {
      let x = cur[i * 3];
      let y = cur[i * 3 + 1];
      let z = cur[i * 3 + 2];
      for (let q = deg[i]; q < deg[i + 1]; q++) {
        const j = adj[q];
        x += cur[j * 3];
        y += cur[j * 3 + 1];
        z += cur[j * 3 + 2];
      }
      const l = Math.hypot(x, y, z) || 1;
      next[i * 3] = x / l;
      next[i * 3 + 1] = y / l;
      next[i * 3 + 2] = z / l;
    }
    cur = next;
  }
  return cur;
}

/** なめらかな max(a, b)。同じくらいの値のところ（幅 soft）で、少し大きめになる */
function softMax(a: number, b: number, soft: number): number {
  const e = b - a;
  return a + (e > 6 * soft ? e : soft * Math.log1p(Math.exp(e / soft)));
}

/** 模様の貼り方：whole は写真を1枚そのまま、swatch は生地の模様を敷き詰める */
export type UvMode = 'whole' | 'swatch';
export type Group = 0 | 1 | 2;

/**
 * 重ね着：すでに着た服のいちばん外側を、胴の軸のまわりの角度と高さの区画ごとに覚えておき、
 * 上に着る服をそれより外へ出す（シャツのすそからスカートが突き抜けて見えないように）。腕は含めない。
 */
export class Layers {
  private static readonly SECT = 40;
  private static readonly YB = 100;
  private r = new Float32Array(Layers.SECT * Layers.YB);
  constructor(private axisZ: (y: number) => number) {}

  private cell(x: number, y: number, z: number): [number, number, number] {
    const dz = z - this.axisZ(y);
    const sec =
      ((Math.floor((Math.atan2(dz, x) / (Math.PI * 2) + 0.5) * Layers.SECT) % Layers.SECT) +
        Layers.SECT) %
      Layers.SECT;
    const yb = clamp(Math.floor(y * Layers.YB), 0, Layers.YB - 1);
    return [sec, yb, Math.hypot(x, dz)];
  }

  /** すでに着た服の、その場所での軸からのいちばん外の距離（なければ 0）。区画のあいだはなめらかにつなぐ */
  outer(x: number, y: number, z: number): number {
    const S = Layers.SECT;
    const row = (yb: number): number => {
      if (yb < 0 || yb >= Layers.YB) return 0;
      const f = (Math.atan2(z - this.axisZ(y), x) / (Math.PI * 2) + 0.5) * S - 0.5;
      const s0 = Math.floor(f);
      const at = (s: number) => {
        let m = 0;
        for (const d of [-1, 0, 1]) m = Math.max(m, this.r[yb * S + ((s + d + 2 * S) % S)]);
        return m;
      };
      return lerp(at(s0), at(s0 + 1), f - s0);
    };
    const g = y * Layers.YB - 0.5;
    const y0 = Math.floor(g);
    const own = row(clamp(Math.floor(y * Layers.YB), 0, Layers.YB - 1));
    // 服が終わる高さの先（0）とは混ぜない
    return own && lerp(row(y0) || own, row(y0 + 1) || own, g - y0);
  }

  /**
   * p の頂点 verts を、すでに着た服より gap だけ外へ出す。
   * from があれば、その高さから下がる布とみなす：中の服のすそで外へ出た布は、その下でもへこまず、ほぼまっすぐ落ちる。
   * to があれば、その高さへ向かって押し出すのをやめる（肩の上の面を横へ押すと、首のまわりで布が折れ重なる）
   */
  push(
    p: Float32Array,
    verts: Iterable<number>,
    { from, to = Infinity, gap = 0.003 }: { from?: number; to?: number; gap?: number } = {},
  ): void {
    for (const i of verts) {
      const x = p[i * 3];
      const y = p[i * 3 + 1];
      const z = p[i * 3 + 2];
      const cz = this.axisZ(y);
      const r = Math.hypot(x, z - cz);
      let need = this.outer(x, y, z);
      for (let up = y + 0.01; from !== undefined && up < from; up += 0.01)
        need = Math.max(need, this.outer(x, up, this.axisZ(up) + z - cz) - (up - y) * 0.06);
      if (need <= 0 || r < 1e-5) continue;
      // 下がる布は、押し出したところとの境目に折れ目（陰の線）ができないように、なめらかに移る
      const want = from === undefined ? Math.max(r, need + gap) : softMax(r, need + gap, 0.004);
      if (want <= r) continue;
      const k = lerp(want / r, 1, smooth((y - to) / 0.03 + 1));
      p[i * 3] = x * k;
      p[i * 3 + 2] = cz + (z - cz) * k;
    }
  }

  /** 高さ y に、すでに服があるか */
  covers(y: number): boolean {
    const yb = clamp(Math.floor(y * Layers.YB), 0, Layers.YB - 1);
    return this.r.subarray(yb * Layers.SECT, (yb + 1) * Layers.SECT).some((v) => v > 0);
  }

  /**
   * run のあいだに作る服は、最後にまとめて覚える
   * （上下2枚に分かれる服で、下の布が上の布を「中に着た服」とみなして外へ出てしまわないように）
   */
  together<T>(run: () => T): T {
    const late: (() => void)[] = [];
    this.late = late;
    const out = run();
    this.late = undefined;
    for (const f of late) f();
    return out;
  }
  private late?: (() => void)[];

  // えり用：首の軸のまわりの向き（5°ごと）と高さ（2mm ごと）で、いちばん外のえりの距離
  private static readonly NA = 72;
  private static readonly NY0 = 0.74;
  private static readonly NYB = 90;
  private nk = new Float32Array(Layers.NA * Layers.NYB);

  private neckCell(x: number, y: number, z: number, cz: number): [number, number] {
    let a = Math.atan2(x, z - cz);
    if (a < 0) a += Math.PI * 2;
    return [
      Math.floor((a / (Math.PI * 2)) * Layers.NA) % Layers.NA,
      Math.floor((y - Layers.NY0) / 0.002),
    ];
  }

  /** すでに作ったえりの、その場所での首の軸からのいちばん外の距離（なければ 0） */
  neckOuter(x: number, y: number, z: number, cz: number): number {
    const [a, b] = this.neckCell(x, y, z, cz);
    let need = 0;
    for (const db of [-1, 0, 1]) {
      const bb = b + db;
      if (bb < 0 || bb >= Layers.NYB) continue;
      for (const da of [-1, 0, 1])
        need = Math.max(need, this.nk[bb * Layers.NA + ((a + da + Layers.NA) % Layers.NA)]);
    }
    return need;
  }

  /** えりの点を覚える */
  addNeck(p: Float32Array, cz: number): void {
    for (let i = 0; i < p.length / 3; i++) {
      const [a, b] = this.neckCell(p[i * 3], p[i * 3 + 1], p[i * 3 + 2], cz);
      if (b < 0 || b >= Layers.NYB) continue;
      const r = Math.hypot(p[i * 3], p[i * 3 + 2] - cz);
      const j = b * Layers.NA + a;
      if (r > this.nk[j]) this.nk[j] = r;
    }
  }

  /** 着た服の面を覚える（三角形の中も細かく調べて、すき間を作らない） */
  add(pos: Float32Array, index: ArrayLike<number>, use: (v: number) => boolean): void {
    if (this.late) {
      this.late.push(() => this.add(pos, index, use));
      return;
    }
    const S = Layers.SECT;
    const mark = (x: number, y: number, z: number) => {
      const [sec, yb, r] = this.cell(x, y, z);
      const j = yb * S + sec;
      if (r > this.r[j]) this.r[j] = r;
    };
    const edge = (i: number, j: number) =>
      Math.hypot(
        pos[i * 3] - pos[j * 3],
        pos[i * 3 + 1] - pos[j * 3 + 1],
        pos[i * 3 + 2] - pos[j * 3 + 2],
      );
    for (let f = 0; f < index.length; f += 3) {
      const a = index[f];
      const b = index[f + 1];
      const c = index[f + 2];
      if (!use(a) || !use(b) || !use(c)) continue;
      // 5mm おきに調べる（しわを付けて細かくした面は、少ない点で足りる）
      const N = Math.min(
        4,
        Math.max(1, Math.ceil(Math.max(edge(a, b), edge(b, c), edge(c, a)) / 0.005)),
      );
      for (let u = 0; u <= N; u++)
        for (let v = 0; u + v <= N; v++) {
          const wa = u / N;
          const wb = v / N;
          const wc = 1 - wa - wb;
          mark(
            pos[a * 3] * wa + pos[b * 3] * wb + pos[c * 3] * wc,
            pos[a * 3 + 1] * wa + pos[b * 3 + 1] * wb + pos[c * 3 + 1] * wc,
            pos[a * 3 + 2] * wa + pos[b * 3 + 2] * wb + pos[c * 3 + 2] * wc,
          );
        }
    }
  }
}

export interface CutSpec {
  /**
   * 0以上なら残す。負なら切る。0 になるところ（辺の上で求める）が切り口。
   * at は、ゆとりをつけて垂らしたあとの服の位置（えりぐりやすそを、できあがった服の上でなめらかな線にするため）
   */
  keep: (i: number, at: Float32Array) => number;
  /** 体からの離れ具合（頂点ごと）。up は体の面がどれだけ上を向いているか（真上 1、立った面 0） */
  ease: (i: number, up: number) => number;
  /**
   * 面を切り分ける、なめらかに変わる量（頂点ごと）。それぞれ 0 になるところでも面を切り分け、
   * 分けた面ごとに、量が正かどうかから材質と見本の座標の測り方を決める（classify）。
   * こうすると前と背中・袖と胴の境目も、メッシュの辺に沿ったギザギザにならず、なめらかな線になる
   */
  fields?: ((i: number, at: Float32Array) => number)[];
  /**
   * 面の材質（0: 前＝写真1枚、1: 背中・パンツなど＝生地の見本、2: 袖＝袖の見本）と、
   * 生地の見本の座標をどの区切りで測るか（左右の袖・左右の脚など）
   */
  classify: (positive: boolean[]) => { g: Group; chart: number };
  /**
   * 生地の見本の座標（group 1・2 の頂点を、区切り chart の測り方で）。見本1枚ぶんが 1。
   * 3つめの値があれば、輪になったところ（腕・脚のまわり）の1周ぶんの座標の長さで、
   * 座標はそこで 0 に戻る（縫い目）。縫い目は見えにくいところ（腕・脚の内側）に置く
   */
  swatchUv: (i: number, g: Group, chart: number) => [number, number] | [number, number, number];
  /** 垂らす処理（ゆとりをつけたあと、切る前） */
  drape?: (p: Float32Array) => void;
  /** 本体（group 0）の頂点の範囲を写真のどこに当てるか [u0, v0, u1, v1]。省略時は写真全体 */
  photoRect?: [number, number, number, number];
  /**
   * 上に続く布（上下2枚に分かれる服の上半分）の、写真の横の当て方：x の範囲と写真の範囲。
   * つなぎ目の高さ y ではこの当て方にして、柄がずれないようにする。すそ hem があれば、そこへ向かって photoRect の当て方に移す
   */
  photoFrom?: { x: [number, number]; u: [number, number]; y: number; hem?: number };
  /** 下に布が続く切り口の高さ。しわを付ける前の切り口の点を、返す geometry の userData.rim に入れる */
  rimY?: number;
  /**
   * 本体（写真1枚）を、生地の見本に切り替える割合（0: 写真、1: 見本）。side は頂点ごと（辺の上に作る点は両はしの間）、
   * band は写真の横の座標 u から決め、大きいほうを使う。
   * 本体の頂点に、割合（photoFade）と見本の座標（swatchUv。group 1 と同じ測り方）を持たせ、材質で混ぜる。
   * 前と背中の境目で 1 にすると、写真が背中の見本へ継ぎ目なくつながる
   */
  photoFade?: {
    side: (i: number, at: Float32Array) => number;
    band?: (u: number) => number;
    /** 前と背中を分ける fields の番号。その境目に作る点は見本だけ（1）にする */
    seam?: number;
  };
  /**
   * 見本の座標（group 1 と、本体の swatchUv）を、写真の柄に重ねる。写真の貼り方（本体の範囲と photoRect）から、
   * 見本を取ったところの3Dの位置と、見本1枚の3Dの大きさ（near の 0.6〜1.6 倍まで）を決めて、まっすぐ前から当てる。
   * plane があればその当て方を使う（上下2枚に分かれる服で、背中の模様を上下でつなげる）。
   * できた当て方は、返す geometry の userData.swatchPlane に入れる
   */
  swatchMatch?: SwatchMatch & { near: [number, number]; plane?: SwatchPlane };
  /**
   * 胴のまわりを回る服：軸の前後の位置 cz と、写真から見本へ切り替えはじめる向き from（前のまん中 0、真横 1）。
   * まっすぐ前から当てた見本は、脇で横に引きのばされて見えるので、脇では布に沿った長さで測る。
   * 見本の横の座標は、前は写真から、背中は背中のまん中から測るので、柄は脇の線で切り替わる（本物の服の脇の縫い目と同じ）
   */
  around?: { cz: (y: number) => number; from: number };
  /** 重ね着（下に着た服より外へ出し、この服も覚える）。torso は腕でない頂点 */
  layers?: Layers;
  /** この高さから下がる布／この高さまで外へ出す（Layers.push の from と to） */
  hangFrom?: number;
  layerTo?: number;
  torso?: (i: number) => boolean;
  /** しわ・ひだ・すその厚み（drape.ts）。なければ切り出したまま。levels は面を細かくする回数 */
  soft?: { opts: DrapeOpts; levels?: number; skipHem?: (cx: number, cy: number) => boolean };
}

/**
 * メッシュから服を切り出す。keep が 0 になるところで面を切り分けるので、切り口（すそ・えりぐり・袖口）は
 * メッシュの細かさのままなめらかな線になる。材質の境目（fields）も同じように切り分ける。
 * 返す geometry には材質グループが3つある（0: 前、1: 背中・脚、2: 袖）。
 */
export function cutPiece(
  mesh: HumanMesh,
  pos: Float32Array,
  spec: CutSpec,
): THREE.BufferGeometry | undefined {
  const n = pos.length / 3;
  // ゆとりは法線の向きに足すが、法線はならしてから使う（おしりの割れ目や脇の下のような狭い谷では、
  // 両側の法線が向かい合っていて、そのまま足すと両側の面が交差して折れ目やすき間になる）
  const normals = smoothNormals(vertexNormals(pos, mesh.index), mesh.index, 4);
  const p = new Float32Array(pos.length);
  for (let i = 0; i < n; i++) {
    const e = spec.ease(i, normals[i * 3 + 1]);
    p[i * 3] = pos[i * 3] + normals[i * 3] * e;
    p[i * 3 + 1] = pos[i * 3 + 1] + normals[i * 3 + 1] * e;
    p[i * 3 + 2] = pos[i * 3 + 2] + normals[i * 3 + 2] * e;
  }
  spec.drape?.(p);
  if (spec.layers) {
    const torso: number[] = [];
    for (let i = 0; i < n; i++) if (!spec.torso || spec.torso(i)) torso.push(i);
    spec.layers.push(p, torso, { from: spec.hangFrom, to: spec.layerTo });
  }
  // 法線は切る前のメッシュ全体から取り、継ぎ目や切り口で陰影が途切れないようにする
  const full = vertexNormals(p, mesh.index);

  // 頂点ごとの値：位置3・法線3・keep・fields・写真から見本への割合・腕と脚の骨の重み。辺の上に作る点（番号は n から）は両はしの値の間
  const F = spec.fields ?? [];
  const fadeAt = 7 + F.length;
  const partAt = fadeAt + 1;
  const stride = partAt + 2;
  const vals: number[] = [];
  for (let i = 0; i < n; i++) {
    for (let e = 0; e < 3; e++) vals.push(p[i * 3 + e]);
    for (let e = 0; e < 3; e++) vals.push(full[i * 3 + e]);
    // 切り口の位置は両はしの値の比で決めるので、値は有限にしておく
    vals.push(clamp(spec.keep(i, p), -1e3, 1e3));
    for (const f of F) vals.push(clamp(f(i, p), -1e3, 1e3));
    vals.push(spec.photoFade ? clamp(spec.photoFade.side(i, p), 0, 1) : 0);
    vals.push(mesh.parts[i * 4 + 1], mesh.parts[i * 4 + 2]);
  }
  const from: number[] = []; // 作った点の両はし
  const ts: number[] = []; // 1つめのはしから、どれだけ進んだところか
  const made = new Map<number, number>();
  const SHIFT = 2 ** 20;
  /** 辺 a-b の上で、k 番めの値（0: keep、1〜: fields）が 0 になる点。となりの面と同じ点を使う */
  const point = (a: number, b: number, k: number): number => {
    const key = (k * SHIFT + Math.min(a, b)) * SHIFT + Math.max(a, b);
    let v = made.get(key);
    if (v === undefined) {
      const fa = vals[a * stride + 6 + k];
      const fb = vals[b * stride + 6 + k];
      const t = fa / (fa - fb);
      v = vals.length / stride;
      for (let e = 0; e < stride; e++)
        vals.push(lerp(vals[a * stride + e], vals[b * stride + e], t));
      vals[v * stride + 6 + k] = 0;
      if (k >= 1 && k - 1 === spec.photoFade?.seam) vals[v * stride + fadeAt] = 1;
      from.push(a, b);
      ts.push(t);
      made.set(key, v);
    }
    return v;
  };
  /** 多角形を、k 番めの値が 0 になる線で、正の側と負の側に分ける */
  const split = (poly: number[], k: number): [number[], number[]] => {
    const plus: number[] = [];
    const minus: number[] = [];
    for (let e = 0; e < poly.length; e++) {
      const u = poly[e];
      const w = poly[(e + 1) % poly.length];
      const su = vals[u * stride + 6 + k] >= 0;
      const sw = vals[w * stride + 6 + k] >= 0;
      (su ? plus : minus).push(u);
      if (su !== sw) {
        const q = point(u, w, k);
        plus.push(q);
        minus.push(q);
      }
    }
    return [plus, minus];
  };

  const tris: { v: number[]; g: Group; c: number }[] = [];
  const idx = mesh.index;
  for (let f = 0; f < idx.length; f += 3) {
    const tri = [idx[f], idx[f + 1], idx[f + 2]];
    const kept = tri.filter((v) => vals[v * stride + 6] >= 0).length;
    if (kept === 0) continue;
    let polys = [kept === 3 ? tri : split(tri, 0)[0]];
    for (let k = 1; k <= F.length; k++)
      polys = polys.flatMap((q) => split(q, k).filter((r) => r.length >= 3));
    for (const q of polys) {
      const positive = F.map((_, k) => {
        let s = 0;
        for (const v of q) s += vals[v * stride + 7 + k];
        return s >= 0;
      });
      const { g, chart } = spec.classify(positive);
      for (let k = 1; k + 1 < q.length; k++) tris.push({ v: [q[0], q[k], q[k + 1]], g, c: chart });
    }
  }
  if (tris.length === 0) return undefined;

  // 本体（写真1枚）の座標は、本体の頂点の範囲を写真の photoRect に当てる
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const t of tris) {
    if (t.g !== 0) continue;
    for (const v of t.v) {
      minX = Math.min(minX, vals[v * stride]);
      maxX = Math.max(maxX, vals[v * stride]);
      minY = Math.min(minY, vals[v * stride + 1]);
      maxY = Math.max(maxY, vals[v * stride + 1]);
    }
  }
  const w = Math.max(1e-3, maxX - minX);
  const h = Math.max(1e-3, maxY - minY);
  const [u0, v0, u1, v1] = spec.photoRect ?? [0, 0, 1, 1];
  /** 本体の写真の座標 */
  const photoUv = (v: number): [number, number] => {
    const x = vals[v * stride];
    const y = vals[v * stride + 1];
    let u = u0 + ((x - minX) / w) * (u1 - u0);
    const up = spec.photoFrom;
    if (up) {
      const above = up.u[0] + ((x - up.x[0]) / (up.x[1] - up.x[0])) * (up.u[1] - up.u[0]);
      u = lerp(above, u, up.hem === undefined ? 0 : clamp((up.y - y) / (up.y - up.hem), 0, 1));
    }
    return [u, v0 + ((y - minY) / h) * (v1 - v0)];
  };
  // 見本を写真の柄に重ねる：写真の座標 at に当たる3Dの位置と、見本1枚の3Dの大きさ
  const match = spec.swatchMatch;
  const plane: SwatchPlane | undefined =
    match &&
    (match.plane ?? {
      x: minX + ((match.at[0] - u0) / (u1 - u0)) * w,
      y: minY + ((match.at[1] - v0) / (v1 - v0)) * h,
      tx: clamp((match.size[0] / (u1 - u0)) * w, match.near[0] * 0.6, match.near[0] * 1.6),
      ty: clamp((match.size[1] / (v1 - v0)) * h, match.near[1] * 0.6, match.near[1] * 1.6),
      at: match.tileAt,
    });
  /**
   * 写真の柄にぴったり重なる見本の座標（写真の座標 u, v から）。脇で写真から見本へ切り替えはじめるところでは、
   * 見本をこれに合わせて、写真の柄と見本の柄が二重に見えないようにする
   */
  const alongPhoto = (u: number, v: number): [number, number] => {
    const m = match!;
    if (m.grid) return gridAt(m.grid, u, v);
    return [m.tileAt[0] + (u - m.at[0]) / m.size[0], m.tileAt[1] + (v - m.at[1]) / m.size[1]];
  };
  /** 前（dir=1）か後ろ（dir=-1）のまん中から、向き phi まで回った布の長さと、まっすぐ前から見た幅との差 */
  const wrapped = (v: number, dir: 1 | -1, from: number): number => {
    if (!spec.around) return 0;
    const x = vals[v * stride];
    const dz = (vals[v * stride + 2] - spec.around.cz(vals[v * stride + 1])) * dir;
    const phi = Math.atan2(Math.abs(x), dz);
    if (phi <= from) return 0;
    return Math.sign(x) * Math.hypot(x, dz) * (phi - Math.sin(phi) - (from - Math.sin(from)));
  };
  /** 背中など（group 1）の見本の座標。写真に重ねるときは、後ろから当てて、脇は布に沿わせる */
  const planeUv = (v: number): [number, number, number] =>
    plane
      ? [
          (vals[v * stride] + wrapped(v, -1, 0) - plane.x) / plane.tx + plane.at[0],
          (vals[v * stride + 1] - plane.y) / plane.ty + plane.at[1],
          0,
        ]
      : swatchUvAt(v, 1, 0);

  /** 生地の見本の座標。作った点は両はしの座標の間（縫い目をまたぐ辺は、1周ぶんずらしてから） */
  const swatchUvAt = (v: number, g: Group, ch: number): [number, number, number] => {
    if (v < n) {
      const r = spec.swatchUv(v, g, ch);
      return [r[0], r[1], r[2] ?? 0];
    }
    const j = v - n;
    const A = swatchUvAt(from[j * 2], g, ch);
    const B = swatchUvAt(from[j * 2 + 1], g, ch);
    const P = A[2] || B[2];
    let ua = A[0];
    const ub = B[0];
    if (P > 0 && Math.abs(ua - ub) > P / 2) ua += ua < ub ? P : -P;
    return [lerp(ua, ub, ts[j]), lerp(A[1], B[1], ts[j]), P];
  };
  /** 作った点のもとの頂点（腕かどうかを調べるため） */
  const origin = (v: number): number => (v < n ? v : origin(from[(v - n) * 2]));

  // 出力の頂点：同じ頂点でも、材質・区切り・縫い目のどちら側かが違えば別の頂点にする
  // （写真の座標と模様の座標が混ざってギザギザにならないように。縫い目で模様の座標が飛ぶように）
  const slot = new Map<number, number>();
  const outPos: number[] = [];
  const outNrm: number[] = [];
  const uv: number[] = [];
  const src: number[] = [];
  const fade: number[] = [];
  const fadeUv: number[] = [];
  const armW: number[] = [];
  const legW: number[] = [];
  const index: number[][] = [[], [], []];
  for (const t of tris) {
    let corner: [number, number, number][];
    let wrap = [false, false, false];
    if (t.g === 0) {
      corner = t.v.map((v) => [...photoUv(v), 0]);
    } else if (t.g === 1 && plane) {
      corner = t.v.map(planeUv);
    } else {
      corner = t.v.map((v) => swatchUvAt(v, t.g, t.c));
      const P = Math.max(corner[0][2], corner[1][2], corner[2][2]);
      if (P > 0) {
        const us = corner.map((q) => q[0]);
        const lo = Math.min(...us);
        const hi = Math.max(...us);
        // 縫い目をまたぐ面：0 に戻った側を1周ぶん先へ
        if (hi - lo > P / 2) {
          wrap = us.map((u) => u < (lo + hi) / 2);
          corner = corner.map((q, k) => (wrap[k] ? [q[0] + (q[2] || P), q[1], q[2]] : q));
        }
      }
    }
    for (let k = 0; k < 3; k++) {
      const v = t.v[k];
      const key = v * 64 + t.g * 16 + t.c * 2 + (wrap[k] ? 1 : 0);
      let o = slot.get(key);
      if (o === undefined) {
        o = src.length;
        slot.set(key, o);
        for (let e = 0; e < 6; e++) (e < 3 ? outPos : outNrm).push(vals[v * stride + e]);
        uv.push(corner[k][0], corner[k][1]);
        src.push(origin(v));
        armW.push(vals[v * stride + partAt]);
        legW.push(vals[v * stride + partAt + 1]);
        if (spec.photoFade) {
          if (t.g === 0) {
            const band = spec.photoFade.band?.(corner[k][0]) ?? 0;
            const a = Math.max(vals[v * stride + fadeAt], clamp(band, 0, 1));
            fade.push(a);
            // 見本の座標：写真の柄に重ね（二重に見えないように）、脇は布に沿わせる。
            // 高さは、見本だけになるところ（前と背中の境目）で背中と同じになるように移す（ボーダーが脇でつながるように）
            const f = planeUv(v);
            if (match) {
              const from = ((spec.around?.from ?? 1) * Math.PI) / 2;
              const [pu, pv] = alongPhoto(
                corner[k][0] + (wrapped(v, 1, from) / w) * (u1 - u0),
                corner[k][1],
              );
              fadeUv.push(pu, lerp(pv, f[1], smooth((a - 0.75) / 0.25)));
            } else fadeUv.push(f[0], f[1]);
          } else {
            fade.push(0);
            fadeUv.push(0, 0);
          }
        }
      }
      index[t.g].push(o);
    }
  }
  for (let i = 0; i < outNrm.length; i += 3) {
    const l = Math.hypot(outNrm[i], outNrm[i + 1], outNrm[i + 2]) || 1;
    outNrm[i] /= l;
    outNrm[i + 1] /= l;
    outNrm[i + 2] /= l;
  }
  let cloth: ClothMesh = {
    pos: outPos,
    nrm: outNrm,
    attrs: [
      { name: 'uv', size: 2, data: uv },
      { name: 'src', size: 1, data: src, mode: 'first' },
      { name: 'armW', size: 1, data: armW },
      { name: 'legW', size: 1, data: legW },
      ...(spec.photoFade
        ? [
            { name: 'photoFade', size: 1, data: fade },
            { name: 'swatchUv', size: 2, data: fadeUv },
          ]
        : []),
    ],
    groups: index,
  };
  const { rimY } = spec;
  const rim =
    rimY === undefined
      ? undefined
      : outPos.flatMap((y, i) =>
          i % 3 === 1 && Math.abs(y - rimY) < 1e-5 ? [[outPos[i - 1], outPos[i + 1]]] : [],
        );
  // しわ・ひだを付け、すそ・袖口に厚みを付ける（重ね着の表に覚える前に。上に着る服がしわの山より外に出るように）
  if (spec.soft) cloth = drape(cloth, spec.soft.opts, spec.soft);
  const attr = (name: string) => cloth.attrs.find((a) => a.name === name);
  const srcOf = attr('src')!.data;
  const positions = new Float32Array(cloth.pos);
  const all = new Uint32Array([...cloth.groups[0], ...cloth.groups[1], ...cloth.groups[2]]);
  if (spec.layers) spec.layers.add(positions, all, (j) => !spec.torso || spec.torso(srcOf[j]));
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(cloth.nrm), 3));
  for (const a of cloth.attrs) {
    if (a.name === 'src' || a.name === 'armW' || a.name === 'legW') continue;
    geo.setAttribute(a.name, new THREE.BufferAttribute(new Float32Array(a.data), a.size));
  }
  geo.setIndex(new THREE.BufferAttribute(all, 1));
  geo.addGroup(0, cloth.groups[0].length, 0);
  geo.addGroup(cloth.groups[0].length, cloth.groups[1].length, 1);
  geo.addGroup(cloth.groups[0].length + cloth.groups[1].length, cloth.groups[2].length, 2);
  if (plane) geo.userData.swatchPlane = plane;
  if (rim) Object.assign(geo.userData, { rim, photoX: [minX, maxX] });
  return geo;
}

const SECTORS = 32;

/**
 * 「垂らす」：軸のまわりで、上のいちばん出たところより内側に入らないようにする（服は体の凹みに沿わず、まっすぐ落ちる）。
 * startY より上で基準の太さを覚え、それより下に適用する。
 */
function drapeAround(
  p: Float32Array,
  verts: number[],
  axis: (y: number) => [number, number],
  startY: number,
  keepRatio: number,
  slack: number,
) {
  const order = [...verts].sort((a, b) => p[b * 3 + 1] - p[a * 3 + 1]);
  const maxR = new Float32Array(SECTORS);
  for (const i of order) {
    const y = p[i * 3 + 1];
    const [cx, cz] = axis(y);
    const dx = p[i * 3] - cx;
    const dz = p[i * 3 + 2] - cz;
    const r = Math.hypot(dx, dz);
    const sec =
      ((Math.floor((Math.atan2(dz, dx) / (Math.PI * 2)) * SECTORS) % SECTORS) + SECTORS) % SECTORS;
    if (y > startY) {
      maxR[sec] = Math.max(maxR[sec], r);
      continue;
    }
    const m = Math.max(
      maxR[sec],
      (maxR[(sec + SECTORS - 1) % SECTORS] + maxR[(sec + 1) % SECTORS]) / 2,
    );
    const r2 = Math.max(r, m * keepRatio - slack);
    if (r2 > r && r > 1e-6) {
      const k = r2 / r;
      p[i * 3] = cx + dx * k;
      p[i * 3 + 2] = cz + dz * k;
    }
    maxR[sec] = Math.max(maxR[sec], r2);
  }
}

/**
 * 「橋をかける」：水平に輪切りにしたとき、布はくぼみ（背骨の溝・おしりの割れ目・胸の下）に入らず、
 * 出っぱりから出っぱりへまっすぐ渡る。輪切りごとに凸包（輪ゴムをかけた形）を作り、その内側の頂点を外へ出す。
 * 輪切りは上下に少し重ねて取り、頂点の少ない段でも形が欠けないようにする。
 */
function bridgeSlices(
  p: Float32Array,
  verts: number[],
  axis: (y: number) => [number, number],
  keepRatio: number,
): number[] {
  if (verts.length < 3) return [];
  const order = [...verts].sort((a, b) => p[a * 3 + 1] - p[b * 3 + 1]);
  const ys = order.map((i) => p[i * 3 + 1]);
  const STEP = 0.005;
  const HALF = 0.012;
  const y0 = ys[0];
  const y1 = ys[ys.length - 1];
  // 段ごとの凸包（点は軸からの横 x・奥行き dz）
  const hulls: [number, number][][] = [];
  let lo = 0;
  let hi = 0;
  for (let k = 0; y0 + k * STEP <= y1 + STEP; k++) {
    const yc = y0 + k * STEP;
    while (lo < order.length && ys[lo] < yc - HALF) lo++;
    while (hi < order.length && ys[hi] <= yc + HALF) hi++;
    const pts: [number, number][] = [];
    for (let q = lo; q < hi; q++) {
      const i = order[q];
      const [cx, cz] = axis(p[i * 3 + 1]);
      pts.push([p[i * 3] - cx, p[i * 3 + 2] - cz]);
    }
    hulls.push(convexHull(pts));
  }
  const moved: [number, number, number][] = [];
  for (const i of verts) {
    const y = p[i * 3 + 1];
    const hull = hulls[clamp(Math.round((y - y0) / STEP), 0, hulls.length - 1)];
    if (hull.length < 3) continue;
    const [cx, cz] = axis(y);
    const dx = p[i * 3] - cx;
    const dz = p[i * 3 + 2] - cz;
    const r = Math.hypot(dx, dz);
    if (r < 1e-6) continue;
    const reach = rayToHull(hull, dx / r, dz / r);
    if (reach * keepRatio > r)
      moved.push([i, cx + (dx / r) * reach * keepRatio, cz + (dz / r) * reach * keepRatio]);
  }
  // 計算し終えてから動かす（動かした点で次の凸包が変わらないように）
  const out: number[] = [];
  for (const [i, x, z] of moved) {
    if (Math.hypot(p[i * 3] - x, p[i * 3 + 2] - z) > 0.002) out.push(i);
    p[i * 3] = x;
    p[i * 3 + 2] = z;
  }
  return out;
}

/**
 * 大きく動かした頂点を、まわりの（動かしていない）頂点のあいだに膜を張るようにならす。
 * くぼみの壁を外へ押し出すと、壁の面どうしが重なって裏返ることがあるので、それをほどく。
 * 体（ゆとりをつけた面）より内側には戻さない（give を渡すと、その分だけ戻してよい）。
 */
function relax(
  p: Float32Array,
  verts: number[],
  nb: { start: Int32Array; adj: Int32Array },
  axis: (y: number) => [number, number],
  times: number,
  give = 0,
) {
  if (!verts.length) return;
  const floor = new Float32Array(verts.length);
  verts.forEach((i, q) => {
    const [cx, cz] = axis(p[i * 3 + 1]);
    floor[q] = Math.hypot(p[i * 3] - cx, p[i * 3 + 2] - cz) - give;
  });
  const next = new Float32Array(verts.length * 3);
  for (let t = 0; t < times; t++) {
    verts.forEach((i, q) => {
      let x = 0;
      let y = 0;
      let z = 0;
      let c = 0;
      for (let k = nb.start[i]; k < nb.start[i + 1]; k++) {
        const j = nb.adj[k];
        x += p[j * 3];
        y += p[j * 3 + 1];
        z += p[j * 3 + 2];
        c++;
      }
      if (!c) {
        next[q * 3] = p[i * 3];
        next[q * 3 + 1] = p[i * 3 + 1];
        next[q * 3 + 2] = p[i * 3 + 2];
        return;
      }
      next[q * 3] = x / c;
      next[q * 3 + 1] = y / c;
      next[q * 3 + 2] = z / c;
    });
    verts.forEach((i, q) => {
      let x = next[q * 3];
      const y = next[q * 3 + 1];
      let z = next[q * 3 + 2];
      const [cx, cz] = axis(y);
      const r = Math.hypot(x - cx, z - cz);
      if (r < floor[q] && r > 1e-6) {
        x = cx + ((x - cx) / r) * floor[q];
        z = cz + ((z - cz) / r) * floor[q];
      }
      p[i * 3] = x;
      p[i * 3 + 1] = y;
      p[i * 3 + 2] = z;
    });
  }
}

/**
 * 「縦にならす」：服の面の、軸からの距離（半径）を、上下にとなりあう頂点どうしで平均してならす。
 * 体の腹筋・肋骨の段や、輪切りごとにばらばらにかけた橋渡し・垂らしの段が、横に何本も並ぶのを消す。
 * floor（verts と同じ並びの、ならす前の半径）より内側には入らないので、布はゆとりをつけた体の面の上にのったまま、
 * 出っぱりのあいだをなめらかにまたぐ。向き（軸のまわりの角度）と高さは変えない。
 * 縦につながる辺ほど重く、横に回りこむ辺は使わない（断面のだ円の形を保つ）。
 */
export function smoothVertical(
  p: Float32Array,
  verts: number[],
  nb: { start: Int32Array; adj: Int32Array },
  axis: (y: number) => [number, number],
  floor: ArrayLike<number>,
  times: number,
  rate = 0.5,
) {
  if (!verts.length || times <= 0) return;
  const n = p.length / 3;
  const cx = new Float32Array(n);
  const cz = new Float32Array(n);
  const r = new Float32Array(n);
  const ux = new Float32Array(n);
  const uz = new Float32Array(n);
  const seen = new Uint8Array(n);
  // 高さと向きは変わらないので、軸・半径・向きは頂点ごとに 1 回だけ測る
  const measure = (i: number) => {
    if (seen[i]) return;
    seen[i] = 1;
    [cx[i], cz[i]] = axis(p[i * 3 + 1]);
    const dx = p[i * 3] - cx[i];
    const dz = p[i * 3 + 2] - cz[i];
    r[i] = Math.hypot(dx, dz);
    if (r[i] > 1e-6) {
      ux[i] = dx / r[i];
      uz[i] = dz / r[i];
    }
  };
  // 縦につながる辺（となりの頂点とその重み）
  const start = new Int32Array(verts.length + 1);
  const to: number[] = [];
  const wt: number[] = [];
  verts.forEach((i, q) => {
    measure(i);
    for (let k = nb.start[i]; k < nb.start[i + 1]; k++) {
      const j = nb.adj[k];
      const dx = p[j * 3] - p[i * 3];
      const dy = p[j * 3 + 1] - p[i * 3 + 1];
      const dz = p[j * 3 + 2] - p[i * 3 + 2];
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < 1e-12 || (dy * dy) / d2 < 0.25) continue;
      measure(j);
      to.push(j);
      wt.push((dy * dy) / d2);
    }
    start[q + 1] = to.length;
  });
  const next = new Float32Array(verts.length);
  for (let t = 0; t < times; t++) {
    verts.forEach((i, q) => {
      let acc = 0;
      let wsum = 0;
      for (let e = start[q]; e < start[q + 1]; e++) {
        acc += wt[e] * r[to[e]];
        wsum += wt[e];
      }
      next[q] = wsum > 0 ? Math.max(floor[q], r[i] + rate * (acc / wsum - r[i])) : r[i];
    });
    verts.forEach((i, q) => (r[i] = next[q]));
  }
  for (const i of verts) {
    if (!ux[i] && !uz[i]) continue;
    p[i * 3] = cx[i] + ux[i] * r[i];
    p[i * 3 + 2] = cz[i] + uz[i] * r[i];
  }
}

/** 平面の点の凸包（反時計回り） */
function convexHull(pts: [number, number][]): [number, number][] {
  if (pts.length < 3) return pts;
  const a = [...pts].sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  const cross = (o: [number, number], p: [number, number], q: [number, number]) =>
    (p[0] - o[0]) * (q[1] - o[1]) - (p[1] - o[1]) * (q[0] - o[0]);
  const lower: [number, number][] = [];
  for (const p of a) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0)
      lower.pop();
    lower.push(p);
  }
  const upper: [number, number][] = [];
  for (let i = a.length - 1; i >= 0; i--) {
    const p = a[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0)
      upper.pop();
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

/** 原点から向き (ux, uz) に進んで凸包のふちに着くまでの距離（原点が外なら 0） */
function rayToHull(hull: [number, number][], ux: number, uz: number): number {
  let best = 0;
  for (let k = 0; k < hull.length; k++) {
    const [ax, az] = hull[k];
    const [bx, bz] = hull[(k + 1) % hull.length];
    // 原点 + t*u = a + s*(b-a)
    const ex = bx - ax;
    const ez = bz - az;
    const den = ux * ez - uz * ex;
    if (Math.abs(den) < 1e-12) continue;
    const t = (ax * ez - az * ex) / den;
    const sPar = (ax * uz - az * ux) / den;
    if (t > 0 && sPar >= -1e-6 && sPar <= 1 + 1e-6) best = Math.max(best, t);
  }
  return best;
}

/** 服1着ぶんの切り出し結果 */
export interface Piece {
  geometry: THREE.BufferGeometry;
  /** 本体の材質（group 0）に写真を1枚貼るか、生地の模様にするか */
  body: UvMode;
}

interface Ctx {
  human: Human;
  fit: Fitted;
  m: Marks;
  /** 生地の見本1枚が3Dでどの大きさになるか [横, 縦]（身長＝1）。胴・脚用と袖用 */
  tile: [number, number];
  sleeveTile: [number, number];
  layers?: Layers;
  /** 見本を写真の柄に重ねる対応（写真がなければなし） */
  match?: SwatchMatch;
  /**
   * 写真の左右のはしから、袖が写っている幅（写真の横の座標で）。ハンガーにかけた写真は袖が胴の脇に垂れて写るので、
   * そこは写真を使わず生地の見本にする
   */
  sleeveBand: number;
  /** 素材としわの付け方（なければ、しわを付けない） */
  cloth?: GarmentCloth;
}

/** 服の素材と、しわの形を決める種など（drape.ts） */
export interface GarmentCloth {
  spec: FabricSpec;
  /** 服ごとに決まった乱数の種（同じ服はいつも同じしわ） */
  seed: number;
  /** プリーツスカート */
  pleats?: boolean;
}

/** 首のまわりの輪（えりを付ける）には、すその厚みを付けない */
const neckLoop = (m: Marks) => (cx: number, cy: number) => cy > m.chestY && Math.abs(cx) < 0.03;

/**
 * 本体（写真1枚）を脇に向かって生地の見本に切り替える割合（cutPiece の photoFade）。
 * 服の上の位置の、胴の軸のまわりの向き（前のまん中が 0、真横が 1）で from から to にかけて写真から見本へ移り、
 * 真横の少し手前で見本だけになる（前と背中の境目も服の上の位置で決めているので、境目ではちょうど見本だけ）。
 * 写真の左右のはしの袖が写っているところ（はしから sleeveBand まで）も見本にする
 */
function sideFade(ctx: Ctx, seam: number, from: number, to: number): CutSpec['photoFade'] {
  const { m, sleeveBand: band } = ctx;
  return {
    seam,
    side: (i, at) => {
      const a =
        Math.atan2(Math.abs(at[i * 3]), at[i * 3 + 2] - m.torsoCz(at[i * 3 + 1])) / (Math.PI / 2);
      return smooth((a - from) / (to - from));
    },
    band:
      band > 0
        ? (u) => Math.max(smooth((band - u) / 0.08), smooth((u - (1 - band)) / 0.08))
        : undefined,
  };
}

/** 胴の頂点（腕を除く）。belowY より下だけ */
function torsoVerts(mesh: HumanMesh, pos: Float32Array, aux: Aux, belowY: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < mesh.parts.length / 4; i++) {
    if (mesh.parts[i * 4 + 1] < 0.5 && aux.armK[i] < 0.02 && pos[i * 3 + 1] < belowY) out.push(i);
  }
  return out;
}

/**
 * えりぐり：首のまわりの、なめらかな1本の線。
 * 形は正面から見て決める：前はのどの下のくぼみより少し下を底にした丸い U 字（だ円の弧）で、
 * 首の付け根の少し外（肩の上）まで上がる。後ろも同じ形で浅い。
 * これを服の面の上の線にするため、首の軸のまわりの向き θ ごとに「高さ − 首の軸からの距離」
 * （首に近く高いほど大きい）の境の値を決めて、それより大きいところを切る。境の値は、
 * U 字の上の点を服の面に写したところで測る。胸のような立った面でも、肩の上のような寝た面でも、なめらかな線になる
 */
export interface Neckline {
  /** 首の軸（前後の位置） */
  cz: number;
  /** えりぐりの前のいちばん下・横（肩の上）・後ろのいちばん下の点 [x, y, z]（服の上の位置） */
  front: V3;
  side: V3;
  back: V3;
  /** その場所（服の上の位置）を残すか（正なら残す） */
  keep: (x: number, y: number, z: number) => number;
}

/** 境の値の表の細かさ（前から後ろまで） */
const NECK_BINS = 64;

/** 首の骨の重み（胴・腕・脚・頭のどれでもない残り） */
const neckWeight = (mesh: HumanMesh, i: number) =>
  Math.max(
    0,
    1 - mesh.parts[i * 4] - mesh.parts[i * 4 + 1] - mesh.parts[i * 4 + 2] - mesh.parts[i * 4 + 3],
  );

/** 服の面を正面から見て (x, y) のところの、いちばん手前（dir=1）またはいちばん奥（dir=-1）の z */
function surfaceZ(
  cloth: Float32Array,
  index: ArrayLike<number>,
  use: (v: number) => boolean,
  x: number,
  y: number,
  dir: 1 | -1,
): number | undefined {
  let best = -Infinity;
  for (let f = 0; f < index.length; f += 3) {
    const a = index[f];
    const b = index[f + 1];
    const c = index[f + 2];
    const ax = cloth[a * 3];
    const ay = cloth[a * 3 + 1];
    const bx = cloth[b * 3];
    const by = cloth[b * 3 + 1];
    const cx = cloth[c * 3];
    const cy = cloth[c * 3 + 1];
    if (x < Math.min(ax, bx, cx) || x > Math.max(ax, bx, cx)) continue;
    if (y < Math.min(ay, by, cy) || y > Math.max(ay, by, cy)) continue;
    if (!use(a) || !use(b) || !use(c)) continue;
    const det = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
    if (Math.abs(det) < 1e-12) continue;
    const wa = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / det;
    const wb = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / det;
    const wc = 1 - wa - wb;
    if (wa < -1e-6 || wb < -1e-6 || wc < -1e-6) continue;
    const z = wa * cloth[a * 3 + 2] + wb * cloth[b * 3 + 2] + wc * cloth[c * 3 + 2];
    best = Math.max(best, z * dir);
  }
  return Number.isFinite(best) ? best * dir : undefined;
}

export function neckline(
  mesh: HumanMesh,
  pos: Float32Array,
  cloth: Float32Array,
  m: Marks,
  opts: { drop: number; open: number; ease: number; v?: boolean; backDrop?: number },
): Neckline {
  const n = pos.length / 3;
  const cz = m.neckCz;
  const body = (i: number) => mesh.parts[i * 4 + 3] < 0.5 && mesh.parts[i * 4 + 1] < 0.5;
  // 前の基準：のどの下のくぼみ（胸から上へ見て、体の前の面がいちばん奥に入るところ）
  let notchY = m.shoulderY;
  let notchZ = Infinity;
  for (let y = m.chestY - 0.01; y <= m.neckY - 0.01; y += 0.003) {
    const z = surfaceZ(pos, mesh.index, body, 0, y, 1);
    // 首の前の面がないところ（タイツの首の上のふち）では、後ろの面を拾うので使わない
    if (z === undefined || z < cz + 0.01) break;
    if (z < notchZ) {
      notchZ = z;
      notchY = y;
    }
  }
  // 横：首の付け根（首の柱から肩の上の面に変わるところ）。横から見た服の上の輪郭（首の軸の
  // 左右の面）を内から外へたどって、首の骨の重みが半分を切るところ。そこから open だけ外
  const prof: [number, number, number][] = [];
  {
    const top = new Map<number, [number, number, number]>();
    for (let i = 0; i < n; i++) {
      if (!body(i) || Math.abs(cloth[i * 3 + 2] - cz) > 0.012) continue;
      const ax = Math.abs(cloth[i * 3]);
      if (ax < m.neckHalfW * 0.6 || ax > m.neckHalfW * 3.5) continue;
      const b = Math.round(ax / 0.004);
      const cur = top.get(b);
      if (!cur || cloth[i * 3 + 1] > cur[1])
        top.set(b, [ax, cloth[i * 3 + 1], neckWeight(mesh, i)]);
    }
    prof.push(...[...top.values()].sort((p, q) => p[0] - q[0]));
  }
  /** 横から見た服の上の輪郭の高さ（|x| のところ） */
  const profY = (x: number) => {
    let k = 0;
    while (k + 2 < prof.length && prof[k + 1][0] < x) k++;
    const [x0, y0] = prof[k];
    const [x1, y1] = prof[k + 1];
    return y0 + (y1 - y0) * clamp((x - x0) / Math.max(1e-6, x1 - x0), 0, 1);
  };
  let rS = m.neckHalfW + 0.02;
  for (let k = 1; k < prof.length; k++) {
    const [x0, , w0] = prof[k - 1];
    const [x1, , w1] = prof[k];
    if (x0 > m.neckHalfW && w0 >= 0.5 && w1 < 0.5) {
      rS = x0 + ((x1 - x0) * (w0 - 0.5)) / (w0 - w1);
      break;
    }
  }
  rS += opts.open;
  const sy = prof.length >= 2 ? profY(rS) : m.shoulderY + 0.04;
  const fy = Math.min(notchY - opts.drop, sy - 0.03);
  const by = sy - (opts.backDrop ?? 0.022);
  /**
   * 正面（後ろ）から見た、えりぐりの高さ。x=0 で底、|x|=rS で横の高さ（だ円の弧）。
   * V ネックの前は、底から横へまっすぐ（上のほうだけ少し丸める）
   */
  const arc = (bottom: number, x: number, v = false) => {
    const u = Math.min(1, Math.abs(x) / rS);
    if (v) return bottom + (sy - bottom) * (u * 0.85 + 0.15 * (1 - Math.sqrt(1 - u * u)));
    return bottom + (sy - bottom) * (1 - Math.sqrt(1 - u * u));
  };
  // U 字の上の点を服の面に写して、向きと境の値を測る
  const samples: [number, number][] = [[0.5, sy - rS]];
  const J = 16;
  for (const dir of [1, -1] as const)
    for (let j = 0; j < J; j++) {
      const x = (rS * j) / J;
      const y = arc(dir === 1 ? fy : by, x, dir === 1 && opts.v);
      const z = surfaceZ(cloth, mesh.index, body, x, y, dir);
      if (z === undefined) continue;
      const a = Math.atan2(x, z - cz) / Math.PI;
      // 横（0.5）を越えて反対側に回ったものは使わない
      if (dir === 1 ? a >= 0.5 : a <= 0.5) continue;
      samples.push([a, y - Math.hypot(x, z - cz)]);
    }
  samples.sort((p, q) => p[0] - q[0]);
  const table = new Float64Array(NECK_BINS + 1);
  for (let b = 0; b <= NECK_BINS; b++) {
    const a = b / NECK_BINS;
    let k = 0;
    while (k + 1 < samples.length && samples[k + 1][0] < a) k++;
    const [a0, q0] = samples[k];
    const [a1, q1] = samples[Math.min(samples.length - 1, k + 1)];
    table[b] = a <= a0 ? q0 : a >= a1 ? q1 : q0 + ((q1 - q0) * (a - a0)) / (a1 - a0);
  }
  // 首の横で、前と後ろの弧のつなぎ目が角にならないようにならす（V の先はそのまま）
  for (let pass = 0; pass < 12; pass++) {
    const t0 = table.slice();
    for (let b = NECK_BINS / 4; b < NECK_BINS; b++)
      table[b] = (t0[b - 1] + 2 * t0[b] + t0[b + 1]) / 4;
  }
  const front: V3 = [0, fy, surfaceZ(cloth, mesh.index, body, 0, fy, 1) ?? cz + 0.05];
  const back: V3 = [0, by, surfaceZ(cloth, mesh.index, body, 0, by, -1) ?? cz - 0.05];
  return {
    cz,
    front,
    side: [rS, sy, cz],
    back,
    keep: (x, y, z) => {
      const d = Math.hypot(x, z - cz);
      const a = (Math.atan2(Math.abs(x), z - cz) / Math.PI) * NECK_BINS;
      const b = Math.min(NECK_BINS - 1, Math.floor(a));
      const t = a - b;
      return table[b] * (1 - t) + table[b + 1] * t - (y - d);
    },
  };
}

/** えりの形ごとの、えりぐりの深さ（前をのどの下のくぼみから下げる）・広さ（横を首の付け根から外へ）・後ろの深さ */
const NECKLINE: Record<
  'top' | 'outer' | 'dress',
  Partial<Record<Neck, { drop: number; open: number; back?: number; v?: boolean }>> & {
    default: { drop: number; open: number };
  }
> = {
  top: {
    default: { drop: 0.008, open: 0 },
    plain: { drop: 0.012, open: 0.003 },
    v: { drop: 0.055, open: 0, v: true },
    collar: { drop: -0.004, open: -0.003, back: 0.01 },
    stand: { drop: -0.006, open: -0.008, back: 0.014 },
    hood: { drop: 0.01, open: 0 },
    'hood-in': { drop: 0.01, open: 0 },
  },
  outer: {
    default: { drop: 0.03, open: 0.008 },
    stand: { drop: 0.012, open: -0.003, back: 0.018 },
    collar: { drop: 0.004, open: -0.002, back: 0.016 },
    hood: { drop: 0.02, open: 0.006 },
    v: { drop: 0.09, open: 0.004, v: true },
    lapel: { drop: 0.13, open: 0.003, back: 0.016, v: true },
  },
  dress: {
    default: { drop: 0.025, open: 0.006 },
    collar: { drop: -0.002, open: -0.004, back: 0.016 },
    v: { drop: 0.06, open: 0.004, v: true },
  },
};

/** 上半身の服のしわ・ひだ。上下2枚に分かれる服は、2枚とも同じ値を使う（つなぎ目をまたいで、ひだが続くように） */
function upperFolds(
  { m, layers }: Ctx,
  cloth: GarmentCloth,
  o: { hemY: number; sleeve: number; ease: number; puffy?: boolean },
): DrapeOpts {
  return {
    spec: cloth.spec,
    marks: m,
    seed: cloth.seed,
    kind: 'upper',
    hemY: o.hemY,
    sleeve: o.sleeve,
    loose: clamp(o.ease / 0.016, 0.8, 1.5),
    quilt: o.puffy,
    // ワンピースのすそには、すぼまるリブを付けない
    hemRib: !!cloth.spec.rib && o.hemY > m.crotchY - 0.1,
    // 下に着た服の上にかぶさるすそは、すぼめない（下の服が突き抜けて見えないように）
    hemOver: layers?.covers(o.hemY + 0.005),
    cuffRib: !!cloth.spec.rib,
    // アウターより内に着る服（ゆとりが小さい）は、袖のしわをアウターの袖とのすき間（約 5mm）より浅く
    armCap: o.ease < 0.024 ? 0.0035 : undefined,
    swing: swingOf(m.waistY + 0.01, o.hemY, true),
  };
}

/** 肩先から下がるにつれて、布が体からゆとりの分だけ離れるまでの高さ（身長＝1。約 20cm） */
const SHOULDER_FALL = 0.12;

/** 上半身の服（トップス・アウター・ワンピースの上）をタイツから切り出す。えりがあれば、えりも */
function upperPiece(
  ctx: Ctx,
  opts: {
    hemY: number;
    sleeve: number;
    ease: number;
    /** 長袖の袖口での、腕とのすき間 */
    cuff: number;
    /** えりの形と、えりぐりの深さ・広さ */
    neck: Neck;
    neckline: { drop: number; open: number; back?: number; v?: boolean };
    puffy?: boolean;
    photoRect?: [number, number, number, number];
    /** 写真から見本へ切り替える向きの範囲（sideFade） */
    fade: [number, number];
    drape: boolean;
    swatchBody?: boolean;
    /** この高さで切り、下（すそ hemY まで）は別の布につなぐ。切り口に厚みを付けない */
    cutY?: number;
  },
): Piece[] {
  const { human, fit, m } = ctx;
  const mesh = human.tights;
  const pos = fit.tights;
  const aux = fit.aux.tights;
  const sleeve = opts.sleeve;
  const isArm = (i: number) => mesh.parts[i * 4 + 1] >= 0.5;
  // えりぐりは、ゆとりをつけて垂らしたあとの服の形で決める（最初に keep を呼ぶとき）
  let neck: Neckline | undefined;
  const armLen = Math.hypot(
    m.wrist[0][0] - m.shoulder[0][0],
    m.wrist[0][1] - m.shoulder[0][1],
    m.wrist[0][2] - m.shoulder[0][2],
  );
  // 肩にのるところの、体とのすき間（中に服を着ていれば、その上にのる分）
  // タイツは体から 5mm ほど離れているので、ほぼそのままで体にふれて見える
  const rest = opts.puffy
    ? 0.007
    : opts.ease < 0.024
      ? 0.0005
      : ctx.layers?.covers(m.chestY)
        ? 0.007
        : 0.002;
  // 肩先の上の面の高さ
  let topY = m.shoulderY;
  for (let i = 0; i < pos.length / 3; i++)
    if (Math.abs(Math.abs(pos[i * 3]) - Math.abs(m.shoulder[0][0])) < 0.008)
      topY = Math.max(topY, pos[i * 3 + 1]);
  /** 肩にのっているところ（0）から、ゆとりの分だけ離れて下がるところ（1）まで。胴は肩先からの高さ、袖は腕に沿った長さで */
  const fallen = (i: number) => {
    const w = smooth((mesh.parts[i * 4 + 1] - 0.2) / 0.6);
    const torso = smooth((topY - pos[i * 3 + 1]) / SHOULDER_FALL);
    return lerp(torso, smooth(aux.armK[i] / 0.4), w);
  };
  /**
   * 肩から下がる布：袖は、肩先と腕の凹凸のあいだをまっすぐ渡り、肩と胸のあいだの溝（わきの上）は膜を張るように渡る。
   */
  const hangFromShoulder = (p: Float32Array) => {
    const nb = neighbors(mesh.index, pos.length / 3);
    // 袖をならすときは、胴の頂点（腕の軸から遠い）に引っぱられないように、腕の面だけでつなぐ
    const armNb = neighbors(
      Array.from(mesh.index).filter((_, q, all) => {
        const f = q - (q % 3);
        return isArm(all[f]) && isArm(all[f + 1]) && isArm(all[f + 2]);
      }),
      pos.length / 3,
    );
    const nrm = smoothNormals(vertexNormals(pos, mesh.index), mesh.index, 4);
    // ゆとりをつけた面より内には入らない（くぼみをまたぐだけで、出っぱりはつぶさない）
    const base = p.slice();
    const pushOut = (i: number) => {
      // 肩先に近いほど、体にふれるところ（rest）まで寄ってよい
      let d = 0;
      let out = 0;
      for (let e = 0; e < 3; e++) {
        d += (p[i * 3 + e] - base[i * 3 + e]) * nrm[i * 3 + e];
        out += (base[i * 3 + e] - pos[i * 3 + e]) * nrm[i * 3 + e];
      }
      d += Math.max(0, out - rest) * (1 - fallen(i));
      if (d < 0) for (let e = 0; e < 3; e++) p[i * 3 + e] -= nrm[i * 3 + e] * d;
    };
    const web: [number, number][] = [];
    for (let i = 0; i < pos.length / 3; i++) {
      const w =
        smooth((pos[i * 3 + 1] - m.chestY + 0.16) / 0.13) *
        smooth((0.32 - aux.armK[i]) / 0.3) *
        smooth((0.85 - nrm[i * 3 + 1]) / 0.4) *
        (1 - smooth(neckWeight(mesh, i) / 0.3));
      if (w > 0.01) web.push([i, w * 0.5]);
    }
    const next = new Float32Array(web.length * 3);
    for (let t = 0; t < 40; t++) {
      web.forEach(([i, w], q) => {
        const c = nb.start[i + 1] - nb.start[i];
        for (let e = 0; e < 3; e++) {
          let sum = 0;
          for (let k = nb.start[i]; k < nb.start[i + 1]; k++) sum += p[nb.adj[k] * 3 + e];
          next[q * 3 + e] = lerp(p[i * 3 + e], sum / c, w);
        }
      });
      web.forEach(([i], q) => {
        for (let e = 0; e < 3; e++) p[i * 3 + e] = next[q * 3 + e];
        pushOut(i);
      });
    }
    for (const side of [0, 1]) {
      const ax = m.armAxis[side];
      const verts: number[] = [];
      for (let i = 0; i < pos.length / 3; i++)
        if (isArm(i) && pos[i * 3] < 0 === (side === 0) && aux.armK[i] > 0.06 && aux.armK[i] < 0.93)
          verts.push(i);
      // 高さ y での腕の軸 [x, z]
      const axis = (y: number): [number, number] => {
        const e = ax.at(0.5);
        const [q, d] = y > e[1] ? [ax.s, ax.d1] : [e, ax.d2];
        const t = (y - q[1]) / Math.min(-0.2, d[1]);
        return [q[0] + d[0] * t, q[2] + d[2] * t];
      };
      // 肩先の太さのまま落ち（二の腕やひじの形を拾わない）、ひじから袖口へ向かって、もとの細さにもどる
      const own = verts.map((i) => [p[i * 3], p[i * 3 + 2]]);
      drapeAround(p, verts, axis, ax.at(0.14)[1], 0.985, 0);
      verts.forEach((i, q) => {
        const back = smooth((aux.armK[i] - 0.35) / 0.5);
        p[i * 3] = lerp(p[i * 3], own[q][0], back);
        p[i * 3 + 2] = lerp(p[i * 3 + 2], own[q][1], back);
      });
      const floor = verts.map((i) => {
        const [cx, cz] = axis(p[i * 3 + 1]);
        return Math.hypot(p[i * 3] - cx, p[i * 3 + 2] - cz);
      });
      smoothVertical(p, verts, armNb, axis, floor, 40);
    }
  };
  const spec: CutSpec = {
    keep: (i, at) => {
      // 腕はすそでは切らない（長袖の手首はすそより下にある）
      neck ??= neckline(mesh, pos, at, m, {
        drop: opts.neckline.drop,
        open: opts.neckline.open,
        backDrop: opts.neckline.back,
        v: opts.neckline.v,
        ease: opts.ease,
      });
      let c = neck.keep(at[i * 3], at[i * 3 + 1], at[i * 3 + 2]);
      if (!isArm(i)) c = Math.min(c, at[i * 3 + 1] - (opts.cutY ?? opts.hemY));
      const k = aux.armK[i];
      if (sleeve > 0.1) return k >= 0 ? Math.min(c, sleeve - k) : c;
      // 袖なし：腕の骨の重みがまん中くらいのところで切る。重みは肩先からわきの下までなめらかに変わるので、
      // 位置で切るより袖ぐりの線がなめらかになり、わきにぎざぎざやひらひらが残らない。
      // ゆとりの大きいベストは、わきで布が折れ重なりやすいので少し内側で切り、上へ行くほど肩先までのせる
      const edge =
        opts.ease < 0.024
          ? 0.6
          : lerp(0.4, 0.62, smooth((pos[i * 3 + 1] - m.shoulderY + 0.025) / 0.04));
      return Math.min(c, (edge - mesh.parts[i * 4 + 1]) * 0.06);
    },
    ease: (i, up) => {
      const y = pos[i * 3 + 1];
      // 布は肩にのって下がる：肩の上の面では体にふれ、肩先から下がるほど、ゆとりの分だけ離れる
      const onTop = smooth((up - 0.2) / 0.6) * smooth((y - m.chestY) / 0.03);
      const hang = fallen(i) * (1 - onTop) * (1 - 0.6 * neckWeight(mesh, i));
      const slack = (opts.ease - rest) * hang;
      if (!isArm(i)) return rest + slack;
      const k = aux.armK[i];
      // 袖は腕の上側（外側）にのり、余った布は下側（内側）にたまる。前と後ろは今までどおりのゆとり
      const under = lerp(
        1,
        lerp(1.5, 0.4, smooth((up + 0.35) / 0.7)),
        Math.max(smooth((k - 0.05) / 0.25), smooth(up / 0.3)),
      );
      // 半袖は袖口に向かって腕から少し離れる（本物の袖のように、袖口が腕にはりつかない）
      if (sleeve < 0.5)
        return (
          rest +
          (slack * 0.9 +
            (sleeve > 0.1 ? 0.007 * smooth((k - 0.02) / Math.max(0.05, sleeve - 0.02)) : 0)) *
            under
        );
      // 長袖はひじから袖口へ細くなる
      return lerp(
        rest + (slack * 0.9 + 0.003 * smooth(k / 0.5) * hang) * under,
        opts.cuff,
        smooth((k - 0.4) / 0.5),
      );
    },
    // 腕か（骨の重み）・前か（胴の軸より前）・左か。袖は左右で別に測る。
    // 背中は写真の裏返しではなく生地の見本にする（前のプリントやボタンが背中に出ないように）
    fields: [
      // 袖のない服は、肩先まで胴の布のまま（袖の見本を当てると、肩先のまわりで模様が放射状に伸びる）
      (i) => (sleeve > 0.1 ? mesh.parts[i * 4 + 1] - 0.5 : -1),
      // 前か背中かは、垂らしたあとの服の位置で分ける（股の下の面は、垂らすと前後が入れかわることがある）
      (i, at) => at[i * 3 + 2] - m.torsoCz(at[i * 3 + 1]),
      (i) => pos[i * 3],
    ],
    classify: ([arm, front, left]) =>
      arm ? { g: 2, chart: left ? 1 : 0 } : { g: opts.swatchBody || !front ? 1 : 0, chart: 0 },
    swatchUv: (i, g, chart) => {
      if (g === 2) {
        // 腕のまわり（上腕は太く、手首は細い）と、肩からの長さ。
        // 肩の丸み（腕の付け根より上、k が負）もそのまま長さにする（0 でそろえると模様が筋に伸びる）。
        // まわりの縫い目は腕の内側（体に向いた側。右腕は角度 0.5、左腕は 0）
        const k = aux.armK[i];
        const around = lerp(0.18, 0.13, clamp(k, 0, 1));
        const [tx, ty] = ctx.sleeveTile;
        const a = (((aux.armAngle[i] - (chart === 0 ? 0.5 : 0)) % 1) + 1) % 1;
        return [(a * around) / tx, (k * armLen) / ty, around / tx];
      }
      // 背中：後ろから見た平面に貼る
      return [pos[i * 3] / ctx.tile[0], pos[i * 3 + 1] / ctx.tile[1]];
    },
    drape: opts.drape
      ? (p) => {
          const verts = torsoVerts(mesh, pos, aux, m.shoulderY);
          const axis = (y: number): [number, number] => [0, m.torsoCz(y)];
          const nb = neighbors(mesh.index, pos.length / 3);
          // 胸より下（縦にならす範囲）の、ゆとりをつけた体の面の半径。これより内側には入らない
          const lower = verts.filter((i) => pos[i * 3 + 1] < m.chestY - 0.02);
          const floor = lower.map((i) => {
            const [cx, cz] = axis(p[i * 3 + 1]);
            return Math.hypot(p[i * 3] - cx, p[i * 3 + 2] - cz) - opts.ease * 0.4;
          });
          const moved = bridgeSlices(p, verts, axis, 0.995);
          relax(p, moved, nb, axis, 12);
          drapeAround(
            p,
            verts.filter((i) => pos[i * 3 + 1] < m.chestY + 0.02),
            axis,
            m.chestY - 0.03,
            // 胸から下は、ウエストのくびれを拾わず、まっすぐ垂れる
            0.985,
            0.002,
          );
          // 胸の下の面は下を向いていて頂点の高さがつまっているので、外へ出しただけだと横に筋が残る。
          // そこを膜のように張り直し、胸の先のとがりは、ゆとりの一部を使って丸める
          const give = opts.ease * 0.4;
          const bust = verts.filter(
            (i) =>
              Math.abs(pos[i * 3 + 1] - m.chestY + 0.07) < 0.06 &&
              pos[i * 3 + 2] > m.torsoCz(pos[i * 3 + 1]) + 0.02,
          );
          relax(p, bust, nb, axis, 30, give);
          // 輪切りごとの橋渡し・垂らしと、おなかの凹凸で横にできた段を、上下になだらかにつなぐ
          smoothVertical(p, lower, nb, axis, floor, 40);
          hangFromShoulder(p);
          // 袖のない服は、わきの下で腕より外へふくらませない（厚いベストの帯が、腕の前をふさがないように）
          if (sleeve < 0.1)
            for (let i = 0; i < pos.length / 3; i++) {
              if (mesh.parts[i * 4 + 1] > 0.7) continue;
              const side = p[i * 3] < 0 ? 0 : 1;
              const ax = m.armAxis[side];
              const y = p[i * 3 + 1];
              const [q, d] = y > ax.e[1] ? [ax.s, ax.d1] : [ax.e, ax.d2];
              const arm = Math.abs(q[0] + (d[0] * (y - q[1])) / Math.min(-0.2, d[1]));
              // 肩に近いところは、そのまま
              const near = 1 - smooth((m.shoulderY - y - 0.015) / 0.025);
              // 体が太くて腕に近い体型でも、下着より内側へは入れない
              const limit = Math.max(
                arm - (opts.puffy ? 0.014 : 0.006) + 0.05 * near,
                Math.abs(pos[i * 3]) + 0.004,
              );
              const x = Math.abs(p[i * 3]);
              if (x > limit) p[i * 3] *= limit / x;
            }
        }
      : undefined,
    photoRect: opts.photoRect,
    photoFade: sideFade(ctx, 1, opts.fade[0], opts.fade[1]),
    swatchMatch: ctx.match && { ...ctx.match, near: ctx.tile },
    around: { cz: m.torsoCz, from: opts.fade[0] },
    layers: ctx.layers,
    layerTo: m.shoulderY,
    torso: (i) => !isArm(i),
    rimY: opts.cutY,
    soft: ctx.cloth && {
      opts: upperFolds(ctx, ctx.cloth, opts),
      skipHem: (cx, cy) =>
        neckLoop(m)(cx, cy) ||
        (opts.cutY !== undefined && Math.abs(cx) < 0.06 && Math.abs(cy - opts.cutY) < 0.02),
    },
  };
  const geometry = cutPiece(mesh, pos, spec);
  if (!geometry) return [];
  const out: Piece[] = [{ geometry, body: opts.swatchBody ? 'swatch' : 'whole' }];
  // えり：えりぐりのふちに沿って作り、重ね着の上の服がえりの外に来るように覚える
  const bodyMesh = human.body;
  const layers = ctx.layers;
  const collar = buildCollar(opts.neck, {
    cloth: geometry,
    cz: m.neckCz,
    body: fit.body,
    bodyUse: (i) => bodyMesh.parts[i * 4 + 1] < 0.5 && bodyMesh.parts[i * 4 + 3] < 0.5,
    tile: ctx.tile,
    chinY: m.chinY,
    puffy: opts.puffy,
    // 下に着た服のえりより外へ（首の軸から測る。胴の重ね着の表は粗くて、えりには使えない）
    outside: layers && ((x, y, z) => layers.neckOuter(x, y, z, m.neckCz)),
  });
  if (collar) {
    // Tシャツ・ニット・スウェットの丸首・Vネックはリブ編み
    const cl = ctx.cloth?.spec;
    if (cl && (opts.neck === 'crew' || opts.neck === 'v') && (cl.rib || cl.weave === 'jersey')) {
      const count = collar.getAttribute('position').count;
      collar.setAttribute('rib', new THREE.BufferAttribute(new Float32Array(count).fill(1), 1));
    }
    if (layers) {
      const cp = collar.getAttribute('position').array as Float32Array;
      layers.addNeck(cp, m.neckCz);
      layers.add(cp, collar.getIndex()!.array, () => true);
    }
    out.push({ geometry: collar, body: 'swatch' });
  }
  return out;
}

/**
 * 動かしたときの揺れの重み（drape.ts の swing）。top から hem まで。
 * 短い服（トップス）は、すそが体に近いのであまり揺れない（長さ 35cm で最大）
 */
function swingOf(top: number, hem: number, twist: boolean) {
  return { top, hem, twist, gain: clamp((top - hem) / 0.21, 0.25, 1) };
}

/** 服の切り口（高さ y のふち）の形：胴の軸のまわりの向きごとの、軸からの距離 */
type Ring = (x: number, dz: number) => number;

/** 上半分の布の切り口（高さ y。点は [x, z]）の輪。下半分の布を、ここにぴったりつなげる */
function hemRing(points: [number, number][], y: number, m: Marks): Ring | undefined {
  const N = 72;
  const sum = new Float32Array(N);
  const cnt = new Float32Array(N);
  const cz = m.torsoCz(y);
  const at = (x: number, dz: number) => (Math.atan2(x, dz) / (Math.PI * 2) + 0.5) * N;
  for (const [x, z] of points) {
    const b = Math.floor(at(x, z - cz)) % N;
    sum[b] += Math.hypot(x, z - cz);
    cnt[b]++;
  }
  const have = [...cnt.keys()].filter((b) => cnt[b]);
  if (have.length < N / 4) return undefined;
  // 点のない向きは、両どなりのあいだの値で埋める
  let r = Float32Array.from({ length: N }, (_, b) => {
    if (cnt[b]) return sum[b] / cnt[b];
    const next = have.find((q) => q > b) ?? have[0] + N;
    const prev = have.findLast((q) => q < b) ?? have[have.length - 1] - N;
    const v = (q: number) => sum[(q + N) % N] / cnt[(q + N) % N];
    return lerp(v(prev), v(next), (b - prev) / (next - prev));
  });
  for (let pass = 0; pass < 2; pass++)
    r = r.map((v, b) => (r[(b + N - 1) % N] + 2 * v + r[(b + 1) % N]) / 4);
  return (x, dz) => {
    const f = at(x, dz) - 0.5 + N;
    const b = Math.floor(f);
    return lerp(r[b % N], r[(b + 1) % N], f - b);
  };
}

/**
 * 上下2枚の布のつなぎ目（高さ y）で、面の向きをそろえる（向きが違うと、腰に横線のような陰が出る）。
 * まわりの向きごとに、つなぎ目の近くの2枚の平均の向きへ、つなぎ目に近いほど強く寄せる。
 * しわの陰（crease・ridge）も、切り口の細かい三角形では当てにならないので、つなぎ目へ向かって消す
 */
function matchNormals(sheets: THREE.BufferGeometry[], y: number, cz: number) {
  const N = 72;
  const NEAR = 0.012;
  const REACH = 0.03;
  const avg = Array.from({ length: N }, () => new THREE.Vector3());
  /** つなぎ目に近い、胴の頂点（袖は、同じ高さの腕なので除く） */
  const each = (reach: number, f: (n: THREE.Vector3, bin: number, w: number) => void) => {
    const n = new THREE.Vector3();
    for (const g of sheets) {
      const pos = g.getAttribute('position');
      const nrm = g.getAttribute('normal');
      const idx = g.getIndex()!.array;
      const vs = new Set<number>();
      for (let k = 0; k < g.groups[2].start; k++) vs.add(idx[k]);
      for (const v of vs) {
        const d = Math.abs(pos.getY(v) - y);
        if (d > reach) continue;
        const a = Math.atan2(pos.getX(v), pos.getZ(v) - cz) / (Math.PI * 2) + 0.5;
        f(n.fromBufferAttribute(nrm, v), a * N - 0.5 + N, 1 - d / reach);
        nrm.setXYZ(v, n.x, n.y, n.z);
        if (reach < REACH) continue;
        for (const name of ['crease', 'ridge']) {
          const c = g.getAttribute(name);
          c?.setX(v, c.getX(v) * (1 - smooth((1 - d / reach) * 1.5)));
        }
      }
    }
  };
  each(NEAR, (n, bin, w) => avg[Math.round(bin) % N].addScaledVector(n, w));
  for (const a of avg) a.normalize();
  const to = new THREE.Vector3();
  each(REACH, (n, bin, w) => {
    const b = Math.floor(bin);
    to.lerpVectors(avg[b % N], avg[(b + 1) % N], bin - b);
    if (to.lengthSq() > 0.1) n.lerp(to.normalize(), smooth(w)).normalize();
  });
}

/** 上下2枚の布を、つなぎ目から上に少しだけ重ねる長さ */
const LAP = 0.006;

/** 切り口の輪に、布をぴんと渡した形（おしりのまん中や脚のつけ根のくぼみに、布を沿わせない） */
function tautRing(rim: [number, number][], y: number, m: Marks): Ring | undefined {
  const cz = m.torsoCz(y);
  const hull = convexHull(rim.map(([x, z]): [number, number] => [x, z - cz]));
  if (hull.length < 3) return undefined;
  // 点ごとに輪を調べると重いので、向きごとの距離を先に出しておく（3度きざみ。ずれは 0.1mm もない）
  const N = 120;
  const r = Float32Array.from({ length: N }, (_, b) => {
    const a = (b / N) * Math.PI * 2;
    return rayToHull(hull, Math.sin(a), Math.cos(a));
  });
  return (x, dz) => {
    const f = (Math.atan2(x, dz) / (Math.PI * 2) + 1) * N;
    const b = Math.floor(f);
    return lerp(r[b % N], r[(b + 1) % N], f - b);
  };
}

/** 面（index の end まで）を高さ y で水平に切った、切り口の点 [x, z] */
function sliceAt(g: THREE.BufferGeometry, end: number, y: number): [number, number][] {
  const pos = g.getAttribute('position');
  const idx = g.getIndex()!;
  const out: [number, number][] = [];
  for (let k = 0; k < end; k++) {
    const [i, j] = [idx.getX(k), idx.getX(k % 3 === 2 ? k - 2 : k + 1)];
    const [a, b] = [pos.getY(i) - y, pos.getY(j) - y];
    if (a < 0 === b < 0) continue;
    const t = a / (a - b);
    out.push([lerp(pos.getX(i), pos.getX(j), t), lerp(pos.getZ(i), pos.getZ(j), t)]);
  }
  return out;
}

/** 高さごとの、布をぴんと渡した輪（その高さの近くの点から作る） */
function tautRings(
  verts: Iterable<number>,
  at: (i: number) => [number, number, number],
  m: Marks,
): (y: number) => Ring | undefined {
  const STEP = 0.005;
  const slices = new Map<number, [number, number][]>();
  for (const i of verts) {
    const [x, y, z] = at(i);
    const k = Math.round(y / STEP);
    for (const q of [k - 1, k, k + 1]) {
      const list = slices.get(q);
      if (list) list.push([x, z]);
      else slices.set(q, [[x, z]]);
    }
  }
  // 使う高さの分だけ作る
  const rings = new Map<number, Ring | undefined>();
  return (y) => {
    const k = Math.round(y / STEP);
    if (!rings.has(k)) rings.set(k, tautRing(slices.get(k) ?? [], k * STEP, m));
    return rings.get(k);
  };
}

/**
 * 上の布（胴）のつなぎ目の近くを、下の布と段にならないように整える。
 * おしりのまん中などのくぼみは、高さごとに布をぴんと渡して埋め（くぼみの中で布が折り重なって、縦の筋に見えるため）、
 * つなぎ目では、下の布（重ね着で外へ押し出されていることがある）の太さまで広げる
 */
function fillToHem(upper: THREE.BufferGeometry, lower: THREE.BufferGeometry, y: number, m: Marks) {
  const TOP = 0.1;
  const pos = upper.getAttribute('position');
  const nrm = upper.getAttribute('normal');
  const verts = [...new Set(upper.getIndex()!.array.slice(0, upper.groups[2].start))].filter(
    (i) => pos.getY(i) < y + TOP,
  );
  const taut = tautRings(verts, (i) => [pos.getX(i), pos.getY(i), pos.getZ(i)], m);
  const low = lower.getAttribute('position');
  // 切り落とした、面に使わない頂点は数えない
  const lowVerts = new Set(lower.getIndex()!.array);
  // 下の布も、つなぎ目の近くは、前のまん中などのくぼみを埋める（中の服に左右だけ押し出されて、まん中が段になるため）
  const lowTaut = tautRings(lowVerts, (i) => [low.getX(i), low.getY(i), low.getZ(i)], m);
  for (const i of lowVerts) {
    const cz = m.torsoCz(low.getY(i));
    const [x, dz] = [low.getX(i), low.getZ(i) - cz];
    const own = Math.hypot(x, dz);
    if (low.getY(i) < y - 0.15) continue;
    const need = (lowTaut(low.getY(i))?.(x, dz) ?? 0) - own;
    const k =
      1 + (Math.max(0, need) * (1 - smooth((y - low.getY(i)) / 0.15))) / Math.max(own, 1e-6);
    low.setX(i, x * k);
    low.setZ(i, cz + dz * k);
  }
  const hem = tautRing(sliceAt(lower, lower.getIndex()!.count, y - 0.006), y, m);
  for (const i of verts) {
    const up = pos.getY(i) - y;
    const cz = m.torsoCz(pos.getY(i));
    const [x, dz] = [pos.getX(i), pos.getZ(i) - cz];
    const own = Math.hypot(x, dz);
    if (own < 1e-6) continue;
    const fill =
      Math.max(0, (taut(pos.getY(i))?.(x, dz) ?? 0) - own) *
      (1 - smooth((up - TOP * 0.6) / (TOP * 0.4)));
    const wide = Math.max(0, (hem?.(x, dz) ?? 0) - own - fill) * (1 - smooth(up / 0.07));
    const k = 1 + (fill + wide) / own;
    pos.setX(i, x * k);
    pos.setZ(i, cz + dz * k);
    // くぼみの壁だったところは横を向いているので、外へ向け直す
    const turn = smooth((fill - 0.0005) / 0.002);
    const n = new THREE.Vector3().fromBufferAttribute(nrm, i);
    n.lerp(new THREE.Vector3(x / own, n.y * 0.5, dz / own), turn).normalize();
    nrm.setXYZ(i, n.x, n.y, n.z);
  }
  // 上の布のほうが太い向き（しわのふくらみなど）は、下の布を、つなぎ目へ近いほど同じ太さまで広げる
  const above = tautRing(sliceAt(upper, upper.groups[2].start, y + 0.001), y, m);
  if (above && hem)
    for (const i of lowVerts) {
      const cz = m.torsoCz(low.getY(i));
      const [x, dz] = [low.getX(i), low.getZ(i) - cz];
      const own = Math.hypot(x, dz);
      const wide = Math.max(0, above(x, dz) - hem(x, dz)) * (1 - smooth((y - low.getY(i)) / 0.12));
      if (own < 1e-6 || wide <= 0) continue;
      low.setX(i, x * (1 + wide / own));
      low.setZ(i, cz + dz * (1 + wide / own));
    }
  // くぼみの中で折り返していた三角形は、平らに伸ばすと裏返って重なる。上に表の布があるので、つぶして消す
  const index = upper.getIndex()!;
  const near = new Set(verts);
  const [a, b, c] = [0, 0, 0].map(() => new THREE.Vector3());
  for (let k = 0; k < upper.groups[2].start; k += 3) {
    const t = [0, 1, 2].map((q) => index.getX(k + q));
    if (!t.every((i) => near.has(i))) continue;
    [a, b, c].forEach((v, q) => v.fromBufferAttribute(pos, t[q]));
    const face = b.clone().sub(a).cross(c.clone().sub(a));
    if (face.x * a.x + face.z * (a.z - m.torsoCz(a.y)) < 0) index.setXYZ(k, t[0], t[0], t[0]);
  }
}

/**
 * 下の布の重ねしろ（高さ y より上）を、上の布の内側へ入れる。腰の後ろは上へ行くほど細いので、
 * 同じ太さのままだと外へはみ出して、小さな段に見える。面の向きは変えない（陰の帯を作らない）
 */
function tuckLap(g: THREE.BufferGeometry, y: number, cz: number) {
  const pos = g.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    const up = pos.getY(i) - y;
    if (up <= 0) continue;
    const [x, dz] = [pos.getX(i), pos.getZ(i) - cz];
    const k = 1 - (1.3 * up) / Math.max(0.03, Math.hypot(x, dz));
    pos.setXYZ(i, x * k, pos.getY(i), cz + dz * k);
  }
}

/**
 * スカートのメッシュを、体型に合わせたあとの丸い筒にそろえる。脚のあいだの頂点は、左右の脚の変形が混ざって
 * 前後が入れかわったり重なったりする（写真の体型で、前が縦に割れて見える）ので、変形の前のならび（向き）のまま、
 * 高さごとの輪郭（凸包）の上に置き直す
 */
function roundSkirt(fit: Fitted): Float32Array {
  const { skirt, skirtAngle, marks: m } = fit;
  const p = skirt.slice();
  const STEP = 0.005;
  const HALF = 0.012;
  const slices = new Map<number, [number, number][]>();
  for (let i = 0; i < p.length; i += 3) {
    const at: [number, number] = [p[i], p[i + 2] - m.torsoCz(p[i + 1])];
    const [lo, hi] = [Math.ceil((p[i + 1] - HALF) / STEP), Math.floor((p[i + 1] + HALF) / STEP)];
    for (let k = lo; k <= hi; k++) {
      const list = slices.get(k);
      if (list) list.push(at);
      else slices.set(k, [at]);
    }
  }
  const hulls = new Map([...slices].map(([k, pts]) => [k, convexHull(pts)]));
  for (let i = 0; i < p.length; i += 3) {
    const hull = hulls.get(Math.round(p[i + 1] / STEP));
    const [ux, uz] = [Math.sin(skirtAngle[i / 3]), Math.cos(skirtAngle[i / 3])];
    const r = hull ? rayToHull(hull, ux, uz) : 0;
    if (r <= 0) continue;
    p[i] = ux * r;
    p[i + 2] = m.torsoCz(p[i + 1]) + uz * r;
  }
  return p;
}

/**
 * スカートを、腰からすそへまっすぐ広げる。写真の体型では、メッシュがふくらはぎの太さを拾って、ひざの下で
 * ふくらむので、腰の輪とすその輪をまっすぐつなぐ。spread は、下がる長さあたり片側で広がってよい上限。
 * 脚（skin）がそれより外に出る向きは、脚が収まるところまで、上から下までまとめて広げる（脚の形を拾わない）
 */
function fallFromHip(p: Float32Array, m: Marks, hemY: number, spread: number, skin: Layers) {
  const near = (y: number) => {
    const pts: [number, number][] = [];
    for (let i = 0; i < p.length; i += 3)
      if (Math.abs(p[i + 1] - y) < 0.02)
        pts.push([p[i], p[i + 2] - m.torsoCz(p[i + 1]) + m.torsoCz(y)]);
    return hemRing(pts, y, m);
  };
  const from = m.hipY;
  const hip = near(from);
  const hem = near(hemY + 0.015);
  if (!hip || !hem) return;
  const N = 72;
  let slopes = Float32Array.from({ length: N }, (_, b) => {
    const a = ((b + 0.5) / N) * Math.PI * 2;
    const [ux, uz] = [Math.sin(a), Math.cos(a)];
    const top = hip(ux, uz);
    let slope = clamp((hem(ux, uz) - top) / (from - hemY), 0, spread);
    for (let y = from - 0.08; y > hemY; y -= 0.01) {
      const leg = skin.outer(ux * 0.1, y, m.torsoCz(y) + uz * 0.1);
      if (leg) slope = Math.max(slope, (leg + 0.007 - top) / (from - y));
    }
    return slope;
  });
  // となりの向きとならす（広いほうに寄せてから）
  const beside = (b: number) => [slopes[(b + N - 1) % N], slopes[b], slopes[(b + 1) % N]];
  for (let pass = 0; pass < 3; pass++) slopes = slopes.map((_, b) => Math.max(...beside(b)));
  for (let pass = 0; pass < 6; pass++)
    slopes = slopes.map((_, b) => beside(b).reduce((u, v) => u + v) / 3);
  for (let i = 0; i < p.length; i += 3) {
    const y = p[i + 1];
    const down = from - y;
    const cz = m.torsoCz(y);
    const [x, dz] = [p[i], p[i + 2] - cz];
    const own = Math.hypot(x, dz);
    if (down <= 0 || own < 1e-6) continue;
    const top = hip(x, dz);
    const f = (Math.atan2(x, dz) / (Math.PI * 2)) * N - 0.5 + N;
    const b = Math.floor(f);
    const slope = lerp(slopes[b % N], slopes[(b + 1) % N], f - b);
    const k = lerp(own, top + slope * down, smooth(down / 0.03)) / own;
    p[i] = x * k;
    p[i + 2] = cz + dz * k;
  }
}

/** スカート（またはコート・ワンピースの下半分）をスカートのメッシュから切り出す */
function skirtPiece(
  ctx: Ctx,
  opts: {
    hemY: number;
    ease: number;
    flare: number;
    swatchBody?: boolean;
    photoRect?: [number, number, number, number];
    fade?: [number, number];
    /** 上半分（upperPiece）の見本の当て方。背中の模様を上下でつなげる */
    plane?: SwatchPlane;
    /** 上に別の布（コート・ワンピースの上半分）が続くときの、つなぎ目の高さと形。上のふちに厚みを付けない */
    join?: { y: number; ring: Ring; folds?: DrapeOpts; photo?: CutSpec['photoFrom'] };
  },
): Piece | undefined {
  const { human, fit, m } = ctx;
  const mesh = human.skirt;
  const pos = roundSkirt(fit);
  const { join } = opts;
  const spec: CutSpec = {
    keep: (i, at) => {
      const y = at[i * 3 + 1];
      return Math.min(y - opts.hemY, join ? join.y + LAP - y : Infinity);
    },
    // つなぎ目では上半分の布と同じ太さにし、下へ行くにつれてスカートの形に（腰に段を作らない）
    drape: (p) => {
      // 体（と下着）が、まっすぐ落とした布から出ないように
      const skin = new Layers(m.torsoCz);
      const { index, parts } = human.tights;
      skin.add(fit.tights, index, (i) => parts[i * 4 + 1] < 0.5);
      fallFromHip(p, m, opts.hemY, 0.09 + opts.flare, skin);
      if (join) {
        // スカートの形の、つなぎ目の高さでの太さ
        const shape = new Layers(m.torsoCz);
        shape.add(p, mesh.index, () => true);
        const hemAt = opts.hemY + 0.015;
        const drop = join.y - hemAt;
        for (let i = 0; i < p.length; i += 3) {
          const down = join.y - p[i + 1];
          const cz = m.torsoCz(p[i + 1]);
          const [x, dz] = [p[i], p[i + 2] - cz];
          const own = Math.hypot(x, dz);
          if (own < 1e-6) continue;
          const ring = join.ring(x, dz);
          const gap = ring - shape.outer(x, join.y, m.torsoCz(join.y) + dz);
          // つなぎ目のすぐ下は同じ太さのままほぼまっすぐ落とし（おしりの下や脚のつけ根の形を拾わない）、
          // そこからすその太さまで、だんだん広がる1本の線でつなぐ（途中で急に広がると、腰の横に角が出る）
          const straight = ring - (down < 0 ? 0.0015 * smooth(-down / LAP) : 0.03 * down);
          const end = shape.outer(x, hemAt, m.torsoCz(hemAt) + dz);
          const wide = Math.max(end + gap * (1 - smooth(drop / 0.3)), ring - 0.08 * drop);
          const t = clamp(down / drop, 0, 1.1);
          const k = smooth((down - 0.04) / 0.16);
          const r = down < 0 ? straight : ring + (wide - ring) * t ** 1.4;
          p[i] = (x / own) * r;
          p[i + 2] = lerp(m.torsoCz(join.y), cz, k) + (dz / own) * r;
        }
      }
      skin.push(p, Array(p.length / 3).keys(), {
        from: join ? join.y : m.hipY,
        gap: join ? 0.007 : 0.003,
      });
      // 左右の太ももに押された前のまん中が、へこまないように
      if (join) {
        const taut = tautRings(
          Array(p.length / 3).keys(),
          (i) => [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]],
          m,
        );
        for (let i = 0; i < p.length; i += 3) {
          const cz = m.torsoCz(p[i + 1]);
          const [x, dz] = [p[i], p[i + 2] - cz];
          const own = Math.hypot(x, dz);
          const k = Math.max(1, (taut(p[i + 1])?.(x, dz) ?? 0) / Math.max(own, 1e-6));
          p[i] = x * k;
          p[i + 2] = cz + dz * k;
        }
      }
    },
    // 下に向かって少し広がる
    ease: (i) => opts.ease + Math.max(0, m.hipY - pos[i * 3 + 1]) * opts.flare,
    // 後ろ半分は生地の見本
    fields: [(i, at) => at[i * 3 + 2] - m.torsoCz(at[i * 3 + 1])],
    classify: ([front]) => ({ g: opts.swatchBody || !front ? 1 : 0, chart: 0 }),
    swatchUv: (i) => [pos[i * 3] / ctx.tile[0], pos[i * 3 + 1] / ctx.tile[1]],
    photoRect: opts.photoRect,
    photoFrom: join?.photo,
    photoFade: opts.fade && sideFade(ctx, 0, opts.fade[0], opts.fade[1]),
    swatchMatch: opts.fade && ctx.match && { ...ctx.match, near: ctx.tile, plane: opts.plane },
    around: opts.fade && { cz: m.torsoCz, from: opts.fade[0] },
    layers: ctx.layers,
    hangFrom: join?.y,
    soft: ctx.cloth && {
      opts: join?.folds ?? {
        spec: ctx.cloth.spec,
        marks: m,
        seed: ctx.cloth.seed + 7,
        kind: 'skirt',
        hemY: opts.hemY,
        flare: opts.flare,
        loose: clamp(opts.ease / 0.016, 0.8, 1.5),
        pleats: ctx.cloth.pleats,
        swing: swingOf(m.hipY, opts.hemY, true),
      },
      // スカートのメッシュは粗いので2回細かくする
      levels: 2,
      skipHem: (_cx, cy) => !!join && cy > join.y - 0.01,
    },
  };
  const geometry = cutPiece(mesh, pos, spec);
  return geometry && { geometry, body: opts.swatchBody ? 'swatch' : 'whole' };
}

/**
 * パンツのすそをブーツの筒の上にかぶせる：筒の高さで、服の点が筒の外側（room）より内にあれば、
 * 脚の中心から外へ出す。押し出しは少しやわらかくして（布が筒の形に沿って角ばらないように）
 */
function overShoes(p: Float32Array, room: ShoeRoom) {
  const SOFT = 0.002;
  for (let i = 0; i < p.length / 3; i++) {
    const r = room(p[i * 3], p[i * 3 + 1], p[i * 3 + 2]);
    if (!r) continue;
    const [cx, cz, need] = r;
    const dx = p[i * 3] - cx;
    const dz = p[i * 3 + 2] - cz;
    const d = Math.hypot(dx, dz);
    if (d < 1e-6) continue;
    const d2 = softMax(d, need, SOFT);
    if (d2 <= d) continue;
    p[i * 3] = cx + (dx * d2) / d;
    p[i * 3 + 2] = cz + (dz * d2) / d;
  }
}

/**
 * 脚の布をまっすぐ落とす：脚の軸のまわりの向きごとに、太もも・ふくらはぎの出っぱりのあいだを直線で渡す
 * （細いひざに沿わせると、ひざの下で急にふくらんで見えるため）。amount は寄せる割合（1 で完全に直線）、
 * hem はすそを足首へすぼめない割合
 */
function fallStraight(
  p: Float32Array,
  verts: number[],
  axis: (y: number) => [number, number],
  legT: (i: number) => number,
  to: number,
  amount: number,
  hem: number,
) {
  const S = 24;
  const T = 32;
  const ANKLE_T = 0.92;
  const polar = (i: number): [number, number, number, number] => {
    const [cx, cz] = axis(p[i * 3 + 1]);
    const dx = p[i * 3] - cx;
    const dz = p[i * 3 + 2] - cz;
    return [(Math.atan2(dz, dx) / (Math.PI * 2) + 0.5) * S, Math.hypot(dx, dz), cx, cz];
  };
  // 向き・高さごとの、いちばん外の距離（足首より下の、足の甲やかかとの出っぱりは数えない）
  let r = new Float32Array(S * T);
  for (const i of verts) {
    if (legT(i) > ANKLE_T) continue;
    const row = Math.floor((legT(i) / to) * T);
    if (row >= T) continue;
    const [f, d] = polar(i);
    const j = row * S + (Math.floor(f) % S);
    r[j] = Math.max(r[j], d);
  }
  // 向きごとに、上から下までの凸包（ふくらんだ側）でおおう
  const cover = new Float32Array(S * T);
  for (let a = 0; a < S; a++) {
    const hull: [number, number][] = [];
    for (let t = 0; t < T; t++) {
      const v = r[t * S + a];
      if (!v) continue;
      while (hull.length > 1) {
        const [t1, v1] = hull[hull.length - 1];
        const [t0, v0] = hull[hull.length - 2];
        if ((v1 - v0) * (t - t0) > (v - v0) * (t1 - t0)) break;
        hull.pop();
      }
      hull.push([t, v]);
    }
    for (let k = 0; k + 1 < hull.length; k++) {
      const [t0, v0] = hull[k];
      const [t1, v1] = hull[k + 1];
      for (let t = t0; t <= t1; t++) cover[t * S + a] = lerp(v0, v1, (t - t0) / (t1 - t0));
    }
    const [first, last] = [hull[0], hull[hull.length - 1]];
    for (let t = 0; t < T; t++)
      if (first && !cover[t * S + a]) cover[t * S + a] = t < first[0] ? first[1] : last[1];
    // すそを足首へすぼめない分：太ももの下からふくらはぎの出っぱりを通る直線
    // （ふくらはぎが太ももより出ていれば、そこから先は同じ太さ）へ、hem だけ寄せる
    if (hem > 0 && hull.length) {
      const T0 = Math.round(T * 0.2);
      const r0 = cover[T0 * S + a];
      let [slope, end] = [-Infinity, T];
      for (let t = Math.round(T * 0.45); t < T; t++) {
        const k = (r[t * S + a] - r0) / (t - T0);
        if (r[t * S + a] && k > slope) [slope, end] = [k, k > 0 ? t : T];
      }
      for (let t = T0; t < T; t++) {
        const line = r0 + slope * (Math.min(t, end) - T0);
        cover[t * S + a] += Math.max(0, line - cover[t * S + a]) * hem;
      }
    }
  }
  // となりの向きまで広げてから（すねの角が出て、点々とへこんで見えないように）、
  // となりの向き・高さとならす（向きごとの筋を作らない）
  r = cover.map((v, k) => {
    const [row, a] = [k - (k % S), k % S];
    return Math.max(v, cover[row + ((a + 1) % S)], cover[row + ((a + S - 1) % S)]);
  });
  for (let pass = 0; pass < 3; pass++) {
    const next = new Float32Array(S * T);
    for (let t = 0; t < T; t++)
      for (let a = 0; a < S; a++) {
        const at = (u: number, b: number) => r[clamp(u, 0, T - 1) * S + ((b + S) % S)];
        next[t * S + a] =
          (at(t, a) * 4 + at(t, a - 1) + at(t, a + 1) + at(t - 1, a) + at(t + 1, a)) / 8;
      }
    r = next;
  }
  for (const i of verts) {
    const [f, d, cx, cz] = polar(i);
    if (d < 1e-6) continue;
    const t = legT(i);
    const u = clamp((t / to) * T - 0.5, 0, T - 1);
    const u0 = Math.min(T - 2, Math.floor(u));
    const g = f - 0.5 + S;
    const a0 = Math.floor(g);
    const row = (q: number) => lerp(r[q * S + (a0 % S)], r[q * S + ((a0 + 1) % S)], g - a0);
    const want = lerp(row(u0), row(u0 + 1), u - u0);
    // 股のすぐ下は体に沿ったまま（腰の布となめらかにつなぐ）
    // 足首から下は、足の甲に沿わせず、筒のまま下ろす
    const foot = smooth((t - ANKLE_T) / 0.03);
    const tube = lerp(Math.max(d, want), want, foot);
    const k = lerp(d, tube, Math.max(amount * smooth((t - 0.02) / 0.14), foot)) / d;
    p[i * 3] = cx + (p[i * 3] - cx) * k;
    p[i * 3 + 2] = cz + (p[i * 3 + 2] - cz) * k;
  }
}

/** パンツ（腰から脚）をタイツから切り出す */
function pantsPiece(
  ctx: Ctx,
  opts: {
    to: number;
    ease: (t: number) => number;
    drape: number;
    room?: ShoeRoom;
    width: 'slim' | 'regular' | 'wide';
  },
): Piece | undefined {
  const { human, fit, m } = ctx;
  const mesh = human.tights;
  const pos = fit.tights;
  const aux = fit.aux.tights;
  const legAxis = (s: 0 | 1) => {
    const hip = m.hip[s];
    const ankle = m.foot[s].ankle;
    return (y: number): [number, number] => {
      const t = clamp((hip[1] - y) / Math.max(1e-3, hip[1] - ankle[1]), 0, 1);
      return [lerp(hip[0], ankle[0], t), lerp(hip[2], ankle[2], t)];
    };
  };
  const legT = (i: number) => aux.legT[i];
  const spec: CutSpec = {
    keep: (i) => {
      if (mesh.parts[i * 4 + 1] >= 0.5 || aux.armK[i] >= 0.05) return -1;
      const y = pos[i * 3 + 1];
      const t = legT(i);
      let c = m.waistY - y;
      if (t > -8) c = Math.min(c, opts.to - t);
      return c;
    },
    ease: (i) => opts.ease(clamp(legT(i), 0, 1)),
    // 左右の脚で別に測る（まん中の前と後ろが、本物のパンツと同じく縫い目になる）
    fields: [(i) => pos[i * 3]],
    classify: ([left]) => ({ g: 1, chart: left ? 1 : 0 }),
    swatchUv: (i, _g, chart) => {
      const t = clamp(legT(i), 0, 1);
      const y = pos[i * 3 + 1];
      const [cx, cz] = legAxis(chart as 0 | 1)(y);
      const a0 = Math.atan2(pos[i * 3 + 2] - cz, pos[i * 3] - cx) / (Math.PI * 2) + 0.5;
      // まわりの縫い目は脚の内側（右脚は角度 0.5、左脚は 0）
      const a = (((a0 - (chart === 0 ? 0.5 : 0)) % 1) + 1) % 1;
      // 脚のまわり（太ももは太く、足首は細い）と、股からの長さ
      const around = lerp(0.3, 0.2, t);
      const [tx, ty] = ctx.tile;
      return [(a * around) / tx, (m.crotchY - y) / ty, around / tx];
    },
    drape: (p) => {
      if (opts.drape > 0)
        for (const s of [0, 1] as const) {
          const verts: number[] = [];
          for (let i = 0; i < mesh.parts.length / 4; i++) {
            if (mesh.parts[i * 4 + 2] >= 0.5 && legT(i) >= 0.08 && (pos[i * 3] < 0 ? 0 : 1) === s)
              verts.push(i);
          }
          drapeAround(p, verts, legAxis(s), lerp(m.crotchY, m.ankleY, 0.2), opts.drape, 0.002);
        }
      for (const s of [0, 1] as const) {
        const verts: number[] = [];
        for (let i = 0; i < mesh.parts.length / 4; i++)
          if (mesh.parts[i * 4 + 2] >= 0.5 && legT(i) >= 0.02 && (pos[i * 3] < 0 ? 0 : 1) === s)
            verts.push(i);
        // 足の甲は上を向いた面なので、ゆとりで持ち上げない（すそで布が折れ重なって、ぎざぎざになる）
        for (const i of verts)
          p[i * 3 + 1] = lerp(p[i * 3 + 1], pos[i * 3 + 1], smooth((legT(i) - 0.85) / 0.07));
        // 細いパンツは脚の形にいくらか沿う。太いパンツのすそは、ふくらはぎと同じ太さのまま
        const [amount, hem] = { slim: [0.8, 0], regular: [1, 0.25], wide: [1, 1] }[opts.width];
        fallStraight(p, verts, legAxis(s), legT, opts.to, amount, hem);
        // まん中を越えて、反対の脚に入らないように
        const side = s === 0 ? -1 : 1;
        for (const i of verts) if (p[i * 3] * side < 0.001) p[i * 3] = 0.001 * side;
      }
      if (opts.room) overShoes(p, opts.room);
    },
    layers: ctx.layers,
    torso: (i) => mesh.parts[i * 4 + 1] < 0.5,
    soft: ctx.cloth && {
      opts: {
        spec: ctx.cloth.spec,
        marks: m,
        seed: ctx.cloth.seed,
        kind: 'pants',
        hemY: m.ankleY,
        legTo: opts.to,
        width: opts.width,
        centerCrease:
          ctx.cloth.spec.weave === 'fineTwill' &&
          ctx.cloth.spec.stiff >= 0.55 &&
          ctx.cloth.spec.roughness < 0.8,
        swing: {
          ...swingOf(
            (m.crotchY + m.ankleY) / 2,
            m.crotchY - opts.to * (m.crotchY - m.ankleY),
            false,
          ),
          gain: opts.width === 'wide' ? 1 : opts.width === 'regular' ? 0.6 : 0.3,
        },
      },
    },
  };
  const geometry = cutPiece(mesh, pos, spec);
  return geometry && { geometry, body: 'swatch' };
}

/** 下着がわりの薄い一枚（体の3Dだけを見るときや、服が足りないとき用） */
export function underwear(human: Human, fit: Fitted): THREE.BufferGeometry | undefined {
  const m = fit.marks;
  const mesh = human.tights;
  const pos = fit.tights;
  const aux = fit.aux.tights;
  const spec: CutSpec = {
    keep: (i) => {
      if (mesh.parts[i * 4 + 1] >= 0.5) return -1;
      const y = pos[i * 3 + 1];
      let c = Math.min(m.shoulderY - 0.045 - y, y - (m.crotchY - 0.0));
      const t = aux.legT[i];
      if (t > -8) c = Math.min(c, 0.2 - t);
      if (aux.armK[i] >= 0) c = Math.min(c, 0.03 - aux.armK[i]);
      return c;
    },
    ease: () => 0.0025,
    classify: () => ({ g: 1, chart: 0 }),
    swatchUv: () => [0, 0],
  };
  return cutPiece(mesh, pos, spec);
}

/** 服1着ぶんのメッシュ（靴以外）。重ね着の順に呼ぶ */
export function garmentPieces(
  human: Human,
  fit: Fitted,
  shape: LookShape,
  photo: {
    bodyU?: [number, number];
    tile?: [number, number];
    sleeveTile?: [number, number];
    swatchMatch?: SwatchMatch;
    /** はいているブーツの筒の外側（パンツのすそをかぶせる） */
    shoeRoom?: ShoeRoom;
    /** 写真の服のすその広がり（すその幅 ÷ 基準の幅）。ワンピースの広がりに使う */
    hemRatio?: number;
    /** 写真の横方向のうち、服のすそが写っている範囲（コート・ワンピースの下半分に貼る） */
    hemU?: [number, number];
  } = {},
  layers?: Layers,
  cloth?: GarmentCloth,
): Piece[] {
  const m = fit.marks;
  // 生地の見本の大きさ：写真の中で見本が基準の幅（胴の幅、ボトムスは腰の幅）の何倍かを、3Dの同じ幅に掛ける
  const lower = shape.kind === 'pants' || shape.kind === 'skirt';
  const ref = lower ? m.torsoWidth(m.hipY) : m.torsoWidth(m.chestY);
  const toTile = (f: [number, number] | undefined): [number, number] => {
    const [fx, fy] = f ?? [0.3, 0.3];
    const tx = clamp(fx * ref, 0.03, 0.2);
    return [tx, clamp((tx * fy) / Math.max(1e-6, fx), 0.02, 0.3)];
  };
  // 写真の横方向のうち胴に当たる範囲（袖を除いたところ）。写真がなければ全体
  const [bu0, bu1] = photo.bodyU ?? [0, 1];
  // ハンガーにかけた写真は袖が胴の脇に垂れて写り、胴の範囲が服の幅いっぱいに見つかる。
  // 長袖の服でそうなっていたら、写真の左右のはし（袖が写っているところ）は生地の見本にする
  const longSleeves =
    shape.kind === 'outer'
      ? shape.sleeve !== 'none'
      : (shape.kind === 'top' || shape.kind === 'dress') && shape.sleeve === 'long';
  const ctx: Ctx = {
    human,
    fit,
    m,
    tile: toTile(photo.tile),
    sleeveTile: toTile(photo.sleeveTile ?? photo.tile),
    layers,
    match: photo.swatchMatch,
    sleeveBand: longSleeves && photo.bodyU ? 0.24 * smooth((bu1 - bu0 - 0.72) / 0.14) : 0,
    cloth,
  };
  const sleeveLen = (s: 'none' | 'short' | 'long') =>
    s === 'none' ? 0.04 : s === 'short' ? 0.3 : 0.96;
  /** 長袖の袖口での、腕とのすき間。上着は、中の服の袖口（しわもふくむ）が入る太さ */
  const CUFF = { inner: 0.006, outer: 0.014 };
  /** 写真から見本へ切り替える向きの範囲。上着は写真のはしに影や厚みが写りやすいので、早めに切り替える */
  const TOP_FADE: [number, number] = [0.68, 0.95];
  const OUTER_FADE: [number, number] = [0.6, 0.94];
  /**
   * 上半身の服を作る。腰より下まである服は、体（タイツ）から切り出すと、股やおしりの下の面まで外へ出て重なり、
   * すそがぎざぎざになる。そこで腰で切り、下は筒の形（スカートのメッシュ）につなぐ。
   * flare は下の布の広がり、hemU は写真ですそが写っている横の範囲（省略は胴の範囲のまま）
   */
  const upperBody = (
    up: Omit<Parameters<typeof upperPiece>[1], 'cutY' | 'photoRect'>,
    low: { flare: number; hemU?: [number, number] } = { flare: 0 },
  ): Piece[] => {
    const cutY = m.crotchY + 0.1;
    if (up.hemY > cutY - 0.01) return upperPiece(ctx, { ...up, photoRect: [bu0, 0, bu1, 1] });
    const v = (cutY - up.hemY) / (m.neckY - up.hemY);
    const [h0, h1] = low.hemU ?? [bu0, bu1];
    const make = (): Piece[] => {
      const upper = upperPiece(ctx, { ...up, cutY, photoRect: [bu0, v, bu1, 1] });
      if (!upper.length) return [];
      const { rim, photoX, swatchPlane } = upper[0].geometry.userData;
      const ring = tautRing(rim, cutY, m);
      const lower =
        ring &&
        skirtPiece(ctx, {
          hemY: up.hemY,
          ease: up.ease + 0.002,
          flare: low.flare,
          // つなぎ目の高さで v になるように、重ねる分だけ上まで
          photoRect: [h0, 0, h1, (v * (cutY + LAP - up.hemY)) / (cutY - up.hemY)],
          fade: up.fade,
          plane: swatchPlane,
          join: {
            y: cutY,
            ring,
            folds: cloth && {
              ...upperFolds(ctx, cloth, up),
              tail: { from: cutY, flare: low.flare },
            },
            photo: { x: photoX, u: [bu0, bu1], y: cutY, hem: low.hemU && up.hemY },
          },
        });
      if (!lower) return upper;
      fillToHem(upper[0].geometry, lower.geometry, cutY, m);
      matchNormals([upper[0].geometry, lower.geometry], cutY, m.torsoCz(cutY));
      tuckLap(lower.geometry, cutY, m.torsoCz(cutY));
      return [...upper, lower];
    };
    return layers ? layers.together(make) : make();
  };
  switch (shape.kind) {
    case 'top': {
      const hemY =
        shape.hem === 'short'
          ? m.waistY
          : shape.hem === 'long'
            ? m.crotchY - 0.07
            : m.crotchY + 0.015;
      const neck = shape.neck ?? 'crew';
      return upperBody({
        hemY,
        sleeve: sleeveLen(shape.sleeve),
        // 体とのすき間。たいていの服は体より 1.5cm ほど大きく、厚手のニット・スウェットはさらにゆったり
        ease: 0.016 + (ctx.cloth ? clamp(ctx.cloth.spec.thick - 0.002, 0, 0.003) * 2 : 0),
        cuff: CUFF.inner,
        neck,
        neckline: NECKLINE.top[neck] ?? NECKLINE.top.default,
        drape: true,
        fade: TOP_FADE,
      });
    }
    case 'outer': {
      const ease = shape.puffy ? 0.031 : 0.026;
      // ベストは袖なし（袖ぐりまで）
      const sleeve = shape.sleeve === 'none' ? sleeveLen('none') : 1;
      const neck = shape.neck ?? 'stand';
      const neckline = NECKLINE.outer[neck] ?? NECKLINE.outer.default;
      const long = shape.length !== 'short';
      return upperBody(
        {
          hemY: m.crotchY - (shape.length === 'long' ? 0.3 : long ? 0.17 : 0.01),
          sleeve,
          ease,
          cuff: CUFF.outer,
          neck,
          neckline,
          puffy: shape.puffy,
          drape: true,
          fade: OUTER_FADE,
        },
        long ? { flare: 0.02, hemU: photo.hemU } : undefined,
      );
    }
    case 'dress': {
      const hemY = shape.length === 'long' ? m.crotchY - 0.36 : m.crotchY - 0.2;
      const neck = shape.neck ?? 'plain';
      return upperBody(
        {
          hemY,
          sleeve: sleeveLen(shape.sleeve),
          ease: 0.013,
          cuff: CUFF.inner,
          neck,
          neckline: NECKLINE.dress[neck] ?? NECKLINE.dress.default,
          drape: true,
          fade: TOP_FADE,
        },
        {
          // 写真ですそが広がっている（Aライン）ほど広げる。胴の 1.3 倍で今までどおり
          flare: photo.hemRatio ? clamp(0.08 + (photo.hemRatio - 1.3) * 0.2, 0.04, 0.2) : 0.08,
          hemU: photo.hemU,
        },
      );
    }
    case 'skirt': {
      const hemY =
        shape.length === 'mini'
          ? m.crotchY - 0.08
          : shape.length === 'knee'
            ? m.crotchY - 0.22
            : m.crotchY - 0.4;
      const piece = skirtPiece(ctx, { hemY, ease: 0.01, flare: 0.08, fade: TOP_FADE });
      return piece ? [piece] : [];
    }
    case 'pants': {
      const to = shape.length === 'short' ? 0.28 : 0.985;
      const base =
        shape.width === 'wide'
          ? (t: number) => 0.014 + t * 0.014
          : shape.width === 'slim'
            ? () => 0.006
            : (t: number) => 0.011 - t * 0.005;
      // 長いパンツは、すそを少し広げて靴の履き口にかぶせる（靴の上に布が乗るように）
      const ease =
        to > 0.9
          ? (t: number) => {
              const u = clamp((t - 0.9) / (to - 0.9), 0, 1);
              return base(t) + 0.007 * u * u * (3 - 2 * u);
            }
          : base;
      const piece = pantsPiece(ctx, {
        to,
        ease,
        // すそが太ももからどれだけ細くなるか（ふつうの太さは、すそに向かって少し細くなる）
        drape: shape.width === 'wide' ? 0.97 : shape.width === 'regular' ? 0.35 : 0,
        room: to > 0.9 ? photo.shoeRoom : undefined,
        width: shape.width,
      });
      return piece ? [piece] : [];
    }
    case 'shoes':
      return [];
  }
}
