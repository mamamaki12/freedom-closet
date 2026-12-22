// 3Dのマネキンに服を着せた場面を作り、画像にしたり、指で回して見たりする。
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { COLORS } from '../domain/colors';
import { lookShape, type Neck } from '../domain/look';
import type { Profile } from '../domain/profile';
import { isPatterned, type Garment } from '../domain/types';
import { buildBody, buildGarment, Layers, prepareFigure, THREE, type Paint } from './model3d';
import { garmentMatte } from './cutout';
import { alignGrid, gridAt } from './align';
import type { SwatchMatch } from './garments';
import { loadShoe } from './shoe';
import { Sway } from './sway';
import { FABRIC_SPECS, fabricOf } from './fabric';
import { seedOf } from './drape';
import { patternTilt, plainCloth, seamlessTile, softenWrinkles } from './tile';
import { dropFaintMarks, flattenShading, pullToBase, SWATCH_PASSES } from './unwrinkle';
import {
  boxBlur,
  clothFill,
  columnSpans,
  dropBackground,
  dropHemGaps,
  erode,
  flattenLight,
  garmentMask,
  hangingTags,
  matteMask,
  neckHeight,
  planSwatches,
  pushPullFill,
  shoulderTop,
  type PhotoKind,
} from './photoMask';
import type { BodyScan } from './types';

export type { PhotoKind };

// ---------- 服の写真から模様を作る ----------

/** 服の部分が写真のほどよい割合なら、切り抜きはうまくいっている */
function plausible(mask: Uint8Array, w: number, h: number): boolean {
  let c = 0;
  for (const v of mask) c += v;
  return c > w * h * 0.12 && c < w * h * 0.97;
}

/**
 * シワの濃淡をならすときの、シワとみなす明るさの差の幅にかける倍率。
 * 無地の服は柄を守る必要がないので広く、柄のある服は、うすいプリントやボーダーのふちを残すため狭くする
 */
const SOLID_SHADING_RANGE = 1.5;
const PATTERNED_SHADING_RANGE = 0.5;

/** 首の筒が、胴の幅のこの割合より高く立っていれば、タートルネックとみなす */
const HIGH_NECK = 0.11;

const perRef = (size: [number, number], ref: number): [number, number] => [
  size[0] / ref,
  size[1] / ref,
];

function canvasOf(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

/** 長い計算の合間に、画面の処理（タップ・スクロール・描き直し）へいったん渡す */
const breathe = () => new Promise<void>((resolve) => setTimeout(resolve));

/**
 * 服の写真から、1枚貼る用（服の範囲いっぱいに、背景はまわりの服の色で埋める）と、
 * 敷き詰める用の生地の見本（胴・袖）を作る。
 * 切り抜きは端末の中の切り抜きAI（cutout.ts）。使えないときは写真のふちの色から決める。
 */
export async function garmentTextures(
  photo: Blob,
  color: string,
  opts: { kind?: PhotoKind; matte?: boolean; neck?: Neck; solid?: boolean; outer?: boolean } = {},
): Promise<Omit<Paint, 'color'>> {
  const kind = opts.kind ?? 'upper';
  const shadingRange = opts.solid ? SOLID_SHADING_RANGE : PATTERNED_SHADING_RANGE;
  const bmp = await createImageBitmap(photo);
  const S = 192;
  const k = Math.min(1, S / Math.max(bmp.width, bmp.height));
  const w = Math.max(8, Math.round(bmp.width * k));
  const h = Math.max(8, Math.round(bmp.height * k));
  const small = canvasOf(w, h);
  const sctx = small.getContext('2d', { willReadFrequently: true })!;
  sctx.drawImage(bmp, 0, 0, w, h);
  const img = sctx.getImageData(0, 0, w, h);
  let mask: Uint8Array | undefined;
  if (opts.matte !== false) {
    const p = await garmentMatte(bmp, w, h).catch(() => undefined);
    if (p) {
      const m = matteMask(p, w, h);
      if (plausible(m, w, h)) mask = m;
    }
  }
  if (!mask) {
    const m = garmentMask(img);
    if (plausible(m, w, h)) mask = m;
  }
  /** 背景を外す前の切り抜き（前の開きのすき間などでちぎれないので、すその幅はこちらで測る） */
  const outline = mask;
  if (mask) {
    const m = dropBackground(img, mask, !!opts.solid);
    if (plausible(m, w, h)) mask = m;
  }
  await breathe();
  const ok = !!mask;
  const plan = planSwatches(img, mask, kind);
  const [x0, x1, y0, y1] = plan.box;
  const bw = x1 - x0 + 1;
  const bh = y1 - y0 + 1;

  // 1枚貼る用：服の範囲を枠いっぱいに（縦横比は服の形＝3Dの側で決まるので、ここでは合わせない）。
  // 模様が細かく残るように元の写真から切り出し、背景は透明にしてから、まわりの服の色で埋める
  const whole = canvasOf(512, 640);
  const cut = canvasOf(whole.width, whole.height);
  const cctx = cut.getContext('2d')!;
  cctx.imageSmoothingQuality = 'high';
  cctx.drawImage(bmp, x0 / k, y0 / k, bw / k, bh / k, 0, 0, cut.width, cut.height);
  const wctx = whole.getContext('2d', { willReadFrequently: true })!;
  wctx.imageSmoothingQuality = 'high';
  /** 列ごとの、服が写っている上端と下端（1枚貼る用に、この間を枠の高さいっぱいに伸ばした） */
  let spans: [Float32Array, Float32Array] | undefined;
  /** 柄のある服の、写真に服が写っていないところ（1枚貼る用の画素ごと） */
  let empty: Uint8Array | undefined;
  if (ok) {
    // 切り抜きのふちには背景が 1 画素ほどまざるので、少し内側で切る
    const edge = erode(mask!, w, h, 1);
    const mc = canvasOf(w, h);
    const mctx = mc.getContext('2d')!;
    const md = mctx.createImageData(w, h);
    for (let i = 0; i < edge.length; i++) md.data[i * 4 + 3] = edge[i] ? 255 : 0;
    mctx.putImageData(md, 0, 0);
    cctx.globalCompositeOperation = 'destination-in';
    cctx.drawImage(mc, x0, y0, bw, bh, 0, 0, cut.width, cut.height);
    // 列ごとに、服が写っている上端〜下端を枠の高さいっぱいに伸ばす。
    // すその丸みやえりのくぼみで空く部分が出ないようにする。
    // ただし、服の高さの 4 分の 3 より短い列（ワンピースのすその広がり・袖）は伸ばさない（模様が縦に流れて見えるため）。
    // 空いたところは、あとでまわりの服の色で埋める
    const [rawTop] = columnSpans(mask!, w, x0, x1, y0, y1);
    // 下端は、背景を外す前の切り抜きで測る（外したときに裾が欠けると、となりの列と伸ばし方が変わり、ロゴの字がずれるため）
    const [, bottom] = columnSpans(outline!, w, x0, x1, y0, y1);
    // 上に着る服は、首のところ（えり・ハンガー・えりぐりから見える裏）を肩の線で切る
    const top = kind === 'upper' ? shoulderTop(rawTop, plan.bodyU) : rawTop;
    spans = [top, bottom];
    for (let dx = 0; dx < whole.width; dx++) {
      const X = Math.min(x1, x0 + Math.floor(((dx + 0.5) / whole.width) * bw));
      const span = bottom[X - x0] - top[X - x0] + 1;
      if (span < bh * 0.75) {
        wctx.drawImage(cut, dx, 0, 1, cut.height, dx, 0, 1, whole.height);
        continue;
      }
      const sy = ((top[X - x0] - y0) / bh) * cut.height;
      const sh = (span / bh) * cut.height;
      wctx.drawImage(cut, dx, sy, 1, sh, dx, 0, 1, whole.height);
    }
    // ふちの半透明のところは背景の色がまざっているので、透明にしてから埋める（服のまわりに白いふちが出ないように）
    const data = wctx.getImageData(0, 0, whole.width, whole.height);
    for (let i = 3; i < data.data.length; i += 4) data.data[i] = data.data[i] >= 240 ? 255 : 0;
    // 床に置いた写真のシワ・折り目の濃淡をならす（着たときは違う形のシワになるので、写真のものは残さない）
    const onCloth = new Uint8Array(whole.width * whole.height);
    for (let i = 0; i < onCloth.length; i++) onCloth[i] = data.data[i * 4 + 3] ? 1 : 0;
    await breathe();
    flattenShading(data.data, whole.width, whole.height, onCloth, { range: shadingRange });
    await breathe();
    if (opts.solid && kind === 'upper') {
      dropHemGaps(data.data, whole.width, whole.height, onCloth);
      for (let i = 0; i < onCloth.length; i++) if (!onCloth[i]) data.data[i * 4 + 3] = 0;
    }
    // 無地の服には柄がないので、残った大きな影・シワ・ハイライトは、地の色の濃淡として地の色へ寄せる
    if (opts.solid) {
      pullToBase(data.data, whole.width, whole.height, onCloth, { scale: 2, darkTol: 1.4 });
      dropFaintMarks(data.data, whole.width, whole.height, onCloth, {
        neck: kind === 'upper' ? 0.16 : 0,
        zip: opts.outer ? (plan.bodyU[0] + plan.bodyU[1]) / 2 : undefined,
      });
    }
    if (!opts.solid) empty = onCloth.map((v) => 1 - v);
    pushPullFill(data.data, whole.width, whole.height);
    wctx.putImageData(data, 0, 0);
  } else {
    wctx.fillStyle = color;
    wctx.fillRect(0, 0, whole.width, whole.height);
    wctx.drawImage(cut, 0, 0);
  }

  // 写真に写った光のむら（明るい側・暗い側、ハンガーの影）を弱める。3Dのしわと光で陰影を付けるので、
  // 写真の陰影が残ると二重になり、つやのある布のように見える。柄が消えないよう、ゆるやかなむらだけを半分ほど。
  // 無地の服は、写真に写ったしわの陰も半分にする（濃いロゴや縫い目のような、はっきりした濃淡は残す）
  if (ok) evenLight(wctx, whole.width, whole.height, opts.solid ? 0.6 : 0.35, opts.solid ? 0.5 : 0);

  // 生地の見本が見つからない（切り抜きに失敗した）ときは、服の範囲の左上寄りの四角
  const short = Math.min(bw, bh);
  const bodySq = plan.body ?? {
    cx: (x0 + x1) / 2 - bw * 0.12,
    cy: y0 + bh * 0.3,
    side: short * 0.3,
    mean: undefined,
  };
  const sleeveSq = plan.sleeve;
  /**
   * 生地の見本：ボーダーやチェックの傾きを直して取り、光のむらをならし、
   * 折り返さずにそのまま並べてもつなぎ目が見えない模様にする（tile.ts）。
   * size は、できた模様1枚が写真（縮小したもの）の何画素ぶんか [横, 縦]
   */
  const swatchOf = (sq: { cx: number; cy: number; side: number }) => {
    const N = 128;
    const c = canvasOf(N, N);
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    ctx.imageSmoothingQuality = 'high';
    const draw = (tilt: number, side: number) => {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, N, N);
      ctx.translate(N / 2, N / 2);
      ctx.rotate(-tilt);
      ctx.scale((N * k) / side, (N * k) / side);
      ctx.translate(-sq.cx / k, -sq.cy / k);
      ctx.drawImage(bmp, 0, 0);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    };
    draw(0, sq.side);
    // 無地の服は、傾きを直す縞も柄もない（シワの筋を縞と見まちがえないように、探さない）
    const tilt = opts.solid ? 0 : patternTilt(ctx.getImageData(0, 0, N, N));
    // 傾けて取る四角は、もとの四角の中に収まる大きさにする（まわりの背景や別の柄が入らないように）
    const side = sq.side / (Math.abs(Math.cos(tilt)) + Math.abs(Math.sin(tilt)));
    if (tilt !== 0) draw(tilt, side);
    const d = ctx.getImageData(0, 0, N, N);
    // 見本に写ったシワ・折り目の濃淡もならしてから、光のむらをならす
    flattenShading(d.data, N, N, new Uint8Array(N * N).fill(1), {
      passes: SWATCH_PASSES,
      range: shadingRange,
    });
    // 敷き詰める見本は、小さな影や糸くずも、くり返すと模様に見える。無地なら色の差が大きくてもすべて地の色へ寄せる
    if (opts.solid)
      pullToBase(d.data, N, N, new Uint8Array(N * N).fill(1), {
        scale: 1,
        lumTol: 9,
        chromaTol: 9,
      });
    flattenLight(d.data, N, 18);
    const t = seamlessTile(d);
    // 無地の生地は、見本に入ったしわや折り目を弱める（敷き詰めると同じしわがくり返して柄に見える）
    if (plainCloth(d, opts.solid)) softenWrinkles(t);
    const out = canvasOf(t.width, t.height);
    const octx = out.getContext('2d')!;
    const od = octx.createImageData(t.width, t.height);
    od.data.set(t.data);
    octx.putImageData(od, 0, 0);
    return {
      canvas: out,
      tile: t,
      size: [(side * t.width) / N, (side * t.height) / N] as [number, number],
      /** 見本を取った四角のまん中（写真の cx, cy）が、できた模様のどこか（模様の座標。上が 1） */
      center: [N / 2 / t.width, 1 - N / 2 / t.height] as [number, number],
      /** 柄の傾きを直した角度（写真の柄は、この角度だけ右下がりに写っている） */
      tilt,
    };
  };
  await breathe();
  const swatch = swatchOf(bodySq);
  // 無地の服は、胴（写真を1枚貼る）と袖・えり（見本を敷き詰める）が同じ色になるように、見本の色を胴の色へそろえる
  // （写真の明るいところから見本を取ると、袖ぐりを境に色が変わって、エプロンを重ねたように見える）
  const shift =
    ok && opts.solid ? matchTone(swatch.canvas, swatch.tile, wctx, plan.bodyU) : [0, 0, 0];
  await breathe();
  const sleeve = sleeveSq ? swatchOf(sleeveSq) : undefined;
  bmp.close();
  // 3Dでえりを作る服は、写真のえりのところ（首のまわり）を生地の模様でうめる。
  // 写真のえりが胸に写ったまま、3Dのえりと二重に見えないように
  /** えりの下の胸が、生地の見本と同じ布か */
  let plainNeck = false;
  const base = opts.neck ? COLLAR_DEPTH[opts.neck] : undefined;
  // 無地のえり付きは、前立てとボタンも3Dで描くので、写真に写った前立ての開きも深めにうめる
  const depth = base && opts.solid && opts.neck === 'collar' ? { ...base, center: 0.36 } : base;
  if (ok && depth) {
    const W = whole.width;
    const H = whole.height;
    const cx = ((plan.bodyU[0] + plan.bodyU[1]) / 2) * W;
    const reach = ((plan.bodyU[1] - plan.bodyU[0]) / 2) * W * 0.36 * depth.width;
    const pat = canvasOf(W, H);
    const pctx = pat.getContext('2d', { willReadFrequently: true })!;
    const pattern = pctx.createPattern(swatch.canvas, 'repeat');
    if (pattern) {
      // 模様1枚の大きさを、写真を枠いっぱいにのばした倍率に合わせる
      const sx = (swatch.size[0] * W) / bw / swatch.canvas.width;
      const sy = (swatch.size[1] * H) / bh / swatch.canvas.height;
      pattern.setTransform(new DOMMatrix([sx, 0, 0, sy, 0, 0]));
      pctx.fillStyle = pattern;
      pctx.fillRect(0, 0, W, H);
      const pd = pctx.getImageData(0, 0, W, H);
      const wd = wctx.getImageData(0, 0, W, H);
      const feather = H * 0.02;
      /** えりのところ（生地でうめる割合） */
      const seed = new Float32Array(W * H);
      for (let y = 0; y < H; y++)
        for (let x = 0; x < W; x++) {
          const u = Math.abs(x - cx) / reach;
          if (u >= 1) continue;
          const d = H * (depth.side + (depth.center - depth.side) * (1 - u * u) ** 1.5);
          seed[y * W + x] = Math.min(1, Math.max(0, (d - y) / feather)) * Math.min(1, (1 - u) * 6);
        }
      // えりから胸へ垂れ下がる値札・名札も、生地でうめる（首のまわり：胴の幅の 6 割・上半分を調べる）
      const half = ((plan.bodyU[1] - plan.bodyU[0]) / 2) * W;
      const region = new Uint8Array(W * H);
      for (let y = 0; y < H * 0.5; y++)
        for (let x = 0; x < W; x++) if (Math.abs(x - cx) < half * 0.6) region[y * W + x] = 1;
      // 胸の色が見本とちがう服（切り替え・プリント）は、えりの下の色でうめると変なので、うめない。
      // えりのすぐ下（深さ〜+5%）の写真の色と、見本の色をくらべる
      const below = [0, 0, 0, 0];
      const mean = [0, 0, 0, 0];
      for (let y = 0; y < H; y++)
        for (let x = 0; x < W; x++) {
          const u = Math.abs(x - cx) / reach;
          if (u >= 1) continue;
          const d = H * (depth.side + (depth.center - depth.side) * (1 - u * u) ** 1.5);
          const i = (y * W + x) * 4;
          if (y > d + feather && y < d + feather + H * 0.05) {
            for (let c = 0; c < 3; c++) below[c] += wd.data[i + c];
            below[3]++;
          }
          for (let c = 0; c < 3; c++) mean[c] += pd.data[i + c];
          mean[3]++;
        }
      const off = Math.hypot(
        ...[0, 1, 2].map((c) => below[c] / Math.max(1, below[3]) - mean[c] / Math.max(1, mean[3])),
      );
      if (off > 150) seed.fill(0);
      else plainNeck = true;
      const tags = boxBlur(Float32Array.from(hangingTags(wd, pd, seed, region)), W, H, 2);
      for (let i = 0; i < W * H; i++) {
        const a = Math.max(seed[i], tags[i]);
        if (a <= 0) continue;
        for (let c = 0; c < 3; c++)
          wd.data[i * 4 + c] = wd.data[i * 4 + c] * (1 - a) + pd.data[i * 4 + c] * a;
      }
      wctx.putImageData(wd, 0, 0);
    }
  }
  // 見本を取ったところが、1枚貼る用の模様のどこに写っているか（列ごとに伸ばしたぶんも合わせて）。
  // 3Dで見本を写真の柄に重ねる（脇で写真から見本へ切り替えても、柄がずれて二重に見えないように）
  let swatchMatch: SwatchMatch | undefined;
  if (spans && plan.body) {
    const [top, bottom] = spans;
    /** 列 c の、1枚貼る用に伸ばした範囲（写真の上端と長さ） */
    const column = (c: number): [number, number] => {
      const i = Math.min(bw - 1, Math.max(0, c));
      const sp = bottom[i] - top[i] + 1;
      return sp >= bh * 0.75 ? [top[i], sp] : [y0, bh];
    };
    const [from, len] = column(Math.floor(bodySq.cx) - x0);
    // whole の座標 (u, v) の写真の位置は、列の上端から (1 - v) * 長さ下。見本は柄の傾きを直して取ってあるので、
    // 写真のずれ (dx, dy) は見本の (dx cos + dy sin, dy cos - dx sin)
    const [sw, sh] = swatch.size;
    const cos = Math.cos(swatch.tilt);
    const sin = Math.sin(swatch.tilt);
    const base = (u: number, v: number): [number, number] => {
      const f = u * bw - 0.5;
      const c = Math.floor(f);
      const [fa, la] = column(c);
      const [fb, lb] = column(c + 1);
      const t = f - c;
      const y = fa + (fb - fa) * t + (1 - v) * (la + (lb - la) * t);
      const dx = x0 + u * bw - bodySq.cx;
      const dy = y - bodySq.cy;
      return [
        swatch.center[0] + (dx * cos + dy * sin) / sw,
        swatch.center[1] - (dy * cos - dx * sin) / sh,
      ];
    };
    swatchMatch = {
      at: [(bodySq.cx - x0) / bw, 1 - (bodySq.cy - from) / len],
      tileAt: swatch.center,
      size: [sw / bw, sh / len],
      grid: alignGrid(
        wctx.getImageData(0, 0, whole.width, whole.height),
        swatch.tile,
        base,
        plan.bodyU,
      ),
    };
    if (empty) {
      await breathe();
      const { grid } = swatchMatch;
      const img = wctx.getImageData(0, 0, whole.width, whole.height);
      // 柄のシャツは、写真に写ったえり先が3Dのえりの下にのぞくので、そこも柄をそろえてうめる
      let cover: Float32Array | undefined;
      if (opts.neck === 'collar' && plainNeck) {
        const [W, H] = [whole.width, whole.height];
        const cx = ((plan.bodyU[0] + plan.bodyU[1]) / 2) * W;
        const reach = ((plan.bodyU[1] - plan.bodyU[0]) / 2) * W * 0.62;
        cover = new Float32Array(W * H);
        for (let i = 0; i < W * H; i++) {
          const u = Math.abs((i % W) - cx) / reach;
          const d = 0.34 * Math.sqrt(Math.max(0, 1 - u * u)) - Math.floor(i / W) / H;
          cover[i] = Math.min(1, Math.max(0, d / 0.03));
        }
      }
      clothFill(
        img.data,
        whole.width,
        whole.height,
        empty,
        swatch.tile,
        (u, v) => gridAt(grid!, u, v),
        cover,
      );
      wctx.putImageData(img, 0, 0);
    }
  }
  // 地の色：生地の見本の平均（背景は除く）
  const hex = (c: number[]) =>
    `#${c
      .map((v) =>
        Math.round(Math.min(255, Math.max(0, v)))
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')}`;
  const tone = ok && bodySq.mean ? hex(bodySq.mean.map((v, c) => v + shift[c])) : undefined;
  const tex = (c: HTMLCanvasElement) => {
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  };
  return {
    hemRatio: outline && kind === 'upper' ? hemRatio(outline, w, plan.box, plan.bodyU) : undefined,
    hemU: outline && kind === 'upper' ? hemRange(outline, w, plan.box) : undefined,
    whole: tex(whole),
    swatch: tex(swatch.canvas),
    sleeve: sleeve && tex(sleeve.canvas),
    bodyU: ok ? plan.bodyU : undefined,
    tone,
    tile: plan.refPx > 0 ? perRef(swatch.size, plan.refPx) : undefined,
    sleeveTile: sleeve && plan.refPx > 0 ? perRef(sleeve.size, plan.refPx) : undefined,
    swatchMatch,
    highNeck:
      !!outline && kind === 'upper' && neckHeight(outline, w, plan.box, plan.bodyU) > HIGH_NECK,
  };
}

/** 見本の平均の色を、1枚貼る用の写真の胴の色（中央値）へそろえる。ずらした量を返す（ちがいすぎる色は、別の生地なのでそのまま） */
function matchTone(
  canvas: HTMLCanvasElement,
  tile: { data: Uint8ClampedArray },
  whole: CanvasRenderingContext2D,
  [u0, u1]: [number, number],
): number[] {
  const { width: W, height: H } = whole.canvas;
  const x = Math.floor(u0 * W);
  const cloth = whole.getImageData(x, H * 0.2, Math.max(1, Math.ceil(u1 * W) - x), H * 0.6).data;
  const mid = (d: ArrayLike<number>, c: number) => {
    const v = new Uint8Array(d.length / 4);
    for (let i = 0; i < v.length; i++) v[i] = d[i * 4 + c];
    return v.sort()[v.length >> 1];
  };
  const by = [0, 1, 2].map((c) => mid(cloth, c) - mid(tile.data, c));
  if (Math.hypot(...by) > 70) return [0, 0, 0];
  const d = tile.data;
  for (let i = 0; i < d.length; i++) if (i % 4 < 3) d[i] += by[i % 4];
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(canvas.width, canvas.height);
  img.data.set(d);
  ctx.putImageData(img, 0, 0);
  return by;
}

/**
 * 写真の服の、すその広がり。すその幅を、上の基準の幅でわった値。
 * すそは下から 15% のうちいちばん広い行（ななめに置いた服でも、すそ全体を測れるように）。
 * 基準は、胴（袖を除く範囲）の高さ 30〜55% のうちいちばん細い行（ウエスト）。
 * パンツは、脚を開いて置いた写真だと幅が大きく出るので測らない
 */
function hemRatio(
  mask: Uint8Array,
  w: number,
  box: [number, number, number, number],
  bodyU: [number, number],
) {
  const [x0, x1, y0, y1] = box;
  const bw = x1 - x0 + 1;
  const bh = y1 - y0 + 1;
  const row = (y: number, xa: number, xb: number) => {
    let n = 0;
    for (let x = xa; x <= xb; x++) n += mask[y * w + x];
    return n;
  };
  const rows = (fa: number, fb: number, xa: number, xb: number) => {
    const out: number[] = [];
    for (let y = Math.round(y0 + fa * bh); y <= Math.min(y1, Math.round(y0 + fb * bh)); y++)
      out.push(row(y, xa, xb));
    return out;
  };
  const hem = Math.max(...rows(0.85, 0.98, x0, x1));
  const waist = Math.min(
    ...rows(0.3, 0.55, Math.round(x0 + bodyU[0] * bw), Math.round(x0 + bodyU[1] * bw)),
  );
  return waist > 4 ? hem / waist : undefined;
}

/**
 * 写真の横方向のうち、服のすそが写っている範囲（服の枠の幅を 0〜1 として）。
 * 下から 3〜12% の行の、いちばん長くつながったところ（脇に垂れた袖を除くため）の、中央値
 */
function hemRange(
  mask: Uint8Array,
  w: number,
  [x0, x1, y0, y1]: [number, number, number, number],
): [number, number] | undefined {
  const bw = x1 - x0 + 1;
  const bh = y1 - y0 + 1;
  const from: number[] = [];
  const to: number[] = [];
  for (let y = Math.round(y1 - 0.12 * bh); y <= y1 - 0.03 * bh; y++) {
    let best = [0, 0];
    let start = -1;
    for (let x = x0; x <= x1 + 1; x++) {
      const on = x <= x1 && mask[y * w + x];
      if (on && start < 0) start = x;
      if (on || start < 0) continue;
      if (x - start > best[1] - best[0]) best = [start, x];
      start = -1;
    }
    if (best[1] - best[0] < bw * 0.25) continue;
    from.push((best[0] - x0) / bw);
    to.push((best[1] - x0) / bw);
  }
  if (!from.length) return undefined;
  const mid = (a: number[]) => a.sort((p, q) => p - q)[a.length >> 1];
  return [mid(from), mid(to)];
}

/**
 * 写真の明るさのゆるやかなむらを、strength の割合だけならす（明るさだけ。色はそのまま）。
 * 1/4 に縮めた明るさを大きくぼかして、まわりの平均との比で直す。
 * wrinkle（0〜1）は、それより細かいしわの陰（数 mm〜数 cm）を弱める割合。まわりとの差が 2 割ほどまでのところだけ
 */
function evenLight(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  strength: number,
  wrinkle = 0,
) {
  const img = ctx.getImageData(0, 0, W, H);
  const d = img.data;
  const q = 4;
  const w = Math.ceil(W / q);
  const h = Math.ceil(H / q);
  const small = new Float32Array(w * h);
  const cnt = new Float32Array(w * h);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const j = Math.floor(y / q) * w + Math.floor(x / q);
      small[j] += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      cnt[j]++;
    }
  let mean = 0;
  for (let j = 0; j < w * h; j++) {
    small[j] /= cnt[j];
    mean += small[j];
  }
  mean /= w * h;
  const low = boxBlur(boxBlur(small, w, h, 10), w, h, 10);
  // しわの陰を弱めるときは、もとの大きさの明るさを少しだけぼかす（糸や編み目の細かいざらつきは残す）
  let mid: Float32Array | undefined;
  if (wrinkle > 0) {
    const L = new Float32Array(W * H);
    for (let i = 0; i < W * H; i++)
      L[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
    mid = boxBlur(L, W, H, 2);
  }
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      // となりの小さな格子とのあいだをなめらかに
      const fx = Math.min(w - 1.001, Math.max(0, x / q - 0.5));
      const fy = Math.min(h - 1.001, Math.max(0, y / q - 0.5));
      const x0 = Math.floor(fx);
      const y0 = Math.floor(fy);
      const tx = fx - x0;
      const ty = fy - y0;
      const sample = (a: Float32Array) =>
        (a[y0 * w + x0] * (1 - tx) + a[y0 * w + x0 + 1] * tx) * (1 - ty) +
        (a[(y0 + 1) * w + x0] * (1 - tx) + a[(y0 + 1) * w + x0 + 1] * tx) * ty;
      const l = sample(low);
      let k = Math.min(1.5, Math.max(0.7, (mean / Math.max(1, l)) ** strength));
      if (mid) {
        const md = Math.max(1, mid[y * W + x]);
        const dev = Math.abs(md / Math.max(1, l) - 1);
        const w2 = wrinkle * (1 - Math.min(1, Math.max(0, (dev - 0.45) / 0.3)));
        k *= (l / md) ** w2;
      }
      const i = (y * W + x) * 4;
      for (let c = 0; c < 3; c++) d[i + c] = Math.min(255, d[i + c] * k);
    }
  ctx.putImageData(img, 0, 0);
}

/**
 * 写真のえりのところ（枠の上のはしからの深さ。枠の高さに対する割合）。
 * center は首のまん中、side は首の付け根の少し外（width は首の付け根までの何倍の幅まで）
 */
const COLLAR_DEPTH: Partial<Record<Neck, { center: number; side: number; width: number }>> = {
  collar: { center: 0.19, side: 0.06, width: 1.45 },
  // 丸首でも、写真には後ろ身ごろの内側（えりの裏）が胸の上に写る
  crew: { center: 0.13, side: 0.04, width: 1.2 },
  v: { center: 0.2, side: 0.04, width: 1.1 },
  hood: { center: 0.12, side: 0.05, width: 1.4 },
  stand: { center: 0.07, side: 0.04, width: 1.3 },
  lapel: { center: 0.3, side: 0.06, width: 1.6 },
};

const paints = new WeakMap<Blob, Promise<Omit<Paint, 'color'>>>();

/** 服の写真から模様を作る（同じ写真は覚えておく） */
function paintFor(g: Garment): Promise<Paint> {
  const color = COLORS[g.color].hex;
  let p = paints.get(g.photo);
  if (!p) {
    const kind: PhotoKind =
      g.category === 'shoes' ? 'shoes' : g.category === 'bottoms' ? 'lower' : 'upper';
    const shape = lookShape(g);
    const neck = 'neck' in shape ? shape.neck : undefined;
    p = garmentTextures(g.photo, color, {
      kind,
      neck,
      solid: !isPatterned(g),
      outer: g.category === 'outer',
    }).catch(() => ({}));
    paints.set(g.photo, p);
  }
  const look = lookShape(g);
  const buttons =
    (look.kind === 'top' || look.kind === 'dress') && look.neck === 'collar' && !isPatterned(g);
  // 素材ごとの光り方・しわ。しわの形は服ごとに決まった乱数で、開くたびに同じになる
  return p.then((t) => ({
    ...t,
    color,
    cloth: FABRIC_SPECS[fabricOf(g)],
    seed: seedOf(g.id),
    pleats: /プリーツ/.test(g.subType),
    placket: buttons ? (/ポロ/.test(g.subType) ? 'half' : 'full') : undefined,
  }));
}

// ---------- 場面 ----------

/** 重ね着の順（下に着るものから） */
const ORDER = ['shoes', 'bottoms', 'onepiece', 'tops', 'outer'];

/** scale は背の高さ（1で枠いっぱい）。低い人は小さく見える */
export async function buildScene(
  scan: BodyScan,
  items: Garment[],
  scale = 1,
  profile: Profile = {},
  opts: { warp?: boolean; shoeModel?: boolean } = {},
): Promise<THREE.Scene> {
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight('#ffffff', '#b9ad9f', 0.7));
  const key = new THREE.DirectionalLight('#ffffff', 1.7);
  key.position.set(-1.1, 2.4, 2.2);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.camera.near = 0.5;
  key.shadow.camera.far = 6;
  // 影の範囲は床に落ちる影まで入るように広めに（狭いと影が四角く切れる）
  key.shadow.camera.left = key.shadow.camera.bottom = -1.3;
  key.shadow.camera.right = key.shadow.camera.top = 1.3;
  key.shadow.radius = 5;
  key.shadow.blurSamples = 8;
  key.shadow.bias = -0.0005;
  key.shadow.normalBias = 0.01;
  scene.add(key);
  const rim = new THREE.DirectionalLight('#ffffff', 0.6);
  rim.position.set(1.5, 1.4, -2);
  scene.add(rim);

  // 足もとの影（光の影と、やわらかい丸い影）
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(3, 3),
    new THREE.ShadowMaterial({ opacity: 0.18 }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);
  const blob = new THREE.Mesh(
    new THREE.CircleGeometry(0.2, 40),
    new THREE.MeshBasicMaterial({
      color: '#000000',
      transparent: true,
      opacity: 0.08,
      depthWrite: false,
    }),
  );
  blob.rotation.x = -Math.PI / 2;
  blob.scale.set(1, 0.55, 1);
  blob.position.y = 0.001;
  scene.add(blob);

  const fig = await prepareFigure(scan, profile, opts);
  const person = new THREE.Group();
  const shoes = items.find((g) => g.category === 'shoes');
  const shoeShape = shoes && lookShape(shoes);
  // 靴の3Dの型（スニーカー・革靴はスニーカーの型、ブーツはブーツの型）。読み込めないときは足の形から作る
  if (opts.shoeModel !== false && shoeShape?.kind === 'shoes') {
    if (shoeShape.style === 'boots') fig.boot = await loadShoe('boot').catch(() => undefined);
    else if (shoeShape.style !== 'sandals') fig.shoe = await loadShoe().catch(() => undefined);
  }
  person.add(
    buildBody(fig, {
      shoes: shoeShape?.kind === 'shoes' ? shoeShape.style : undefined,
    }),
  );
  const sorted = [...items].sort((a, b) => ORDER.indexOf(a.category) - ORDER.indexOf(b.category));
  // 下に着るものから順に着せ、上に着る服は下の服より外へ出す
  const layers = new Layers(fig.fit.marks.torsoCz);
  const sway = new Sway();
  // 写真の模様は先にまとめて頼む（切り抜きAIは別のスレッドなので、待つあいだに次の服の計算ができる）
  const paints = sorted.map(paintFor);
  for (const [i, g] of sorted.entries()) {
    const paint = await paints[i];
    await breathe();
    const shape = lookShape(g);
    if (shape.kind === 'top') {
      // 種類の名前（ニット・Tシャツなど）では分からないタートルネックは、写真の首の高さで見分ける
      if (shape.neck === 'crew' && paint.highNeck) shape.neck = 'stand';
      if (shape.neck === 'hood' && sorted.some((o) => o.category === 'outer'))
        shape.neck = 'hood-in';
    }
    person.add(buildGarment(fig, shape, paint, layers, sway));
  }
  scene.userData.sway = sway;
  person.scale.setScalar(scale);
  scene.add(person);
  return scene;
}

/** angle はまわりから見る向き（0 が正面、ラジアン） */
export function camera(aspect: number, angle = 0.21): THREE.PerspectiveCamera {
  const cam = new THREE.PerspectiveCamera(24, aspect, 0.1, 20);
  const r = 2.66;
  cam.position.set(Math.sin(angle) * r, 0.62, Math.cos(angle) * r);
  cam.lookAt(0, 0.5, 0);
  return cam;
}

let shared: THREE.WebGLRenderer | undefined;
const envs = new WeakMap<THREE.WebGLRenderer, THREE.Texture>();

export function webglAvailable(): boolean {
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch {
    return false;
  }
}

function setup(r: THREE.WebGLRenderer) {
  r.outputColorSpace = THREE.SRGBColorSpace;
  r.toneMapping = THREE.ACESFilmicToneMapping;
  r.toneMappingExposure = 1.0;
  r.shadowMap.enabled = true;
  r.shadowMap.type = THREE.VSMShadowMap;
  r.setClearColor(0x000000, 0);
}

/** 部屋の中のようなやわらかい光（映り込み）。描画装置ごとに1回だけ作る */
function environment(r: THREE.WebGLRenderer): THREE.Texture {
  let env = envs.get(r);
  if (!env) {
    const gen = new THREE.PMREMGenerator(r);
    env = gen.fromScene(new RoomEnvironment(), 0.04).texture;
    gen.dispose();
    envs.set(r, env);
  }
  return env;
}

/** 場面を1枚の画像（PNGのURL）にする。コーデの一覧で使う */
export async function snapshot(
  scene: THREE.Scene,
  width: number,
  height: number,
  angle?: number,
): Promise<string> {
  if (!shared) {
    shared = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      preserveDrawingBuffer: true,
    });
    setup(shared);
  }
  scene.environment = environment(shared);
  scene.environmentIntensity = 0.55;
  const cam = camera(width / height, angle);
  // 光り方の計算の準備（コンパイル）は、画面を止めずに待つ
  await shared.compileAsync(scene, cam);
  shared.setPixelRatio(1);
  shared.setSize(width, height, false);
  shared.render(scene, cam);
  return new Promise((resolve, reject) =>
    shared!.domElement.toBlob(
      (b) => (b ? resolve(URL.createObjectURL(b)) : reject(new Error('画像にできませんでした'))),
      'image/png',
    ),
  );
}

/** 指で回して見る。止めるときは返した関数を呼ぶ */
export function mountViewer(canvas: HTMLCanvasElement, scene: THREE.Scene): () => void {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true,
  });
  setup(renderer);
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
  scene.environment = environment(renderer);
  scene.environmentIntensity = 0.55;
  const cam = camera(1, 0);
  const controls = new OrbitControls(cam, canvas);
  controls.target.set(0, 0.5, 0);
  controls.enablePan = false;
  controls.minDistance = 1.2;
  controls.maxDistance = 4;
  controls.minPolarAngle = Math.PI * 0.2;
  controls.maxPolarAngle = Math.PI * 0.62;
  controls.enableDamping = true;
  controls.autoRotate = true;
  controls.autoRotateSpeed = 2.5;
  controls.addEventListener('start', () => (controls.autoRotate = false));
  // 服の揺れ：カメラが体のまわりを回るのを、体が逆に回ったとみなして、服のばねを動かす
  const sway = scene.userData.sway as Sway | undefined;
  const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  if (sway && calm) sway.idle = 0;
  let last = performance.now();
  let az = controls.getAzimuthalAngle();
  let frame = 0;
  const loop = () => {
    const now = performance.now();
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    // 自動で回るときは、速くなったり遅くなったりして、服がふわっと揺れるように（動きを減らす設定では一定）
    if (controls.autoRotate)
      controls.autoRotateSpeed = calm ? 2.5 : 2.5 * (1 + 0.85 * Math.sin((now / 1000) * 0.9));
    const { clientWidth: w, clientHeight: h } = canvas;
    if (
      canvas.width !== Math.round(w * renderer.getPixelRatio()) ||
      canvas.height !== Math.round(h * renderer.getPixelRatio())
    ) {
      renderer.setSize(w, h, false);
      cam.aspect = w / h;
      cam.updateProjectionMatrix();
    }
    controls.update(dt);
    if (sway && dt > 0) {
      const a = controls.getAzimuthalAngle();
      let d = a - az;
      d -= Math.PI * 2 * Math.round(d / (Math.PI * 2));
      az = a;
      sway.step(dt, -d / dt);
    }
    renderer.render(scene, cam);
    frame = requestAnimationFrame(loop);
  };
  loop();
  return () => {
    cancelAnimationFrame(frame);
    controls.dispose();
    renderer.dispose();
  };
}
