import { describe, expect, it } from 'vitest';
import { dropFaintMarks, flattenShading, pullToBase } from '../src/body/unwrinkle';

const W = 160;
const H = 200;

/** 乱数（毎回同じ値になるように） */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** 無地の布（色 base）に、シワの濃淡 shade(x, y)（倍率）と、細かいざらつきを重ねた RGBA */
function cloth(
  base: [number, number, number],
  shade: (x: number, y: number) => number,
  grain = 0,
  print?: (x: number, y: number) => [number, number, number] | undefined,
) {
  const rand = rng(7);
  const px = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const color = print?.(x, y) ?? base;
      // 倍率は明るさ（見た目）にかける。ざらつきは ±grain の倍率
      const k = shade(x, y) * (1 + (rand() - 0.5) * 2 * grain);
      for (let c = 0; c < 3; c++) px[i + c] = Math.min(255, color[c] * k);
      px[i + 3] = 255;
    }
  return px;
}

const luma = (px: Uint8ClampedArray, i: number) =>
  0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2];

/** 範囲 [x0,x1)×[y0,y1) の明るさの標準偏差 */
function spread(px: Uint8ClampedArray, x0: number, x1: number, y0: number, y1: number) {
  let s = 0;
  let s2 = 0;
  let n = 0;
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) {
      const v = luma(px, y * W + x);
      s += v;
      s2 += v * v;
      n++;
    }
  const m = s / n;
  return Math.sqrt(Math.max(0, s2 / n - m * m));
}

const all = () => new Uint8Array(W * H).fill(1);

/** 床に置いたときの折り目とシワ：斜めの太い折り目（影）＋細い線のシワ */
const wrinkled = (x: number, y: number) => {
  const fold = Math.exp(-(((x - y * 0.5 - 40) / 7) ** 2)); // 斜めの折り目の影
  const crease = Math.exp(-(((x + y * 0.3 - 110) / 1.5) ** 2)); // 細いシワの線
  const wave = 1 + 0.12 * Math.sin(x / 9 + y / 14); // ゆるいうねり
  return wave * (1 - 0.4 * fold - 0.3 * crease);
};

describe('flattenShading（床置き写真のシワ・折り目の濃淡をならす）', () => {
  it('無地の布のシワ・折り目の濃淡が大きく減る', () => {
    const px = cloth([200, 120, 120], wrinkled);
    const before = spread(px, 10, W - 10, 10, H - 10);
    flattenShading(px, W, H, all(), { range: 1.5 });
    const after = spread(px, 10, W - 10, 10, H - 10);
    expect(before).toBeGreaterThan(12);
    expect(after).toBeLessThan(before * 0.4);
  });

  it('色の比（色み）は変えない', () => {
    const px = cloth([200, 120, 60], wrinkled);
    flattenShading(px, W, H, all(), { range: 1.5 });
    for (const [x, y] of [
      [20, 20],
      [80, 100],
      [140, 180],
    ]) {
      const i = (y * W + x) * 4;
      // もとの色 (200,120,60) の比 5:3:1.5 が保たれる
      expect(px[i] / px[i + 1]).toBeCloseTo(200 / 120, 1);
      expect(px[i + 1] / px[i + 2]).toBeCloseTo(2, 0);
    }
  });

  it('プリントの色・明るさの差は残る（シワと間違えて消さない）', () => {
    // 白っぽい布の中ほどに、黒いプリント
    const print = (x: number, y: number): [number, number, number] | undefined =>
      x > 50 && x < 110 && y > 60 && y < 120 ? [20, 20, 25] : undefined;
    const px = cloth([210, 205, 200], wrinkled, 0, print);
    flattenShading(px, W, H, all(), { range: 0.5 });
    const inside = spread(px, 55, 105, 65, 115); // プリントの中（暗いまま、ほぼ一定）
    const onPrint = luma(px, 90 * W + 80);
    const onCloth = luma(px, 30 * W + 20);
    expect(inside).toBeLessThan(15);
    expect(onCloth - onPrint).toBeGreaterThan(110);
  });

  it('明るさが同じでも色が違うプリント（色柄）は残る', () => {
    // 灰色の布に、明るさがほぼ同じ緑の円
    const print = (x: number, y: number): [number, number, number] | undefined =>
      (x - 80) ** 2 + (y - 100) ** 2 < 30 ** 2 ? [60, 170, 70] : undefined;
    const px = cloth([120, 120, 120], wrinkled, 0, print);
    flattenShading(px, W, H, all(), { range: 1.5 });
    const i = (100 * W + 80) * 4;
    const o = (30 * W + 20) * 4;
    expect(px[i + 1] - px[i]).toBeGreaterThan(70); // 緑の円
    expect(Math.abs(px[o + 1] - px[o])).toBeLessThan(10); // まわりは灰色のまま
  });

  it('細かい織り目・ざらつきは残す', () => {
    const px = cloth([150, 150, 150], wrinkled, 0.1);
    // ざらつきだけの標準偏差を、となり同士の差で測る
    const grain = (p: Uint8ClampedArray) => {
      let s = 0;
      let n = 0;
      for (let y = 20; y < H - 20; y++)
        for (let x = 20; x < W - 20; x++) {
          const d = luma(p, y * W + x) - luma(p, y * W + x + 1);
          s += d * d;
          n++;
        }
      return Math.sqrt(s / n);
    };
    const before = grain(px);
    flattenShading(px, W, H, all(), { range: 1.5 });
    expect(grain(px)).toBeGreaterThan(before * 0.6);
  });

  it('服でない部分（valid が 0）は変えず、背景の色も服に混ぜない', () => {
    const px = cloth([180, 90, 90], () => 1);
    const valid = all();
    // 左の 40 列は背景（まっ白）
    for (let y = 0; y < H; y++)
      for (let x = 0; x < 40; x++) {
        valid[y * W + x] = 0;
        const i = (y * W + x) * 4;
        px[i] = px[i + 1] = px[i + 2] = 255;
      }
    flattenShading(px, W, H, valid, { range: 1.5 });
    expect(px[(50 * W + 10) * 4]).toBe(255); // 背景はそのまま
    // 服のふち（背景のすぐ隣）の色は、もとの布の色のまま
    const i = (50 * W + 42) * 4;
    expect(Math.abs(px[i] - 180)).toBeLessThan(4);
    expect(Math.abs(px[i + 1] - 90)).toBeLessThan(4);
  });

  it('strength が 0 なら何も変えない', () => {
    const px = cloth([200, 120, 120], wrinkled);
    const copy = Uint8ClampedArray.from(px);
    flattenShading(px, W, H, all(), { strength: 0 });
    expect(px).toEqual(copy);
  });

  it('シワのない写真はほとんど変わらない', () => {
    const px = cloth([90, 140, 200], () => 1, 0.03);
    const copy = Uint8ClampedArray.from(px);
    flattenShading(px, W, H, all());
    let diff = 0;
    for (let i = 0; i < px.length; i++) diff += Math.abs(px[i] - copy[i]);
    expect(diff / px.length).toBeLessThan(2);
  });
  it('服の部分がまったく無い・とても小さい画像でも壊れず、透明度は変えない', () => {
    const px = cloth([200, 120, 120], wrinkled);
    const copy = Uint8ClampedArray.from(px);
    flattenShading(px, W, H, new Uint8Array(W * H), { range: 1.5 });
    expect(px).toEqual(copy);
    const tiny = new Uint8ClampedArray(3 * 3 * 4).fill(128);
    flattenShading(tiny, 3, 3, new Uint8Array(9).fill(1));
    for (let i = 0; i < 9; i++) expect(tiny[i * 4 + 3]).toBe(128);
  });
});

describe('pullToBase（無地の服：残ったシワ・影を地の色へ寄せる）', () => {
  /** 床に置いた写真のように、濃淡と色みの両方にむらがある無地の布 */
  const messy = (x: number, y: number) => {
    const wave = 1 + 0.25 * Math.sin(x / 11 + y / 17); // 大きなうねり・影
    const crease = Math.exp(-(((x + y * 0.4 - 70) / 1.6) ** 2)); // 細い折り目の線
    const hem = y > H * 0.8 ? 0.6 : 1; // すそが暗い（影）
    return wave * hem * (1 - 0.35 * crease);
  };

  it('シワ・影の濃淡が、ほとんど消える', () => {
    const px = cloth([190, 120, 110], messy);
    const before = spread(px, 10, W - 10, 10, H - 10);
    pullToBase(px, W, H, all(), { scale: 2 });
    const after = spread(px, 10, W - 10, 10, H - 10);
    expect(before).toBeGreaterThan(15);
    expect(after).toBeLessThan(before * 0.3);
  });

  it('地の色（中央値）は変わらない', () => {
    const px = cloth([190, 120, 110], messy);
    pullToBase(px, W, H, all(), { scale: 2 });
    let r = 0;
    let g = 0;
    let b = 0;
    for (let i = 0; i < W * H; i++) {
      r += px[i * 4];
      g += px[i * 4 + 1];
      b += px[i * 4 + 2];
    }
    // 赤:緑:青 の比が、もとの布（190:120:110）から大きくずれない
    expect(r / g).toBeGreaterThan((190 / 120) * 0.9);
    expect(r / g).toBeLessThan((190 / 120) * 1.1);
    expect(b / g).toBeGreaterThan((110 / 120) * 0.9);
    expect(b / g).toBeLessThan((110 / 120) * 1.1);
  });

  it('ロゴ・切り替えのように地の色と大きく違うところは残る', () => {
    const logo = (x: number, y: number): [number, number, number] | undefined =>
      x >= 60 && x < 100 && y >= 60 && y < 90 ? [30, 160, 40] : undefined;
    const px = cloth([190, 120, 110], messy, 0, logo);
    const i = (85 * W + 80) * 4;
    const g0 = px[i + 1];
    pullToBase(px, W, H, all(), { scale: 2 });
    // 緑のロゴの中心は、緑のまま（緑 > 赤）
    expect(px[i + 1]).toBeGreaterThan(px[i] + 30);
    expect(px[i + 1]).toBeGreaterThan(g0 * 0.7);
  });

  it('とても暗い印（首の中・濃い刺しゅう）は、影として明るくしない', () => {
    const dark = (x: number, y: number): [number, number, number] | undefined =>
      x >= 60 && x < 100 && y >= 60 && y < 90 ? [12, 8, 8] : undefined;
    const px = cloth([190, 120, 110], messy, 0, dark);
    pullToBase(px, W, H, all(), { scale: 2 });
    expect(luma(px, 75 * W + 80)).toBeLessThan(60);
  });

  it('服でない画素（valid が 0）は変えない', () => {
    const px = cloth([190, 120, 110], messy);
    const valid = all();
    for (let x = 0; x < 20; x++) valid[50 * W + x] = 0;
    const before = Array.from(px.slice((50 * W + 5) * 4, (50 * W + 5) * 4 + 4));
    pullToBase(px, W, H, valid, { scale: 2 });
    expect(Array.from(px.slice((50 * W + 5) * 4, (50 * W + 5) * 4 + 4))).toEqual(before);
  });

  it('strength 0 のときは何も変えない・ごく小さい／空の絵でも落ちない', () => {
    const px = cloth([190, 120, 110], messy);
    const copy = new Uint8ClampedArray(px);
    pullToBase(px, W, H, all(), { strength: 0 });
    expect(px).toEqual(copy);
    expect(() =>
      pullToBase(new Uint8ClampedArray(3 * 3 * 4), 3, 3, new Uint8Array(9).fill(1)),
    ).not.toThrow();
    expect(() =>
      pullToBase(new Uint8ClampedArray(W * H * 4), W, H, new Uint8Array(W * H)),
    ).not.toThrow();
  });
});

describe('dropFaintMarks', () => {
  const at = (px: Uint8ClampedArray, x: number, y: number) => luma(px, y * W + x);
  it('無地の布に残った細い線と薄い跡は消し、ロゴとボタンは残す', () => {
    const px = cloth(
      [140, 138, 138],
      () => 1,
      0.01,
      (x, y) => {
        if (x === 30 && y > 20 && y < 90) return [70, 69, 69]; // 折り目の細い線
        if (x > 100 && x < 120 && y > 20 && y < 40) return [120, 118, 118]; // 薄い跡
        if (x > 60 && x < 90 && y > 100 && y < 120) return [250, 250, 250]; // 白いロゴ
        if ((x - 120) ** 2 + (y - 150) ** 2 < 16) return [20, 20, 20]; // ボタン
        return undefined;
      },
    );
    dropFaintMarks(px, W, H, all());
    const base = at(px, 10, 180);
    expect(Math.abs(at(px, 30, 50) - base)).toBeLessThan(8);
    expect(Math.abs(at(px, 110, 30) - base)).toBeLessThan(8);
    expect(at(px, 75, 110)).toBeGreaterThan(240);
    expect(at(px, 61, 101)).toBeGreaterThan(240);
    expect(at(px, 120, 150)).toBeLessThan(30);
  });

  it('えりの内側から写りこんだタグの切れはしは消し、胸のロゴは残す', () => {
    const px = cloth(
      [230, 232, 238],
      () => 1,
      0.01,
      (x, y) => {
        if (Math.abs(x - W * 0.55) < 4 && Math.abs(y - H * 0.08) < 4) return [20, 20, 20];
        if (Math.abs(x - W * 0.55) < 9 && Math.abs(y - H * 0.35) < 9) return [20, 20, 20];
        return undefined;
      },
    );
    dropFaintMarks(px, W, H, all(), { neck: 0.16 });
    expect(at(px, Math.round(W * 0.55), Math.round(H * 0.08))).toBeGreaterThan(200);
    expect(at(px, Math.round(W * 0.55), Math.round(H * 0.35))).toBeLessThan(40);
  });

  it('上着の前のまん中の、写真に写ったファスナーの線は消し、ボタンは残す', () => {
    const px = cloth(
      [30, 36, 48],
      () => 1,
      0.01,
      (x, y) => {
        if (Math.abs(x - W * 0.47) < 2 && y > H * 0.3 && y < H * 0.6) return [220, 220, 220];
        if ((x - W * 0.5) ** 2 + (y - H * 0.8) ** 2 < 16) return [220, 220, 220];
        return undefined;
      },
    );
    dropFaintMarks(px, W, H, all(), { zip: 0.5 });
    expect(at(px, Math.round(W * 0.47), Math.round(H * 0.45))).toBeLessThan(60);
    expect(at(px, Math.round(W * 0.5), Math.round(H * 0.8))).toBeGreaterThan(180);
  });
});
