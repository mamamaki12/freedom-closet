// 服の素材ごとの見え方：素材の決め方・布の表面の模様・しわとすその厚み
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { drape, hems, subdivide, type ClothMesh } from '../src/body/drape';
import { FABRIC_SPECS, fabricOf, guessFabric, type Weave } from '../src/body/fabric';
import { garmentPieces } from '../src/body/garments';
import { fitHuman, parseHuman, type Human } from '../src/body/human';
import { defaultScan } from '../src/body/measure';
import { weavePixels } from '../src/body/weave';
import type { LookShape } from '../src/domain/look';
import type { Category } from '../src/domain/types';

async function load(): Promise<Human> {
  const buf = readFileSync(new URL('../src/body/assets/human.glb', import.meta.url));
  return parseHuman(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
}
const finite = (a: ArrayLike<number>) => {
  for (let i = 0; i < a.length; i++) if (!Number.isFinite(a[i])) return false;
  return true;
};

describe('素材の決め方', () => {
  const cases: [Category, string, string][] = [
    ['tops', 'Tシャツ', 'jersey'],
    ['tops', 'ポロシャツ', 'jersey'],
    ['tops', 'シャツ', 'shirting'],
    ['tops', 'ニット', 'knit'],
    ['tops', 'パーカー', 'sweat'],
    ['tops', 'ブラウス', 'silky'],
    ['bottoms', 'デニム', 'denim'],
    ['bottoms', 'ジーンズ', 'denim'],
    ['bottoms', 'スラックス', 'suiting'],
    ['bottoms', 'チノパンツ', 'twill'],
    ['bottoms', 'プリーツスカート', 'silky'],
    ['outer', 'トレンチコート', 'twill'],
    ['outer', 'チェスターコート', 'wool'],
    ['outer', 'ダウンジャケット', 'down'],
    ['outer', 'ライダースジャケット', 'leather'],
    ['outer', 'デニムジャケット', 'denim'],
    ['onepiece', 'ワンピース', 'silky'],
  ];
  it.each(cases)('%s「%s」は %s', (category, subType, fabric) => {
    expect(guessFabric({ category, subType })).toBe(fabric);
  });

  it('名前から分からないときは分類で決め、本人が選んだ素材があればそれを使う', () => {
    expect(guessFabric({ category: 'tops', subType: '' })).toBe('jersey');
    expect(guessFabric({ category: 'bottoms', subType: 'ロングスカート' })).toBe('silky');
    expect(guessFabric({ category: 'bottoms', subType: '' })).toBe('twill');
    expect(fabricOf({ category: 'tops', subType: 'Tシャツ', material: 'knit' })).toBe('knit');
  });
});

describe('布の表面の模様', () => {
  const kinds: Weave[] = [
    'jersey',
    'knit',
    'rib',
    'twill',
    'fineTwill',
    'plain',
    'felt',
    'crinkle',
    'pebble',
    'wale',
    'fleece',
    'smooth',
  ];
  it.each(kinds)('%s：つなぎ目なくくり返せる', (kind) => {
    const px = weavePixels(kind);
    const S = Math.round(Math.sqrt(px.length / 4));
    expect(S * S * 4).toBe(px.length);
    const at = (x: number, y: number) => px[(y * S + x) * 4];
    // 右のはしと左のはし（下と上）の差が、まん中のとなりどうし（目の境目）の差と同じくらい
    let seamX = 0;
    let seamY = 0;
    let inside = 0;
    for (let k = 0; k < S; k++) {
      seamX += Math.abs(at(S - 1, k) - at(0, k));
      seamY += Math.abs(at(k, S - 1) - at(k, 0));
      inside +=
        Math.abs(at(S / 2 - 1, k) - at(S / 2, k)) + Math.abs(at(k, S / 2 - 1) - at(k, S / 2));
    }
    const limit = Math.max(2 * S, inside * 1.5);
    expect(seamX).toBeLessThanOrEqual(limit);
    expect(seamY).toBeLessThanOrEqual(limit);
  });

  it('デニムだけ白い横糸が見える', () => {
    const b = (kind: Weave) =>
      weavePixels(kind)
        .filter((_, i) => i % 4 === 2)
        .reduce((a, v) => a + v, 0);
    expect(b('twill')).toBeGreaterThan(0);
    expect(b('fineTwill')).toBe(0);
    expect(b('jersey')).toBe(0);
  });
});

/** ふちのある筒（袖のような形）：n 周 × m 段の四角を三角形に */
function tube(n: number, m: number): ClothMesh {
  const pos: number[] = [];
  const nrm: number[] = [];
  const uv: number[] = [];
  for (let j = 0; j <= m; j++)
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      pos.push(Math.cos(a) * 0.05, 0.5 + j * 0.02, Math.sin(a) * 0.05);
      nrm.push(Math.cos(a), 0, Math.sin(a));
      uv.push(i / n, j / m);
    }
  const tri: number[] = [];
  for (let j = 0; j < m; j++)
    for (let i = 0; i < n; i++) {
      const a = j * n + i;
      const b = j * n + ((i + 1) % n);
      tri.push(a, b + n, b, a, a + n, b + n);
    }
  return { pos, nrm, attrs: [{ name: 'uv', size: 2, data: uv }], groups: [tri, [], []] };
}

describe('面を細かくする・すその厚み', () => {
  it('細かくすると三角形が4倍になり、つながった頂点は同じ点を使う', () => {
    const t = tube(12, 4);
    const s = subdivide(t);
    expect(s.groups[0].length).toBe(t.groups[0].length * 4);
    // 新しい点は辺ごとに1つ（12周×4段の筒の辺は 12×5 + 12×4 + 12×4 本）
    expect(s.pos.length / 3 - t.pos.length / 3).toBe(12 * 5 + 12 * 4 * 2);
    expect(s.attrs[0].data.length / 2).toBe(s.pos.length / 3);
    expect(finite(s.pos)).toBe(true);
  });

  it('ふちの輪に、折り返しの面を足す。skip の輪には付けない', () => {
    const t = tube(12, 4);
    const both = hems(t, 0.003, () => false);
    const lowerOnly = hems(t, 0.003, (_x, y) => y > 0.55);
    const faces = (m: ClothMesh) => m.groups[0].length / 3;
    // 輪1つは 12 辺 × 折り返しの段 4 × 2 枚
    expect(faces(both) - faces(t)).toBe(2 * 12 * 4 * 2);
    expect(faces(lowerOnly) - faces(t)).toBe(12 * 4 * 2);
    expect(finite(both.pos)).toBe(true);
  });

  it('切り口の近くの面が折れていても、折り返しは布の外へ出ない', () => {
    // 面の向きは手前（+z）。ふちのすぐ上の点が手前に折れている
    const m: ClothMesh = {
      pos: [0, 0, 0, 1, 0, 0, 0.5, 0.5, 1],
      nrm: [0, 0, 1, 0, 0, 1, 0, 0, 1],
      attrs: [],
      groups: [[0, 1, 2]],
    };
    const out = hems(m, 0.003, () => false);
    // 下のふちの2点（x = 0 と 1）から作った折り返しは、布（z = 0）より手前に来ない
    for (let i = 9; i < out.pos.length; i += 3)
      if (Math.abs(out.pos[i] - 0.5) > 0.3) expect(out.pos[i + 2]).toBeLessThan(0.0005);
  });
});

describe('しわ・ひだ', () => {
  const shapes: LookShape[] = [
    { kind: 'top', sleeve: 'short', hem: 'normal' },
    { kind: 'top', sleeve: 'long', hem: 'normal' },
    { kind: 'outer', length: 'short', puffy: true, sleeve: 'long' },
    { kind: 'outer', length: 'long', puffy: false, sleeve: 'long' },
    { kind: 'dress', sleeve: 'long', length: 'knee' },
    { kind: 'skirt', length: 'knee' },
    { kind: 'pants', width: 'slim', length: 'full' },
    { kind: 'pants', width: 'wide', length: 'full' },
  ];
  const fabrics = ['jersey', 'knit', 'denim', 'wool', 'down', 'silky', 'suiting'] as const;

  it('どの形・素材でも座標が壊れず、しわの値は 0〜1、服の大きさはほとんど変わらない', async () => {
    const h = await load();
    const profile = { heightCm: 170, weightKg: 62, fit: 'mens' as const };
    const fit = fitHuman(h, defaultScan(profile), profile, { warp: false });
    const box = (a: Float32Array) => {
      let w = 0;
      for (let i = 0; i < a.length; i += 3) w = Math.max(w, Math.abs(a[i]));
      return w;
    };
    for (const shape of shapes)
      for (const f of fabrics) {
        const plain = garmentPieces(h, fit, shape, { bodyU: [0.2, 0.8] });
        const soft = garmentPieces(h, fit, shape, { bodyU: [0.2, 0.8] }, undefined, {
          spec: FABRIC_SPECS[f],
          seed: 7,
          pleats: shape.kind === 'skirt',
        });
        expect(soft.length, `${shape.kind} ${f}`).toBe(plain.length);
        soft.forEach((p, k) => {
          const g = p.geometry;
          const pos = g.getAttribute('position').array as Float32Array;
          expect(finite(pos), `${shape.kind} ${f}`).toBe(true);
          expect(finite(g.getAttribute('normal').array)).toBe(true);
          for (const name of ['crease', 'ridge', 'rib']) {
            const a = g.getAttribute(name)?.array as Float32Array | undefined;
            if (!a) continue; // えりのふち
            let lo = Infinity;
            let hi = -Infinity;
            for (const v of a) {
              lo = Math.min(lo, v);
              hi = Math.max(hi, v);
            }
            expect(lo).toBeGreaterThanOrEqual(0);
            expect(hi).toBeLessThanOrEqual(1);
          }
          // 面の数は増え（細かくした）、横の広がりは、ひだやダウンのふくらみの分（身長の 3.6%）までしか変わらない
          const before = plain[k].geometry;
          if (before.getIndex()!.count > 0 && g.getAttribute('crease')) {
            expect(g.getIndex()!.count).toBeGreaterThan(before.getIndex()!.count);
            const pb = before.getAttribute('position').array as Float32Array;
            expect(Math.abs(box(pos) - box(pb)), `${shape.kind} ${f}`).toBeLessThan(0.036);
          }
        });
      }
  }, 120000);

  it('同じ服はいつも同じしわになり、服が違えばしわも違う', async () => {
    const h = await load();
    const fit = fitHuman(h, defaultScan({}), {}, { warp: false });
    const shape: LookShape = { kind: 'top', sleeve: 'long', hem: 'normal' };
    const make = (seed: number) =>
      garmentPieces(h, fit, shape, {}, undefined, {
        spec: FABRIC_SPECS.knit,
        seed,
      })[0].geometry.getAttribute('position').array as Float32Array;
    const a = make(1);
    const b = make(1);
    const c = make(2);
    expect(Array.from(a)).toEqual(Array.from(b));
    expect(Array.from(a)).not.toEqual(Array.from(c));
  }, 60000);

  it('なだらかな斜面は谷と数えない（腰やひざに短い黒い筋を出さない）', async () => {
    const h = await load();
    const profile = { heightCm: 172, weightKg: 65, fit: 'mens' as const };
    const fit = fitHuman(h, defaultScan(profile), profile, { warp: false });
    const m = fit.marks;
    const g = garmentPieces(
      h,
      fit,
      { kind: 'top', sleeve: 'short', hem: 'normal', neck: 'crew' },
      { bodyU: [0.2, 0.8] },
      undefined,
      { spec: FABRIC_SPECS.shirting, seed: 7 },
    )[0].geometry;
    const pos = g.getAttribute('position').array;
    const crease = g.getAttribute('crease').array;
    let dark = 0;
    let n = 0;
    // 腰の少し上（面の並びが乱れているところ）の胴
    for (let i = 0; i < crease.length; i++)
      if (Math.abs(pos[i * 3 + 1] - (m.waistY + 0.015)) < 0.02 && Math.abs(pos[i * 3]) < 0.12) {
        n++;
        if (crease[i] > 0.1) dark++;
      }
    expect(dark / n).toBeLessThan(0.04);
  }, 60000);
});

it('drape は面を細かくして、しわの値の属性を足す', async () => {
  const h = await load();
  const fit = fitHuman(h, defaultScan({}), {}, { warp: false });
  const t = tube(16, 6);
  t.attrs.push({ name: 'armW', size: 1, data: new Array(t.pos.length / 3).fill(0) });
  t.attrs.push({ name: 'legW', size: 1, data: new Array(t.pos.length / 3).fill(0) });
  const out = drape(t, {
    spec: FABRIC_SPECS.jersey,
    marks: fit.marks,
    seed: 3,
    kind: 'upper',
    hemY: 0.5,
  });
  for (const name of ['crease', 'ridge', 'rib']) {
    const a = out.attrs.find((x) => x.name === name);
    expect(a?.data.length).toBe(out.pos.length / 3);
  }
  expect(finite(out.pos)).toBe(true);
}, 30000);
