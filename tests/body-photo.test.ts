// 服の写真から模様を作る計算（切り抜きのならし・生地の見本の選び方・胴の範囲）
import { describe, expect, it } from 'vitest';
import {
  bodyRange,
  cleanMask,
  clothFill,
  dilate,
  dropBackground,
  dropHemGaps,
  erode,
  hangingTags,
  neckHeight,
  palette,
  pickSquare,
  planSwatches,
  type Shot,
} from '../src/body/photoMask';

type RGB = [number, number, number];

/** 合成の写真。paint(x, y) が色を返す */
function shot(w: number, h: number, paint: (x: number, y: number) => RGB): Shot {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const [r, g, b] = paint(x, y);
      const i = (y * w + x) * 4;
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = 255;
    }
  return { width: w, height: h, data };
}

function maskOf(w: number, h: number, inside: (x: number, y: number) => boolean): Uint8Array {
  const m = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) m[y * w + x] = inside(x, y) ? 1 : 0;
  return m;
}

const count = (m: Uint8Array) => m.reduce((a, v) => a + v, 0);
const dist = (a: RGB, b: RGB) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** T シャツの形：胴（x 30〜69、y 10〜89）と、肩から出る袖（y 10〜34） */
const tee = (x: number, y: number) =>
  (x >= 30 && x <= 69 && y >= 10 && y <= 89) || (x >= 10 && x <= 89 && y >= 10 && y <= 34);

describe('切り抜きのならし', () => {
  it('けずる・ふくらませる・小さなかけらを捨てる', () => {
    const w = 30;
    const sq = maskOf(w, w, (x, y) => x >= 5 && x < 15 && y >= 5 && y < 15);
    expect(count(erode(sq, w, w, 1))).toBe(8 * 8);
    expect(count(dilate(sq, w, w, 1))).toBe(12 * 12);
    const withSpeck = sq.slice();
    withSpeck[25 * w + 25] = 1;
    const clean = cleanMask(withSpeck, w, w, 1);
    expect(clean[25 * w + 25]).toBe(0);
    expect(clean[10 * w + 10]).toBe(1);
  });
});

describe('切り抜きに残った背景を外す', () => {
  const w = 100;
  const gray: RGB = [200, 200, 205];
  const navy: RGB = [30, 40, 90];
  // 袖と胴のすき間（床が見えている）と、すその下の床の影
  const gap = (x: number, y: number) => x >= 26 && x <= 29 && y >= 20 && y <= 34;
  const shade = (x: number, y: number) => y >= 87 && y <= 89 && x >= 30 && x <= 69;
  const mask = maskOf(w, w, tee);
  const paint =
    (dot: RGB) =>
    (x: number, y: number): RGB => {
      if (!tee(x, y) || gap(x, y)) return gray;
      if (shade(x, y)) return [130, 130, 133];
      return Math.hypot(x - 50, y - 50) < 6 ? dot : navy;
    };

  it('袖と胴のすき間の床と、すその影になった床を外し、服は残す', () => {
    const out = dropBackground(shot(w, w, paint(navy)), mask, true);
    expect(out[27 + 28 * w]).toBe(0);
    expect(out[50 + 88 * w]).toBe(0);
    expect(out[50 + 50 * w]).toBe(1);
    expect(count(mask) - count(out)).toBeLessThan(4 * 15 + 3 * 40 + 60);
    // もとの切り抜きは変えない
    expect(mask[27 + 28 * w]).toBe(1);
  });

  it('無地の服でも、胸の真ん中の白いロゴは消さない', () => {
    const out = dropBackground(shot(w, w, paint(gray)), mask, true);
    expect(out[50 + 50 * w]).toBe(1);
    expect(out[27 + 28 * w]).toBe(0);
  });

  it('ロゴの文字が横に長く並んでいても、両はしの字を消さない', () => {
    // 5画素ごとに並ぶ文字（x 32〜67）。はしの字は胴の真ん中から離れている
    const letter = (x: number, y: number) =>
      y >= 40 && y <= 45 && x >= 32 && x <= 67 && (x - 32) % 5 < 4;
    const img = shot(w, w, (x, y) => (letter(x, y) ? gray : paint(navy)(x, y)));
    const small = maskOf(w, w, (x, y) => tee(x, y) && x >= 25 && x <= 74);
    const out = dropBackground(img, small, true);
    for (const x of [33, 48, 63]) expect(out[x + 42 * w]).toBe(1);
    expect(out[27 + 28 * w]).toBe(0);
  });

  it('柄のある服の、背景に似た色の柄は消さない', () => {
    const out = dropBackground(shot(w, w, paint(gray)), mask, false);
    expect(out[50 + 50 * w]).toBe(1);
  });
});

describe('胴の範囲', () => {
  it('T シャツの胴（袖を除いた部分）を見つける', () => {
    const m = maskOf(100, 100, tee);
    const [u0, u1] = bodyRange(m, 100, 10, 89, 10, 89);
    // 胴は服の範囲（x 10〜89）の 20/80〜60/80
    expect(u0).toBeCloseTo(20 / 80, 1);
    expect(u1).toBeCloseTo(60 / 80, 1);
  });

  it('片方の袖が胴にくっついて写っていても、胴の中心はずれない', () => {
    // 左の袖が下まで垂れて、胴と見分けがつかない
    const m = maskOf(100, 100, (x, y) => tee(x, y) || (x >= 18 && x <= 29 && y >= 10 && y <= 80));
    const [u0, u1] = bodyRange(m, 100, 10, 89, 10, 89);
    const center = (u0 + u1) / 2;
    expect(center).toBeCloseTo(0.5, 1);
    expect(u1 - u0).toBeLessThan(0.62);
  });
});

describe('生地の見本の選び方', () => {
  const NAVY: RGB = [30, 40, 90];
  const WHITE: RGB = [240, 240, 236];

  it('ボーダーの服は、2色とも地の色として見つける', () => {
    const img = shot(80, 80, (_x, y) => (Math.floor(y / 4) % 2 ? NAVY : WHITE));
    const m = maskOf(80, 80, (x, y) => x >= 10 && x < 70 && y >= 10 && y < 70);
    const pal = palette(m, img, [10, 69, 10, 69])!;
    const mains = pal.centers.filter((_, i) => pal.main[i]);
    expect(mains.some((c) => dist(c, NAVY) < 30)).toBe(true);
    expect(mains.some((c) => dist(c, WHITE) < 30)).toBe(true);
  });

  it('胸の大きなプリントを避けて、無地のところを取る', () => {
    const BLUE: RGB = [60, 90, 140];
    const RED: RGB = [200, 40, 40];
    const print = (x: number, y: number) => x >= 35 && x < 65 && y >= 30 && y < 60;
    const img = shot(100, 100, (x, y) => (print(x, y) ? RED : tee(x, y) ? BLUE : WHITE));
    const m = maskOf(100, 100, tee);
    const sq = pickSquare(m, img, [10, 89, 10, 89], [30, 24, 18, 12], {
      allow: (x) => x >= 30 && x <= 69,
      background: WHITE,
    })!;
    expect(sq).toBeDefined();
    expect(dist(sq.mean, BLUE)).toBeLessThan(15);
    // 四角がプリントと重ならない
    const h = sq.side / 2;
    const overlaps = sq.cx + h > 35 && sq.cx - h < 65 && sq.cy + h > 30 && sq.cy - h < 60;
    expect(overlaps).toBe(false);
  });

  it('切り抜きが少し太くて背景が服に入っていても、背景の色をまぜない', () => {
    const GRAY: RGB = [120, 120, 126];
    // 服は x 20〜59 だが、切り抜きは右に 4 画素はみ出している
    const img = shot(80, 100, (x, y) => (x >= 20 && x < 60 && y >= 5 && y < 95 ? GRAY : WHITE));
    const m = maskOf(80, 100, (x, y) => x >= 20 && x < 64 && y >= 5 && y < 95);
    const sq = pickSquare(m, img, [20, 63, 5, 94], [40, 30, 20], { background: WHITE })!;
    expect(dist(sq.mean, GRAY)).toBeLessThan(6);
  });
});

describe('模様づくりの計画', () => {
  const WHITE: RGB = [242, 242, 240];

  it('ボーダーの T シャツは、袖も同じ生地として扱う（袖の見本を別に取らない）', () => {
    const NAVY: RGB = [30, 40, 90];
    const img = shot(100, 100, (x, y) =>
      !tee(x, y) ? WHITE : Math.floor(y / 5) % 2 ? NAVY : [235, 232, 225],
    );
    const plan = planSwatches(img, maskOf(100, 100, tee), 'upper');
    expect(plan.body).toBeDefined();
    expect(plan.sleeve).toBeUndefined();
  });

  it('袖だけ色が違う服は、袖の見本を別に取る', () => {
    const CREAM: RGB = [225, 215, 190];
    const BLACK: RGB = [25, 25, 28];
    const img = shot(100, 100, (x, y) => (!tee(x, y) ? WHITE : x >= 30 && x <= 69 ? CREAM : BLACK));
    const plan = planSwatches(img, maskOf(100, 100, tee), 'upper');
    expect(dist(plan.body!.mean, CREAM)).toBeLessThan(15);
    expect(plan.sleeve).toBeDefined();
    expect(dist(plan.sleeve!.mean, BLACK)).toBeLessThan(15);
  });

  it('胸に大きなプリントがあって袖が無地なら、袖から見本を取る', () => {
    const NAVY: RGB = [28, 38, 80];
    const GREEN: RGB = [40, 190, 180];
    // 胴はプリントで埋まり、地は肩のあたりと、プリントのすき間に細く見える
    const img = shot(100, 100, (x, y) =>
      !tee(x, y) ? WHITE : x >= 30 && x <= 69 && y > 22 && x % 9 < 5 ? GREEN : NAVY,
    );
    const plan = planSwatches(img, maskOf(100, 100, tee), 'upper');
    expect(dist(plan.body!.mean, NAVY)).toBeLessThan(15);
    // ボーダーは袖にも柄があるので、胴から取る
    const border = shot(100, 100, (x, y) => (!tee(x, y) ? WHITE : y % 9 < 5 ? GREEN : NAVY));
    expect(planSwatches(border, maskOf(100, 100, tee), 'upper').body!.cx).toBeGreaterThan(30);
  });

  it('切り抜きがなくても、写真の真ん中あたりから見本を取る', () => {
    const img = shot(60, 60, () => [90, 120, 80]);
    const plan = planSwatches(img, undefined, 'lower');
    expect(plan.body).toBeDefined();
    expect(plan.bodyU).toEqual([0, 1]);
  });
});

describe('えりから垂れ下がる値札', () => {
  // 紺に細い白い線のチェック（線は 1 画素、12 画素おき）
  const NAVY: RGB = [28, 38, 80];
  const LINE: RGB = [225, 225, 220];
  const check = (x: number, y: number): RGB => (x % 12 === 0 || y % 12 === 0 ? LINE : NAVY);
  const W = 120;
  const H = 160;
  const cloth = shot(W, H, check);
  /** えりのところ（上から 20 画素まで） */
  const seed = Float32Array.from({ length: W * H }, (_, i) => (Math.floor(i / W) < 20 ? 1 : 0));
  /** 調べる範囲（上半分） */
  const region = maskOf(W, H, (_, y) => y < 80);
  const has = (m: Uint8Array, x: number, y: number) => m[y * W + x] === 1;

  it('えりにつながる白い値札は見つけ、胸の白いワッペンと、下まで続く白い前立ては残す', () => {
    const photo = shot(W, H, (x, y) => {
      // 値札：えりから胸へ垂れ下がる（y 12〜45）
      if (x >= 50 && x <= 62 && y >= 12 && y <= 45) return [240, 238, 232];
      // 胸のワッペン（えりにつながっていない）
      if (x >= 85 && x <= 100 && y >= 40 && y <= 55) return [240, 238, 232];
      // 前立て：えりから下まで続く
      if (x >= 20 && x <= 26 && y >= 10) return [240, 238, 232];
      return check(x, y);
    });
    const tags = hangingTags(photo, cloth, seed, region);
    expect(has(tags, 56, 30)).toBe(true);
    expect(has(tags, 56, 44)).toBe(true);
    expect(has(tags, 92, 47)).toBe(false);
    expect(has(tags, 23, 50)).toBe(false);
    // チェックの白い線は生地のうち
    expect(has(tags, 36, 60)).toBe(false);
  });

  it('値札のない服では、何も見つけない', () => {
    const tags = hangingTags(shot(W, H, check), cloth, seed, region);
    expect(count(tags)).toBe(0);
  });
});

describe('首の筒の高さ', () => {
  const box: [number, number, number, number] = [10, 89, 0, 99];
  const range: [number, number] = [0.25, 0.75];
  it('タートルネックは高く、丸首は 0 に近い', () => {
    const turtle = maskOf(100, 100, (x, y) => tee(x, y) || (x >= 43 && x <= 56 && y < 10));
    expect(neckHeight(turtle, 100, box, range)).toBeGreaterThan(0.2);
    expect(neckHeight(maskOf(100, 100, tee), 100, [10, 89, 10, 89], range)).toBe(0);
  });
  it('細いハンガーのフックは数えない', () => {
    const hook = maskOf(100, 100, (x, y) => tee(x, y) || (x >= 49 && x <= 50 && y < 10));
    expect(neckHeight(hook, 100, box, range)).toBe(0);
  });
});

describe('すその暗いところ', () => {
  const W = 100;
  const run = (dark: (x: number, y: number) => boolean) => {
    const s = shot(W, W, (x, y) => (dark(x, y) ? [20, 20, 20] : [150, 150, 150]));
    const valid = new Uint8Array(W * W).fill(1);
    dropHemGaps(s.data, W, W, valid);
    return valid;
  };
  it('前の開きの、縦に長い暗いところを外す', () => {
    const v = run((x, y) => x >= 50 && x <= 53 && y >= 80);
    expect(v[51 + 90 * W]).toBe(0);
    expect(v[20 + 90 * W]).toBe(1);
  });
  it('すそのリブのような横に長いものと、胸の暗いところは残す', () => {
    expect(run((_x, y) => y >= 94)[50 + 97 * W]).toBe(1);
    expect(run((x, y) => x >= 50 && x <= 53 && y >= 30 && y <= 50)[51 + 40 * W]).toBe(1);
  });
});

describe('clothFill', () => {
  // 左半分に服（赤と青のしま）、右半分は写っていない（まわりの色でぼかしてうめたあと）
  const W = 64;
  const tile = { width: 8, height: 8, data: new Uint8ClampedArray(8 * 8 * 4) };
  for (let i = 0; i < 64; i++)
    tile.data.set(i % 8 < 4 ? [200, 60, 60, 255] : [60, 60, 200, 255], i * 4);
  const make = (fill: number[]) => {
    const px = new Uint8ClampedArray(W * W * 4);
    const empty = new Uint8Array(W * W);
    for (let i = 0; i < W * W; i++) {
      const x = i % W;
      empty[i] = x >= 32 ? 1 : 0;
      px.set(x < 32 ? tile.data.subarray((x % 8) * 4, (x % 8) * 4 + 4) : [...fill, 255], i * 4);
    }
    clothFill(px, W, W, empty, tile, (u, v) => [(u * W) / 8, (v * W) / 8]);
    return (x: number) => [...px.subarray((20 * W + x) * 4, (20 * W + x) * 4 + 3)];
  };
  it('写っていないところに、生地の柄が続く', () => {
    const at = make([130, 60, 130]);
    expect(at(49)).toEqual([200, 60, 60]);
    expect(at(53)).toEqual([60, 60, 200]);
    expect(at(1)).toEqual([200, 60, 60]);
  });
  it('まわりの色が生地と大きく違うところ（別の布）は、うめない', () => {
    expect(make([250, 250, 250])(49)).toEqual([250, 250, 250]);
  });
});
