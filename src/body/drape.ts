// 服をやわらかく見せる：切り出した服の面を細かくして、しわ・ひだを付け、すそ・袖口に布の厚みを付ける。
//   - 胴：胸や肩甲骨から下へ垂れるたてのひだ（すそに近いほど深い）
//   - 袖：長袖は手首の上にたまる輪のしわ（斜めに傾き、1周しないものもある）と、ひじの内側のしわ。半袖は袖口へ垂れるひだ
//   - パンツ：すそにたまるしわ（クッション）、ひざの裏のしわ、たてに垂れるひだ。スラックスは前の折り目
//   - スカート・ワンピースのすそ・コートのすそ：下へ広がるひだ。プリーツは細かい山折り
//   - ダウン：横の筋のあいだがふくらむ
//   - ニット・スウェット：すそと袖口のリブ（少しすぼまり、その上がふくらむ）
// しわの数・幅・深さ・山のとがり方は素材（fabric.ts）の硬さと深さで変える。形は服ごとの乱数で毎回同じになる。
import type { FabricSpec } from './fabric';
import type { Marks, V3 } from './human';

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (t: number) => {
  const u = clamp(t, 0, 1);
  return u * u * (3 - 2 * u);
};
const TAU = Math.PI * 2;
/** 角度の差を -π〜π に */
const wrap = (a: number) => a - TAU * Math.round(a / TAU);

/** 頂点ごとの値の補間のしかた：lerp は両はしの間、first は1つめのはしのまま（もとの頂点の番号など） */
export interface ClothAttr {
  name: string;
  size: number;
  data: number[];
  mode?: 'lerp' | 'first';
}

/** 切り出した服の面（材質グループごとの三角形） */
export interface ClothMesh {
  pos: number[];
  nrm: number[];
  attrs: ClothAttr[];
  groups: number[][];
}

/**
 * 面を4つに分けて細かくする。新しい点は辺の中点を、両はしの法線に沿って少しふくらませた位置に置く
 * （角ばったところが丸くなる。同じ位置の頂点どうしは同じ点になるので、材質の境目にすき間はできない）
 */
export function subdivide(m: ClothMesh): ClothMesh {
  const n0 = m.pos.length / 3;
  const pos = m.pos.slice();
  const nrm = m.nrm.slice();
  const attrs = m.attrs.map((a) => ({ ...a, data: a.data.slice() }));
  const mid = new Map<number, number>();
  const midpoint = (a: number, b: number): number => {
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    const key = lo * n0 + hi;
    let v = mid.get(key);
    if (v !== undefined) return v;
    v = pos.length / 3;
    mid.set(key, v);
    let wa = 0;
    let wb = 0;
    for (let k = 0; k < 3; k++) {
      const d = m.pos[hi * 3 + k] - m.pos[lo * 3 + k];
      wa += d * m.nrm[lo * 3 + k];
      wb -= d * m.nrm[hi * 3 + k];
    }
    let l = 0;
    for (let k = 0; k < 3; k++) {
      pos.push(
        (m.pos[lo * 3 + k] + m.pos[hi * 3 + k]) / 2 -
          (wa * m.nrm[lo * 3 + k] + wb * m.nrm[hi * 3 + k]) / 8,
      );
      const q = m.nrm[lo * 3 + k] + m.nrm[hi * 3 + k];
      nrm.push(q);
      l += q * q;
    }
    l = Math.sqrt(l) || 1;
    for (let k = 1; k <= 3; k++) nrm[nrm.length - k] /= l;
    for (const at of attrs) {
      const s = at.size;
      for (let k = 0; k < s; k++)
        at.data.push(
          at.mode === 'first'
            ? at.data[a * s + k]
            : (at.data[lo * s + k] + at.data[hi * s + k]) / 2,
        );
    }
    return v;
  };
  const groups = m.groups.map((tri) => {
    const out: number[] = [];
    for (let f = 0; f < tri.length; f += 3) {
      const [a, b, c] = [tri[f], tri[f + 1], tri[f + 2]];
      const ab = midpoint(a, b);
      const bc = midpoint(b, c);
      const ca = midpoint(c, a);
      out.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca);
    }
    return out;
  });
  return { pos, nrm, attrs, groups };
}

/** 同じ位置の頂点に同じ番号（材質の境目で分かれた頂点をまとめる） */
function weldIds(pos: ArrayLike<number>): { id: Int32Array; count: number } {
  const n = pos.length / 3;
  const map = new Map<number, number>();
  const id = new Int32Array(n);
  // 座標を 1/50000（0.03mm ほど）ごとの整数にして、3つを1つの数にまとめる（-1〜1.6 の範囲で 17 ビットずつ）
  const Q = 5e4;
  const B = 131072;
  const q = (v: number) => Math.min(B - 1, Math.max(0, Math.round((v + 1) * Q)));
  for (let i = 0; i < n; i++) {
    const key = (q(pos[i * 3]) * B + q(pos[i * 3 + 1])) * B + q(pos[i * 3 + 2]);
    let w = map.get(key);
    if (w === undefined) {
      w = map.size;
      map.set(key, w);
    }
    id[i] = w;
  }
  return { id, count: map.size };
}

/** 面の向きから法線を作り直す（同じ位置の頂点は同じ法線） */
export function weldedNormals(
  pos: ArrayLike<number>,
  groups: number[][],
  count = pos.length / 3,
): Float32Array {
  const { id, count: W } = weldIds(
    count * 3 === pos.length ? pos : Array.prototype.slice.call(pos, 0, count * 3),
  );
  const acc = new Float64Array(W * 3);
  for (const tri of groups)
    for (let f = 0; f < tri.length; f += 3) {
      const a = tri[f];
      const b = tri[f + 1];
      const c = tri[f + 2];
      if (a >= count || b >= count || c >= count) continue;
      const e1x = pos[b * 3] - pos[a * 3];
      const e1y = pos[b * 3 + 1] - pos[a * 3 + 1];
      const e1z = pos[b * 3 + 2] - pos[a * 3 + 2];
      const e2x = pos[c * 3] - pos[a * 3];
      const e2y = pos[c * 3 + 1] - pos[a * 3 + 1];
      const e2z = pos[c * 3 + 2] - pos[a * 3 + 2];
      const nx = e1y * e2z - e1z * e2y;
      const ny = e1z * e2x - e1x * e2z;
      const nz = e1x * e2y - e1y * e2x;
      for (const v of [id[a], id[b], id[c]]) {
        acc[v * 3] += nx;
        acc[v * 3 + 1] += ny;
        acc[v * 3 + 2] += nz;
      }
    }
  const out = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const w = id[i];
    const l = Math.hypot(acc[w * 3], acc[w * 3 + 1], acc[w * 3 + 2]) || 1;
    for (let k = 0; k < 3; k++) out[i * 3 + k] = acc[w * 3 + k] / l;
  }
  return out;
}

/** 決まった種から同じ並びの乱数（0〜1） */
export function random(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 文字列から乱数の種（服の id から、服ごとに同じしわにする） */
export function seedOf(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

export interface DrapeOpts {
  spec: FabricSpec;
  marks: Marks;
  seed: number;
  /** 上半身の服（トップス・アウター・ワンピースの上）、スカート（とコート・ワンピースの下）、パンツ */
  kind: 'upper' | 'skirt' | 'pants';
  /** すその高さ */
  hemY: number;
  /** 袖の長さ（armK の上限。0.04 袖なし・0.3 半袖・0.96 長袖） */
  sleeve?: number;
  /** パンツの長さ（股 0〜足首 1） */
  legTo?: number;
  width?: 'slim' | 'regular' | 'wide';
  /** 下へ広がる具合（スカート） */
  flare?: number;
  /** ゆとりの大きい服（アウター）。ひだを大きく */
  loose?: number;
  pleats?: boolean;
  quilt?: boolean;
  /** 前の折り目（スラックス） */
  centerCrease?: boolean;
  /** すそのリブ（ニット・スウェットのトップス） */
  hemRib?: boolean;
  /** 下に着た服の上にかぶさるすそ（すぼめない） */
  hemOver?: boolean;
  /** 袖口のリブ */
  cuffRib?: boolean;
  /** 袖のしわの外への量の上限（上に重ねるアウターの袖から、中の服の袖が出ないように） */
  armCap?: number;
  /** 上半身の服の、腰から下に続く布（コート・ワンピースなど）：始まる高さと広がり具合。下へ広がるひだを足す */
  tail?: { from: number; flare: number };
  /**
   * 動かしたときの揺れ（sway.ts）の重み。top から服全体のすそ hem に向かって大きくなる。
   * twist は胴のまわりのひねれと広がり（スカート・コート・ワンピース・トップスの胴）、
   * パンツは脚のまわりでひねると脚に入るので、すその波打ちだけ
   */
  swing?: { top: number; hem: number; gain: number; twist: boolean };
}

/** 輪のしわ（腕や脚のまわり）：長さ c のところを、まわりの角度で少し傾けて1周（または一部）する山 */
interface Ring {
  c: number;
  tilt: number;
  tiltAt: number;
  w: number;
  amp: number;
  /** 山がまわりのどこに出るか（at を中心に、cover が小さいほど狭い） */
  at: number;
  cover: number;
}

/** 垂れるひだ：まわりの角度 a から、高さ y0 より下へ（下ほど深く・広く） */
interface Hang {
  a: number;
  y0: number;
  /** 深さが最大になるまでの長さ */
  grow: number;
  w: number;
  spread: number;
  amp: number;
  drift: number;
  /** ひだが終わる高さ（なければすそまで） */
  y1?: number;
}

/** 山の断面：やわらかい布はなだらか、硬い布はとがる */
function profile(x: number, stiff: number): number {
  const u = Math.abs(x);
  if (u >= 2.2) return 0;
  const soft = Math.exp(-u * u);
  // 山のてっぺんは少し丸める（とがらせると、光の当たり方がそこで切れて、たての境目に見える）
  const sharp = Math.max(0, 1 - (Math.hypot(u, 0.35) - 0.35) / 1.29) ** 1.6;
  return lerp(soft, sharp, stiff);
}

function ringValue(r: Ring, s: number, ang: number, stiff: number): number {
  const sc = r.c + r.tilt * Math.cos(ang - r.tiltAt);
  const p = profile((s - sc) / r.w, stiff);
  if (p <= 0) return 0;
  const around = (0.5 + 0.5 * Math.cos(wrap(ang - r.at))) ** r.cover;
  return r.amp * p * around;
}

function hangValue(h: Hang, ang: number, y: number, radius: number, stiff: number): number {
  if (y > h.y0) return 0;
  const down = h.y0 - y;
  let env = smooth(down / h.grow);
  if (h.y1 !== undefined) env *= smooth((y - h.y1) / 0.03);
  if (env <= 0) return 0;
  const a = h.a + h.drift * down;
  const s = wrap(ang - a) * radius;
  return h.amp * env * profile(s / (h.w + down * h.spread), stiff);
}

/** 腕の軸のまわりの位置：肩からの長さ・まわりの角度（0 が前、内側＝体のほうが正の向き）・腕の長さに対する割合 */
function armCoord(m: Marks, p: V3): { k: number; s: number; ang: number } {
  const side = p[0] < 0 ? 0 : 1;
  const ax = m.armAxis[side];
  const { k, off } = ax.locate(p);
  const d = ax.dir(clamp(k, 0, 1));
  // 前の向き（z）を腕の軸に直角にしたもの
  let fx = -d[2] * d[0];
  let fy = -d[2] * d[1];
  let fz = 1 - d[2] * d[2];
  const fl = Math.hypot(fx, fy, fz) || 1;
  fx /= fl;
  fy /= fl;
  fz /= fl;
  // 横の向き（d × f）。体の内側が正になるように左右でそろえる
  let sx = d[1] * fz - d[2] * fy;
  let sy = d[2] * fx - d[0] * fz;
  let sz = d[0] * fy - d[1] * fx;
  const inward = side === 0 ? 1 : -1;
  if (sx * inward < 0) {
    sx = -sx;
    sy = -sy;
    sz = -sz;
  }
  const ang = Math.atan2(
    off[0] * sx + off[1] * sy + off[2] * sz,
    off[0] * fx + off[1] * fy + off[2] * fz,
  );
  return { k, s: k * (ax.l1 + ax.l2), ang };
}

/** 脚の軸のまわりの位置：股からの割合 t・長さ・まわりの角度（0 が前、外側が正）・軸からの距離 */
function legCoord(m: Marks, p: V3): { t: number; s: number; ang: number; r: number } {
  const side = p[0] < 0 ? 0 : 1;
  const hip = m.hip[side];
  const ankle = m.foot[side].ankle;
  const u = clamp((hip[1] - p[1]) / Math.max(1e-3, hip[1] - ankle[1]), 0, 1);
  const cx = lerp(hip[0], ankle[0], u);
  const cz = lerp(hip[2], ankle[2], u);
  const out = side === 0 ? -1 : 1;
  const dx = (p[0] - cx) * out;
  const dz = p[2] - cz;
  const t = (m.crotchY - p[1]) / Math.max(1e-3, m.crotchY - m.ankleY);
  return { t, s: m.crotchY - p[1], ang: Math.atan2(dx, dz), r: Math.hypot(dx, dz) };
}

/** 服をやわらかく見せる形の変化（しわ・ひだ）を作る。頂点ごとの外への量を返す関数 */
function foldField(o: DrapeOpts): {
  at: (p: V3, armW: number, legW: number) => { d: number; rib: number };
} {
  const { spec, marks: m } = o;
  const rnd = random(o.seed);
  const R = (a: number, b: number) => lerp(a, b, rnd());
  const A = spec.fold * (o.loose ?? 1) * FOLD_GAIN;
  // 輪のしわ（手首・足首・ひじ・ひざ）は、ゆとりの大きい服でも深くしない（太い管を重ねたように見えるため）
  const AR = spec.fold * FOLD_GAIN * 0.75;
  const stiff = spec.stiff;
  const armLen = m.armAxis[0].l1 + m.armAxis[0].l2;

  // ---- 胴（上半身の服）：たてに垂れるひだ ----
  const torso: Hang[] = [];
  if (o.kind === 'upper') {
    // 本数は少なめで、幅の広いゆるやかなひだ（細いひだが並ぶと、カーテンや段ボールのように硬く見える）
    const n = Math.round(lerp(9, 6, stiff));
    for (let i = 0; i < n; i++) {
      const a = ((i + R(-0.3, 0.3)) / n) * TAU - Math.PI;
      // 横（脇）は脇の下から、前は胸の下から、後ろは肩甲骨の下から
      const sideness = Math.abs(Math.sin(a));
      const front = Math.cos(a) > 0;
      const y0 = lerp(
        front ? m.chestY - R(0.02, 0.09) : m.chestY - R(0, 0.07),
        m.chestY + 0.01,
        sideness * sideness,
      );
      torso.push({
        a,
        y0,
        grow: R(0.12, 0.22),
        w: lerp(0.013, 0.018, stiff) * R(0.75, 1.25),
        spread: 0.06,
        amp: A * R(0.5, 1.1) * (front ? 0.85 : 1),
        drift: R(-0.8, 0.8),
      });
    }
  }

  // ---- 袖 ----
  const sleeveRings: Ring[] = [];
  const sleeveHang: Hang[] = [];
  const sleeve = o.sleeve ?? 0;
  if (o.kind === 'upper' && sleeve > 0.6) {
    // 手首の上にたまる輪のしわ
    const end = sleeve * armLen;
    const lam = lerp(0.013, 0.022, stiff);
    const span = lerp(0.07, 0.1, stiff);
    for (let s = end - 0.012; s > end - span; s -= lam * R(0.8, 1.2)) {
      const env = smooth((s - (end - span - 0.01)) / (span * 0.7));
      sleeveRings.push({
        c: s,
        tilt: R(0.004, 0.01),
        tiltAt: R(0, TAU),
        w: lam * lerp(0.26, 0.34, stiff),
        amp: AR * R(0.45, 0.9) * env,
        at: R(-Math.PI, Math.PI),
        cover: R(0.8, 2.5),
      });
    }
    // ひじの内側のしわ
    for (let j = 0; j < 3; j++)
      sleeveRings.push({
        c: armLen * R(0.44, 0.56),
        tilt: R(0.002, 0.006),
        tiltAt: R(0, TAU),
        w: lerp(0.006, 0.009, stiff),
        amp: AR * R(0.3, 0.55),
        at: Math.PI / 2 + R(-0.5, 0.5),
        cover: R(2, 4),
      });
  } else if (o.kind === 'upper' && sleeve > 0.12) {
    // 半袖：袖口へ垂れるひだ（腕の長さの向きに）
    for (let i = 0; i < 4; i++)
      sleeveHang.push({
        a: ((i + R(-0.3, 0.3)) / 4) * TAU,
        y0: -armLen * R(0.06, 0.14),
        grow: armLen * 0.12,
        w: 0.007,
        spread: 0.03,
        amp: A * R(0.3, 0.6),
        drift: R(-1, 1),
      });
  }

  // ---- パンツ ----
  const legRings: Ring[] = [];
  const legHang: Hang[] = [];
  let legLen = 0;
  if (o.kind === 'pants') {
    const to = o.legTo ?? 1;
    legLen = m.crotchY - m.ankleY;
    const wide = o.width === 'wide' ? 1 : o.width === 'regular' ? 0.5 : 0;
    if (to > 0.9) {
      // すそにたまるしわ（クッション）。細いパンツほど多く、前に出る
      const end = to * legLen;
      const lam = lerp(0.014, 0.024, stiff);
      // 足首から 10cm くらい（太いパンツはたまりにくい）
      const span = lerp(0.065, 0.045, wide);
      for (let s = end - 0.012; s > end - span; s -= lam * R(0.8, 1.25)) {
        const env = smooth((s - (end - span - 0.01)) / (span * 0.7));
        legRings.push({
          c: s,
          tilt: R(0.006, 0.014),
          tiltAt: R(0, TAU),
          w: lam * lerp(0.26, 0.36, stiff),
          amp: AR * R(0.4, 0.8) * env * lerp(1, 0.55, wide),
          at: R(-1.2, 1.2),
          cover: R(0.8, 2.5),
        });
      }
    }
    // ひざの裏のしわ
    for (let j = 0; j < 3; j++)
      legRings.push({
        c: legLen * R(0.42, 0.56),
        tilt: R(0.002, 0.008),
        tiltAt: R(0, TAU),
        w: lerp(0.006, 0.01, stiff),
        amp: AR * R(0.2, 0.45) * lerp(1, 0.5, wide),
        at: Math.PI + R(-0.4, 0.4),
        cover: R(1.5, 3.5),
      });
    // たてに垂れるひだ
    const nh = Math.round(lerp(2, 6, wide));
    for (let i = 0; i < nh; i++)
      legHang.push({
        a: ((i + R(-0.3, 0.3)) / nh) * TAU - Math.PI,
        y0: m.crotchY - legLen * R(0.08, 0.35),
        grow: legLen * R(0.2, 0.4),
        // 脚の面は粗いので、細くすると点々とへこんで見える
        w: lerp(0.012, 0.016, stiff),
        spread: 0.015 * wide,
        amp: A * R(0.35, 0.8) * lerp(0.35, 1.1, wide),
        drift: R(-0.6, 0.6),
      });
  }

  // ---- スカート（コート・ワンピースの下）：下へ広がるひだ ----
  const flutes: Hang[] = [];
  if ((o.kind === 'skirt' && !o.pleats) || o.tail) {
    const flare = o.tail?.flare ?? o.flare ?? 0.05;
    const n = Math.round(lerp(14, 8, stiff) * lerp(0.8, 1.15, clamp(flare / 0.08, 0, 1)));
    for (let i = 0; i < n; i++)
      flutes.push({
        a: ((i + R(-0.35, 0.35)) / n) * TAU - Math.PI,
        // 上半身から続く布では、腰でひだがそろって始まって段に見えないよう、下寄りにばらす
        y0: (o.tail ? o.tail.from - 0.03 : m.hipY) - R(0, 0.08),
        grow: R(0.18, 0.32),
        w: lerp(0.008, 0.014, stiff),
        spread: 0.04 + flare * 0.35,
        amp: A * R(0.5, 1.1) * (1 + flare * 5),
        drift: R(-0.4, 0.4),
      });
  }
  const pleatN = 28;
  const pleatPhase = R(0, TAU);

  // ---- リブ（すそ・袖口） ----
  const ribH = spec.thick > 0.002 ? 0.03 : 0.026;
  const ribPull = Math.min(0.0045, A * 0.5);

  return {
    at(p, armW, legW) {
      let d = 0;
      let rib = 0;
      const [x, y, z] = p;
      if (o.kind === 'upper') {
        const wa = smooth((armW - 0.25) / 0.5);
        if (wa < 1) {
          const cz = m.torsoCz(y);
          const ang = Math.atan2(x, z - cz);
          const r = Math.hypot(x, z - cz);
          let t = 0;
          for (const h of torso) t += hangValue(h, ang, y, r, stiff);
          // すそに近いほど少し深く
          t *= 1 + 0.4 * smooth((o.hemY + 0.06 - y) / 0.06);
          if (o.tail) for (const h of flutes) t += hangValue(h, ang, y, r, stiff);
          if (o.quilt) t = t * 0.35 + quilt(y - o.hemY, 0.047) * A * 0.6;
          if (o.hemRib) {
            const band = smooth((o.hemY + ribH - y) / 0.004);
            const blouse = Math.exp(-(((y - (o.hemY + ribH + 0.012)) / 0.012) ** 2));
            t = t * (1 - band * 0.85) + blouse * A * 0.45 - (o.hemOver ? 0 : band * ribPull);
            rib = Math.max(rib, band * (1 - wa));
          }
          d += t * (1 - wa);
        }
        if (wa > 0) {
          const c = armCoord(m, p);
          let t = 0;
          for (const r of sleeveRings) t += ringValue(r, c.s, c.ang, stiff);
          if (sleeveHang.length) {
            const r = 0.04;
            for (const h of sleeveHang) t += hangValue(h, c.ang, -c.s, r, stiff);
          }
          if (o.quilt) t = t * 0.35 + quilt(c.s, 0.042) * A * 0.55;
          if (o.cuffRib && sleeve > 0.6) {
            const end = sleeve * armLen;
            const band = smooth((c.s - (end - 0.028)) / 0.004);
            const blouse = Math.exp(-(((c.s - (end - 0.04)) / 0.01) ** 2));
            t = t * (1 - band * 0.85) + blouse * A * 0.4 - band * ribPull * 0.8;
            rib = Math.max(rib, band * wa);
          }
          if (o.armCap !== undefined) t = Math.min(t, o.armCap);
          d += t * wa;
        }
      } else if (o.kind === 'pants') {
        const wl = smooth((legW - 0.25) / 0.5);
        if (wl > 0) {
          const c = legCoord(m, p);
          let t = 0;
          for (const r of legRings) t += ringValue(r, c.s, c.ang, stiff);
          for (const h of legHang) t += hangValue(h, c.ang, y, c.r, stiff);
          if (o.centerCrease && c.t > 0.02) {
            const on = smooth((c.t - 0.02) / 0.06);
            for (const a of [0, Math.PI]) {
              const u = Math.abs(wrap(c.ang - a)) * c.r;
              t += 0.0011 * on * Math.max(0, 1 - u / 0.004) ** 2 * (a === 0 ? 1 : 0.6);
            }
          }
          d += t * wl;
        }
      } else {
        const cz = m.torsoCz(Math.max(y, m.crotchY));
        const ang = Math.atan2(x, z - cz);
        const r = Math.hypot(x, z - cz);
        let t = 0;
        if (o.pleats) {
          // 山折りのくり返し（ウエストの帯の下から）
          const u = ((ang + pleatPhase) / TAU) * pleatN;
          const tri = Math.abs(u - Math.floor(u) - 0.5) * 2;
          t += 0.0028 * smooth((m.waistY - 0.035 - y) / 0.03) * (1 - tri) ** 1.3;
          // ひだの間が少し開いて、すそが波打つ
          for (const h of flutes) t += hangValue(h, ang, y, r, stiff) * 0.3;
        } else for (const h of flutes) t += hangValue(h, ang, y, r, stiff);
        d += t;
      }
      return { d, rib };
    },
  };
}

/** しわの深さ全体に掛ける倍率（素材ごとの深さはそのままの比で） */
const FOLD_GAIN = 1.5;

/** ダウンの筋：P おきの縫い目のあいだがふくらむ（縫い目で 0、まん中で 1） */
function quilt(s: number, P: number): number {
  const u = s / P - Math.floor(s / P);
  return Math.sin(Math.PI * u) ** 0.6;
}

/**
 * 服の面にしわ・ひだを付け、すそ・袖口に厚みを付ける。
 * m の属性に armW・legW（腕・脚の骨の重み）が必要。属性 crease（しわの谷の深さ 0〜1）・ridge（山）・rib（リブ）を足す。
 * ふちのうち、首のまわりの輪（えりを付けるところ）には厚みを付けない
 */
export function drape(
  m0: ClothMesh,
  o: DrapeOpts,
  opts: {
    levels?: number;
    /** 厚みを付けないふちの輪（中心の位置で決める。えりを付ける首の輪、上下2枚に分かれる服のつなぎ目） */
    skipHem?: (cx: number, cy: number) => boolean;
  } = {},
): ClothMesh {
  let m = m0;
  for (let l = 0; l < (opts.levels ?? 1); l++) m = subdivide(m);
  const n = m.pos.length / 3;
  const armW = m.attrs.find((a) => a.name === 'armW')?.data;
  const legW = m.attrs.find((a) => a.name === 'legW')?.data;
  const field = foldField(o);
  const disp = new Float32Array(n);
  const rib = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const p: V3 = [m.pos[i * 3], m.pos[i * 3 + 1], m.pos[i * 3 + 2]];
    const r = field.at(p, armW?.[i] ?? 0, legW?.[i] ?? 0);
    disp[i] = r.d;
    rib[i] = r.rib;
  }
  // 揺れの重み：(ひねれ・広がり, 胴の軸の前後の位置, 波打ち)
  const swing = new Array<number>(n * 3).fill(0);
  if (o.swing) {
    const { top, hem, gain, twist } = o.swing;
    for (let i = 0; i < n; i++) {
      const y = m.pos[i * 3 + 1];
      const t = smooth((top - y) / Math.max(0.05, top - hem)) ** 1.6 * gain;
      // 袖は揺らさない（腕の軸から外れて、腕に入るため）
      const torso = o.kind === 'upper' ? 1 - smooth(((armW?.[i] ?? 0) - 0.25) / 0.5) : 1;
      swing[i * 3] = twist ? t * torso : 0;
      swing[i * 3 + 1] = o.marks.torsoCz(Math.max(y, o.marks.crotchY));
      swing[i * 3 + 2] = t * torso;
    }
  }
  const pos = m.pos.slice();
  for (let i = 0; i < n; i++)
    for (let k = 0; k < 3; k++) pos[i * 3 + k] += m.nrm[i * 3 + k] * disp[i];

  // しわの谷と山：まわりの頂点と比べて、へこんでいる（谷）・出ている（山）量
  const { id, count: W } = weldIds(m.pos);
  const dW = new Float64Array(W);
  const cnt = new Float64Array(W);
  for (let i = 0; i < n; i++) {
    dW[id[i]] = disp[i];
  }
  const sum = new Float64Array(W);
  for (const tri of m.groups)
    for (let f = 0; f < tri.length; f += 3)
      for (let e = 0; e < 3; e++) {
        const a = id[tri[f + e]];
        const b = id[tri[f + ((e + 1) % 3)]];
        // 近い点ほど重く（面の大きさがそろっていないところで、なだらかな傾きを谷と数えて黒い点にしないように）
        const [i, j] = [tri[f + e] * 3, tri[f + ((e + 1) % 3)] * 3];
        const near =
          1 /
          (Math.hypot(
            m.pos[i] - m.pos[j],
            m.pos[i + 1] - m.pos[j + 1],
            m.pos[i + 2] - m.pos[j + 2],
          ) +
            1e-4);
        sum[a] += dW[b] * near;
        cnt[a] += near;
        sum[b] += dW[a] * near;
        cnt[b] += near;
      }
  const lap = new Float64Array(W);
  // 面の並びが乱れたところでは、しわの斜面も谷に見えて短い黒い筋になる。
  // 斜面のぶん（傾き × まわりの点の片寄り）を引いて、本当にへこんでいるところだけを谷にする
  const at = new Float64Array(W * 3);
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) at[id[i] * 3 + k] = m.pos[i * 3 + k];
  // 点ごとの、まわりの点への向きの積和（xx xy xz yy yz zz）・向きと深さの差の積和・片寄り
  const fit = new Float64Array(W * 12);
  for (const tri of m.groups)
    for (let f = 0; f < tri.length; f++) {
      const a = id[tri[f]];
      const b = id[tri[f - (f % 3) + ((f + 1) % 3)]];
      // 何万回も通るので、配列を作らずに書く
      const x = at[b * 3] - at[a * 3];
      const y = at[b * 3 + 1] - at[a * 3 + 1];
      const z = at[b * 3 + 2] - at[a * 3 + 2];
      const w = 1 / (Math.sqrt(x * x + y * y + z * z) + 1e-4);
      const dd = dW[b] - dW[a];
      for (let e = 0; e < 2; e++) {
        const q = (e ? b : a) * 12;
        const s = e ? -w : w;
        fit[q] += w * x * x;
        fit[q + 1] += w * x * y;
        fit[q + 2] += w * x * z;
        fit[q + 3] += w * y * y;
        fit[q + 4] += w * y * z;
        fit[q + 5] += w * z * z;
        fit[q + 6] += w * x * dd;
        fit[q + 7] += w * y * dd;
        fit[q + 8] += w * z * dd;
        fit[q + 9] += s * x;
        fit[q + 10] += s * y;
        fit[q + 11] += s * z;
      }
    }
  for (let w = 0; w < W; w++) {
    if (!cnt[w]) continue;
    const q = fit.subarray(w * 12, w * 12 + 12);
    const e = (q[0] + q[3] + q[5]) * 1e-3 + 1e-12;
    const [xx, xy, xz, yy, yz, zz] = [q[0] + e, q[1], q[2], q[3] + e, q[4], q[5] + e];
    const [c0, c1, c2] = [yy * zz - yz * yz, xz * yz - xy * zz, xy * yz - xz * yy];
    const det = xx * c0 + xy * c1 + xz * c2;
    const [gx, gy, gz] = [q[6], q[7], q[8]];
    const g = [
      c0 * gx + c1 * gy + c2 * gz,
      c1 * gx + (xx * zz - xz * xz) * gy + (xy * xz - xx * yz) * gz,
      c2 * gx + (xy * xz - xx * yz) * gy + (xx * yy - xy * xy) * gz,
    ];
    const slope = (g[0] * q[9] + g[1] * q[10] + g[2] * q[11]) / (det || 1);
    lap[w] = (sum[w] - slope) / cnt[w] - dW[w];
  }
  const scale = Math.max(1e-5, o.spec.fold * 0.09);
  const crease = new Array<number>(n);
  const ridge = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const v = lap[id[i]] / scale;
    crease[i] = clamp(v, 0, 1);
    ridge[i] = clamp(-v * 0.7 + (disp[i] / Math.max(1e-5, o.spec.fold)) * 0.5, 0, 1);
  }
  // 面の向き：もとの面の細かいでこぼこ（体に沿わせたときの段・すじ）は、ならした面の向きで隠し、
  // しわで変わった向きだけを足す（でこぼこが光の当たり方で段やたての筋に見えないように）
  const base = weldedNormals(m.pos, m.groups);
  const even = weldedNormals(evenOut(m.pos, id, W, m.groups, 6), m.groups);
  const bent = weldedNormals(pos, m.groups);
  const nrm = new Array<number>(n * 3);
  for (let i = 0; i < n; i++) {
    let x = even[i * 3] + bent[i * 3] - base[i * 3];
    let y = even[i * 3 + 1] + bent[i * 3 + 1] - base[i * 3 + 1];
    let z = even[i * 3 + 2] + bent[i * 3 + 2] - base[i * 3 + 2];
    const l = Math.hypot(x, y, z) || 1;
    nrm[i * 3] = x / l;
    nrm[i * 3 + 1] = y / l;
    nrm[i * 3 + 2] = z / l;
  }
  let out: ClothMesh = {
    pos,
    nrm,
    attrs: [
      ...m.attrs,
      { name: 'crease', size: 1, data: crease },
      { name: 'ridge', size: 1, data: ridge },
      { name: 'rib', size: 1, data: Array.from(rib) },
      { name: 'swing', size: 3, data: swing },
    ],
    groups: m.groups,
  };
  if (o.spec.thick > 0) out = hems(out, o.spec.thick, opts.skipHem ?? (() => false));
  return out;
}

/** 面を少しならした位置（となりの点の平均へ半分ずつ寄せる、を times 回）。ふちの点は動かさない（すその向きが変わらないように） */
function evenOut(
  pos: ArrayLike<number>,
  id: Int32Array,
  W: number,
  groups: number[][],
  times: number,
): Float32Array {
  let cur = new Float64Array(W * 3);
  for (let i = 0; i < id.length; i++)
    for (let k = 0; k < 3; k++) cur[id[i] * 3 + k] = pos[i * 3 + k];
  const edges: number[] = [];
  for (const tri of groups)
    for (let f = 0; f < tri.length; f += 3)
      for (let e = 0; e < 3; e++) {
        const a = id[tri[f + e]];
        const b = id[tri[f + ((e + 1) % 3)]];
        if (a !== b) edges.push(a, b);
      }
  const use = new Map<number, number>();
  for (let j = 0; j < edges.length; j += 2) {
    const a = edges[j];
    const b = edges[j + 1];
    const k = a < b ? a * W + b : b * W + a;
    use.set(k, (use.get(k) ?? 0) + 1);
  }
  const fixed = new Uint8Array(W);
  for (const [k, c] of use)
    if (c === 1) {
      fixed[Math.floor(k / W)] = 1;
      fixed[k % W] = 1;
    }
  for (let t = 0; t < times; t++) {
    const sum = new Float64Array(W * 3);
    const cnt = new Float64Array(W);
    for (let j = 0; j < edges.length; j += 2) {
      const a = edges[j];
      const b = edges[j + 1];
      for (let k = 0; k < 3; k++) {
        sum[a * 3 + k] += cur[b * 3 + k];
        sum[b * 3 + k] += cur[a * 3 + k];
      }
      cnt[a]++;
      cnt[b]++;
    }
    const next = new Float64Array(W * 3);
    for (let w = 0; w < W; w++)
      for (let k = 0; k < 3; k++)
        next[w * 3 + k] =
          cnt[w] && !fixed[w]
            ? cur[w * 3 + k] * 0.5 + (sum[w * 3 + k] / cnt[w]) * 0.5
            : cur[w * 3 + k];
    cur = next;
  }
  const out = new Float32Array(id.length * 3);
  for (let i = 0; i < id.length; i++)
    for (let k = 0; k < 3; k++) out[i * 3 + k] = cur[id[i] * 3 + k];
  return out;
}

/**
 * ふち（すそ・袖口・袖ぐり）に布の厚みを付ける：ふちを外から内へ丸く折り返し、内側に見返しを少し付ける。
 * skip が true の輪（えりを付ける首の輪、上下2枚の継ぎ目）はそのまま
 */
export function hems(
  m: ClothMesh,
  thick: number,
  skip: (cx: number, cy: number) => boolean,
): ClothMesh {
  const { id, count: W } = weldIds(m.pos);
  // 辺の数を数え、1回しか使われない辺がふち
  const edgeUse = new Map<number, number>();
  const edgeOf = (a: number, b: number) => (a < b ? a * W + b : b * W + a);
  for (const tri of m.groups)
    for (let f = 0; f < tri.length; f += 3)
      for (let e = 0; e < 3; e++) {
        const a = id[tri[f + e]];
        const b = id[tri[f + ((e + 1) % 3)]];
        if (a === b) continue;
        const k = edgeOf(a, b);
        edgeUse.set(k, (edgeUse.get(k) ?? 0) + 1);
      }
  interface BEdge {
    a: number;
    b: number;
    c: number;
    g: number;
  }
  const border: BEdge[] = [];
  m.groups.forEach((tri, g) => {
    for (let f = 0; f < tri.length; f += 3)
      for (let e = 0; e < 3; e++) {
        const a = tri[f + e];
        const b = tri[f + ((e + 1) % 3)];
        const c = tri[f + ((e + 2) % 3)];
        if (id[a] !== id[b] && edgeUse.get(edgeOf(id[a], id[b])) === 1) border.push({ a, b, c, g });
      }
  });
  if (!border.length) return m;
  // ふちの輪を見つける（つながったふちの辺のかたまり）
  const parent = new Int32Array(W).map((_, i) => i);
  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  for (const e of border) parent[find(id[e.a])] = find(id[e.b]);
  const loopY = new Map<number, { y: number; x: number; c: number; top: number }>();
  for (const e of border) {
    const r = find(id[e.a]);
    const s = loopY.get(r) ?? { y: 0, x: 0, c: 0, top: -Infinity };
    s.y += m.pos[e.a * 3 + 1];
    s.x += m.pos[e.a * 3];
    s.c++;
    s.top = Math.max(s.top, m.pos[e.a * 3 + 1]);
    loopY.set(r, s);
  }
  const skipped = (r: number) => {
    const s = loopY.get(r)!;
    return skip(s.x / s.c, s.y / s.c);
  };
  // ふちの点ごとの、面の外向きの法線 N と、面からふちの外へ向かう向き E
  const E = new Float64Array(W * 3);
  const P = m.pos;
  for (const e of border) {
    const tx = P[e.b * 3] - P[e.a * 3];
    const ty = P[e.b * 3 + 1] - P[e.a * 3 + 1];
    const tz = P[e.b * 3 + 2] - P[e.a * 3 + 2];
    const tl = Math.hypot(tx, ty, tz) || 1;
    // c から辺への向き（辺に直角な成分）
    const qx = (P[e.a * 3] + P[e.b * 3]) / 2 - P[e.c * 3];
    const qy = (P[e.a * 3 + 1] + P[e.b * 3 + 1]) / 2 - P[e.c * 3 + 1];
    const qz = (P[e.a * 3 + 2] + P[e.b * 3 + 2]) / 2 - P[e.c * 3 + 2];
    const along = (qx * tx + qy * ty + qz * tz) / (tl * tl);
    const ox = qx - along * tx;
    const oy = qy - along * ty;
    const oz = qz - along * tz;
    const ol = Math.hypot(ox, oy, oz) || 1;
    for (const v of [id[e.a], id[e.b]]) {
      // 長い辺ほど重く（切り口にできるごく短い辺の、当てにならない向きで、折り返しが外へ出ないように）
      E[v * 3] += (ox / ol) * tl;
      E[v * 3 + 1] += (oy / ol) * tl;
      E[v * 3 + 2] += (oz / ol) * tl;
    }
  }
  for (let w = 0; w < W; w++) {
    const l = Math.hypot(E[w * 3], E[w * 3 + 1], E[w * 3 + 2]) || 1;
    for (let k = 0; k < 3; k++) E[w * 3 + k] /= l;
  }
  // 輪全体の外向き（すそなら下）へ寄せる（折れた小さな面で逆を向いた点の折り返しが、とげのように外へ出ないように）
  const all = new Map<number, [number, number, number]>();
  const rim = new Set(border.flatMap((e) => [id[e.a], id[e.b]]));
  for (const w of rim) {
    const s = all.get(find(w)) ?? [0, 0, 0];
    for (let k = 0; k < 3; k++) s[k] += E[w * 3 + k];
    all.set(find(w), s);
  }
  for (const w of rim) {
    const s = all.get(find(w))!;
    const l = Math.hypot(...s) || 1;
    const v = [0, 1, 2].map((k) => E[w * 3 + k] + (1.5 * s[k]) / l);
    const vl = Math.hypot(...v) || 1;
    for (let k = 0; k < 3; k++) E[w * 3 + k] = v[k] / vl;
  }
  const pos = m.pos.slice();
  const nrm = m.nrm.slice();
  const attrs = m.attrs.map((a) => ({ ...a, data: a.data.slice() }));
  const groups = m.groups.map((g) => g.slice());
  const r = thick / 2;
  /** 丸めのところの角度と、見返し */
  const STEPS = [0, Math.PI / 3, (2 * Math.PI) / 3, Math.PI];
  const FACING = Math.min(0.012, thick * 4 + 0.004);
  /** ふちの点 v の、折り返しの j 番めの点（j = STEPS.length が見返しの上の端）。となりの辺と同じ点を使う */
  const made = new Map<number, number>();
  const ring = (v: number, j: number): number => {
    const key = v * (STEPS.length + 1) + j;
    const had = made.get(key);
    if (had !== undefined) return had;
    const w = id[v];
    const o = pos.length / 3;
    made.set(key, o);
    // 折り返しは面に沿わせる（E に法線の向きが混ざると、見返しが面の外へ出る）
    const dot = (k: number) => m.nrm[v * 3 + k] * E[w * 3 + k];
    const out = dot(0) + dot(1) + dot(2);
    const len = Math.sqrt(Math.max(0.01, 1 - out * out));
    for (let k = 0; k < 3; k++) {
      const N = m.nrm[v * 3 + k];
      const Ev = (E[w * 3 + k] - N * out) / len;
      if (j < STEPS.length) {
        const f = STEPS[j];
        pos.push(m.pos[v * 3 + k] + Ev * r * Math.sin(f) - N * r * (1 - Math.cos(f)));
        nrm.push(N * Math.cos(f) + Ev * Math.sin(f));
      } else {
        // 上の端は少し内へ倒す（ふくらんだ中綿の服で、すその近くの表へ出て線に見えないように）
        pos.push(m.pos[v * 3 + k] - N * (thick + FACING * 0.3) - Ev * FACING);
        nrm.push(-N);
      }
    }
    for (const at of attrs)
      for (let k = 0; k < at.size; k++) at.data.push(at.data[v * at.size + k]);
    return o;
  };
  for (const e of border) {
    if (skipped(find(id[e.a]))) continue;
    const ra: number[] = [];
    const rb: number[] = [];
    for (let j = 0; j <= STEPS.length; j++) {
      ra.push(ring(e.a, j));
      rb.push(ring(e.b, j));
    }
    const tri = groups[e.g];
    for (let j = 0; j < STEPS.length; j++) {
      const q = [ra[j], rb[j], rb[j + 1], ra[j + 1]];
      // 面の向きを、点の法線にそろえる（両面表示で裏の光り方が逆にならないように）
      const d = (i: number, k: number) => pos[q[i] * 3 + k] - pos[q[0] * 3 + k];
      const fx = d(1, 1) * d(2, 2) - d(1, 2) * d(2, 1);
      const fy = d(1, 2) * d(2, 0) - d(1, 0) * d(2, 2);
      const fz = d(1, 0) * d(2, 1) - d(1, 1) * d(2, 0);
      let dot = 0;
      for (const i of q) dot += fx * nrm[i * 3] + fy * nrm[i * 3 + 1] + fz * nrm[i * 3 + 2];
      const flip = dot < 0;
      if (flip) tri.push(q[0], q[2], q[1], q[0], q[3], q[2]);
      else tri.push(q[0], q[1], q[2], q[0], q[2], q[3]);
    }
  }
  return { pos, nrm, attrs, groups };
}
