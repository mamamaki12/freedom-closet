// 3D の人体モデル（MakeHuman 由来）の読み込みと、体型への当てはめ、服の切り出し
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { garmentPieces, Layers, neighbors, smoothVertical, underwear } from '../src/body/garments';
import { blendFor, fitHuman, parseHuman, type Human } from '../src/body/human';
import { defaultScan } from '../src/body/measure';
import { ellipse } from '../src/body/sizes';
import { neckRim } from '../src/body/collar';
import { FABRIC_SPECS } from '../src/body/fabric';
import type { LookShape } from '../src/domain/look';
import type * as THREE from 'three';
import {
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  Mesh,
  MeshBasicMaterial,
  Raycaster,
  Vector3,
} from 'three';

async function load(): Promise<Human> {
  const buf = readFileSync(new URL('../src/body/assets/human.glb', import.meta.url));
  return parseHuman(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
}
const finite = (a: Float32Array) => {
  for (let i = 0; i < a.length; i++) if (!Number.isFinite(a[i])) return false;
  return true;
};
const yRange = (a: Float32Array) => {
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 1; i < a.length; i += 3) {
    lo = Math.min(lo, a[i]);
    hi = Math.max(hi, a[i]);
  }
  return [lo, hi];
};

describe('人体モデル', () => {
  it('glb を読めて、体・タイツ・スカートのメッシュと目印がそろっている', async () => {
    const h = await load();
    for (const mesh of [h.body, h.tights, h.skirt]) {
      expect(mesh.position.length).toBeGreaterThan(0);
      expect(mesh.index.length % 3).toBe(0);
      expect(mesh.morphs.length).toBe(6);
      expect(finite(mesh.position)).toBe(true);
    }
    // 床が 0、頭のてっぺんが 1
    const [lo, hi] = yRange(h.body.position);
    expect(lo).toBeCloseTo(0, 2);
    expect(hi).toBeCloseTo(1, 2);
    expect(h.landmarks.base['head____head']).toBeDefined();
    expect(Object.keys(h.landmarks)).toContain('maleHeavy');
  }, 30000);

  it('身長・体重から体型の混ぜ方を決める（重いほど太い形が強くなる）', () => {
    const light = blendFor(17.3, 'mens');
    const heavy = blendFor(32.9, 'mens');
    expect(heavy.maleHeavy).toBeGreaterThan(light.maleHeavy);
    expect(light.maleThin).toBeGreaterThan(heavy.maleThin);
    const w = blendFor(21, 'womens');
    expect(w.female).toBeGreaterThan(w.male);
  });

  it('標準体型（写真なし）に当てはめると、目印が上から順に並び、座標が壊れない', async () => {
    const h = await load();
    for (const profile of [
      { heightCm: 172, weightKg: 65, fit: 'mens' as const },
      { heightCm: 158, weightKg: 75, fit: 'womens' as const },
      {},
    ]) {
      const fit = fitHuman(h, defaultScan(profile), profile, { warp: false });
      const m = fit.marks;
      expect(finite(fit.body)).toBe(true);
      expect(finite(fit.tights)).toBe(true);
      expect(finite(fit.skirt)).toBe(true);
      expect(m.topY).toBeGreaterThan(m.shoulderY);
      expect(m.shoulderY).toBeGreaterThan(m.chestY);
      expect(m.chestY).toBeGreaterThan(m.waistY);
      expect(m.waistY).toBeGreaterThan(m.crotchY);
      expect(m.crotchY).toBeGreaterThan(m.ankleY);
      expect(m.ankleY).toBeGreaterThan(0);
      // 腕は肩→ひじ→手首の順に下がる
      for (const s of [0, 1]) {
        expect(m.shoulder[s][1]).toBeGreaterThan(m.elbow[s][1]);
        expect(m.elbow[s][1]).toBeGreaterThan(m.wrist[s][1]);
        expect(m.foot[s].toeZ).toBeGreaterThan(m.foot[s].heelZ);
      }
    }
  }, 30000);

  it('体の写真がなくても、体重で胴まわりが実際の人と同じくらい変わる', async () => {
    const h = await load();
    /** ウエストの高さの、胴の周の長さ（だ円とみなす。身長＝1） */
    const waist = (weightKg: number) => {
      const profile = { heightCm: 170, weightKg, fit: 'mens' as const };
      const { body, marks } = fitHuman(h, defaultScan(profile), profile, { warp: false });
      let [w, front, back] = [0, -Infinity, Infinity];
      for (let i = 0; i < body.length; i += 3) {
        if (Math.abs(body[i + 1] - marks.waistY) > 0.01) continue;
        if (h.body.parts[(i / 3) * 4 + 1] >= 0.3) continue; // 腕
        w = Math.max(w, Math.abs(body[i]) * 2);
        front = Math.max(front, body[i + 2]);
        back = Math.min(back, body[i + 2]);
      }
      // 胴の幅の目印も、体と同じ太さになっている
      expect(marks.torsoWidth(marks.waistY)).toBeCloseTo(w, 1);
      return ellipse(w, front - back);
    };
    const [light, normal, heavy] = [waist(50), waist(62), waist(95)];
    // BodyM の実測値に当てはめた式では、170cm の 50・62・95kg で 69・79・106cm
    expect(light / normal).toBeCloseTo(69 / 79, 1);
    expect(heavy / normal).toBeGreaterThan(1.25);
    expect(heavy / normal).toBeLessThan(1.42);
  }, 30000);

  it('写真で測った体型（仮の採寸）に変形しても座標が壊れず、背の高さは 1 のまま', async () => {
    const h = await load();
    const profile = { heightCm: 165, weightKg: 58, fit: 'womens' as const };
    const fit = fitHuman(h, defaultScan(profile), profile, { warp: true });
    expect(finite(fit.body)).toBe(true);
    const [lo, hi] = yRange(fit.body);
    expect(lo).toBeCloseTo(0, 1);
    expect(hi).toBeCloseTo(1, 1);
  }, 30000);

  it('服の軸（胴の前後の中心）は、段ごとにぶれず、上下になめらかに変わる', async () => {
    const h = await load();
    for (const profile of [
      { heightCm: 172, weightKg: 65, fit: 'mens' as const },
      { heightCm: 158, weightKg: 55, fit: 'womens' as const },
    ]) {
      const m = fitHuman(h, defaultScan(profile), profile, { warp: false }).marks;
      // 股から胸まで、身長の 0.5%（約 8mm）ごとに測る。軸がぶれると、まっすぐ垂らした布が前後にゆれて、横に段ができる
      const cz = (y: number) => m.torsoCz(y);
      let step = 0;
      let bend = 0;
      for (let y = m.crotchY + 0.005; y < m.chestY; y += 0.005) {
        step = Math.max(step, Math.abs(cz(y + 0.005) - cz(y)));
        bend = Math.max(bend, Math.abs(cz(y + 0.005) - 2 * cz(y) + cz(y - 0.005)));
      }
      // 身長＝1。ならす前は、1 段で 0.0027〜0.0036（約 5〜6mm）動き、折れ曲がりは 0.002〜0.005 だった
      expect(step).toBeLessThan(0.0016);
      expect(bend).toBeLessThan(0.001);
    }
  }, 30000);
});

/** 面の辺の上の点も足した、服の面の点（頂点だけだと、まばらな高さで面の位置を測りまちがえる） */
function dense(g: THREE.BufferGeometry, sleeves = true): number[] {
  const p = g.getAttribute('position').array;
  const idx = g.getIndex()!.array;
  const out: number[] = [];
  // 面は 前・背中・袖 の順に並ぶ
  const end = sleeves ? idx.length : g.groups[2].start;
  for (let f = 0; f < end; f += 3)
    for (let e = 0; e < 3; e++) {
      const a = idx[f + e] * 3;
      const b = idx[f + ((e + 1) % 3)] * 3;
      for (const t of [0, 0.25, 0.5, 0.75])
        for (let c = 0; c < 3; c++) out.push(p[a + c] * (1 - t) + p[b + c] * t);
    }
  return out;
}

describe('服の切り出し', () => {
  const shapes: LookShape[] = [
    { kind: 'top', sleeve: 'short', hem: 'normal' },
    { kind: 'top', sleeve: 'long', hem: 'long' },
    { kind: 'top', sleeve: 'none', hem: 'short' },
    { kind: 'outer', length: 'short', puffy: true, sleeve: 'long' },
    { kind: 'outer', length: 'long', puffy: false, sleeve: 'long' },
    { kind: 'dress', sleeve: 'long', length: 'knee' },
    { kind: 'skirt', length: 'mini' },
    { kind: 'pants', width: 'wide', length: 'full' },
    { kind: 'pants', width: 'slim', length: 'short' },
  ];
  it('どの形でも面があり、座標と模様の位置が壊れない', async () => {
    const h = await load();
    const profile = { heightCm: 172, weightKg: 65, fit: 'mens' as const };
    const fit = fitHuman(h, defaultScan(profile), profile, { warp: false });
    for (const shape of shapes) {
      const pieces = garmentPieces(h, fit, shape, { bodyU: [0.2, 0.8] });
      expect(pieces.length, shape.kind).toBeGreaterThan(0);
      for (const p of pieces) {
        const pos = p.geometry.getAttribute('position').array as Float32Array;
        const uv = p.geometry.getAttribute('uv').array as Float32Array;
        const nrm = p.geometry.getAttribute('normal').array as Float32Array;
        expect(pos.length).toBeGreaterThan(0);
        expect(finite(pos)).toBe(true);
        expect(finite(uv)).toBe(true);
        expect(finite(nrm)).toBe(true);
        // 材質の区分は 前（写真1枚）・背中など（生地の見本）・袖（袖の見本）の 3 つで、面をすべて含む
        expect(p.geometry.groups.length).toBe(3);
        const faces = p.geometry.groups.reduce((a, g) => a + g.count, 0);
        expect(faces).toBe(p.geometry.getIndex()!.count);
      }
    }
    // 上下に分かれる服は、写真を貼る布が 2 枚（えりぐりのふちは別に付く）
    expect(
      garmentPieces(h, fit, { kind: 'dress', sleeve: 'none', length: 'long' }).filter(
        (p) => p.geometry.groups[0].count > 0,
      ).length,
    ).toBe(2);
  }, 60000);

  it('肩では服が体にのり、胸から下はゆとりをもって離れる', async () => {
    const h = await load();
    const profile = { heightCm: 172, weightKg: 65, fit: 'mens' as const };
    const fit = fitHuman(h, defaultScan(profile), profile, { warp: false });
    const m = fit.marks;
    const cloth = garmentPieces(h, fit, {
      kind: 'top',
      sleeve: 'long',
      hem: 'normal',
      neck: 'crew',
    })[0].geometry;
    const body = new BufferGeometry();
    body.setAttribute('position', new BufferAttribute(fit.body, 3));
    body.setIndex(Array.from(h.body.index));
    /** at を通り axis の向きの線の上で、服と体のいちばん外の面のあいだの距離 */
    const outer = (geo: BufferGeometry, at: [number, number, number], axis: 0 | 1 | 2) => {
      const from = new Vector3(...at).setComponent(axis, 2);
      const dir = new Vector3().setComponent(axis, -1);
      const mesh = new Mesh(geo, new MeshBasicMaterial({ side: DoubleSide }));
      return 2 - new Raycaster(from, dir).intersectObject(mesh)[0].distance;
    };
    const gapCm = (at: [number, number, number], axis: 0 | 1 | 2) =>
      (outer(cloth, at, axis) - outer(body, at, axis)) * profile.heightCm;
    const [sx, sy, sz] = m.shoulder[1];
    const top = gapCm([m.neckHalfW + (sx - m.neckHalfW) * 0.7, sy, sz], 1);
    const side = gapCm([sx, sy - 0.01, sz], 0);
    const belly = gapCm([0.03, m.waistY, m.torsoCz(m.waistY)], 2);
    for (const g of [top, side]) {
      expect(g).toBeGreaterThan(0);
      expect(g).toBeLessThan(1.3);
    }
    // 全体を細くして肩に合わせたのではない（たいていの服は体にぴったりではない）
    expect(belly).toBeGreaterThan(4);
  }, 60000);

  it('体の写真から作った体型でも、シャツのえりが裂けない', async () => {
    const h = await load();
    for (const profile of [
      { heightCm: 172, weightKg: 62, fit: 'mens' as const },
      { heightCm: 158, weightKg: 52, fit: 'womens' as const },
    ]) {
      const fit = fitHuman(h, defaultScan(profile), profile, { warp: true });
      const collar = garmentPieces(h, fit, {
        kind: 'top',
        sleeve: 'long',
        hem: 'normal',
        neck: 'collar',
      })[1].geometry;
      const p = collar.getAttribute('position').array as Float32Array;
      const idx = collar.getIndex()!.array;
      let longest = 0;
      for (let f = 0; f < idx.length; f += 3)
        for (const [a, b] of [
          [0, 1],
          [1, 2],
          [2, 0],
        ]) {
          const u = idx[f + a] * 3;
          const v = idx[f + b] * 3;
          longest = Math.max(
            longest,
            Math.hypot(p[u] - p[v], p[u + 1] - p[v + 1], p[u + 2] - p[v + 2]),
          );
        }
      // 裂けると、離れたところの点どうしがつながって長い三角形ができる（直す前は 4cm 以上）
      expect(longest * profile.heightCm).toBeLessThan(3.6);
    }
  }, 60000);

  it('前の写真は脇に向かって生地の見本に切り替わり、背中の見本と高さがそろってつながる', async () => {
    const h = await load();
    const profile = { heightCm: 172, weightKg: 65, fit: 'mens' as const };
    const fit = fitHuman(h, defaultScan(profile), profile, { warp: false });
    const m = fit.marks;
    const match = {
      at: [0.35, 0.4] as [number, number],
      tileAt: [0.5, 0.5] as [number, number],
      size: [0.15, 0.12] as [number, number],
    };
    const top = (bodyU: [number, number], sleeve: 'short' | 'long') =>
      garmentPieces(
        h,
        fit,
        { kind: 'top', sleeve, hem: 'normal', neck: 'crew' },
        { bodyU, swatchMatch: match },
      )[0].geometry;
    const geo = top([0.2, 0.8], 'short');
    const pos = geo.getAttribute('position').array as Float32Array;
    const uv = geo.getAttribute('uv').array as Float32Array;
    const fade = geo.getAttribute('photoFade').array as Float32Array;
    const sw = geo.getAttribute('swatchUv').array as Float32Array;
    const idx = geo.getIndex()!.array;
    const [front, back] = geo.groups;
    const inGroup = (g: { start: number; count: number }) => {
      const set = new Set<number>();
      for (let k = g.start; k < g.start + g.count; k++) set.add(idx[k]);
      return set;
    };
    const fv = inGroup(front);
    const bv = inGroup(back);
    // 前のまん中は写真のまま、真横は見本だけ
    let center = 0;
    let side = 0;
    for (const v of fv) {
      const x = pos[v * 3];
      const y = pos[v * 3 + 1];
      const a = Math.atan2(Math.abs(x), pos[v * 3 + 2] - m.torsoCz(y)) / (Math.PI / 2);
      if (a < 0.4) {
        expect(fade[v]).toBe(0);
        center++;
      }
      if (a > 0.97) {
        // 切り口の点は辺の両はしの間の値なので、わずかに 1 に届かないことがある
        expect(fade[v]).toBeGreaterThan(0.97);
        side++;
      }
    }
    expect(center).toBeGreaterThan(50);
    expect(side).toBeGreaterThan(20);
    // 前と背中の境目（同じ位置の頂点）で、見本の縦の位置が前と背中で同じ（ボーダーなどの横の線がずれない）。
    // 横の位置は、本物の服の脇の縫い目と同じで、前と背中で別々に始まる
    const backV = new Map<string, number>();
    const key = (v: number) =>
      `${pos[v * 3].toFixed(5)},${pos[v * 3 + 1].toFixed(5)},${pos[v * 3 + 2].toFixed(5)}`;
    for (const v of bv) {
      backV.set(key(v), uv[v * 2 + 1]);
      expect(fade[v]).toBe(0);
    }
    let shared = 0;
    for (const v of fv) {
      const b = backV.get(key(v));
      if (b === undefined) continue;
      shared++;
      expect(fade[v]).toBeCloseTo(1, 5);
      expect(sw[v * 2 + 1]).toBeCloseTo(b, 4);
    }
    expect(shared).toBeGreaterThan(20);
    // 写真が見えているところでは、見本は写真の柄に重なる：写真の座標 at のところが見本の座標 tileAt で、
    // 見本1枚が写真の座標で size の大きさ
    let checked = 0;
    for (const v of fv) {
      if (fade[v] > 0) continue;
      checked++;
      for (let e = 0; e < 2; e++)
        expect(sw[v * 2 + e]).toBeCloseTo(
          match.tileAt[e] + (uv[v * 2 + e] - match.at[e]) / match.size[e],
          4,
        );
    }
    expect(checked).toBeGreaterThan(50);
    // ハンガーにかけた写真（胴の範囲が服の幅いっぱい）の長袖は、写真の左右のはし（垂れた袖）も見本にする
    const meanFade = (g: THREE.BufferGeometry) => {
      const f = g.getAttribute('photoFade').array as Float32Array;
      const vs = inGroup(g.groups[0]);
      let t = 0;
      for (const v of vs) t += f[v];
      return t / vs.size;
    };
    expect(meanFade(top([0.02, 0.98], 'long'))).toBeGreaterThan(
      meanFade(top([0.02, 0.98], 'short')) + 0.05,
    );
    // 上下2枚に分かれる服は、背中の見本の当て方が上下で同じ（模様が腰でずれない）
    const dress = garmentPieces(
      h,
      fit,
      { kind: 'dress', sleeve: 'long', length: 'knee' },
      { bodyU: [0.2, 0.8], swatchMatch: match },
    )
      .filter((p) => p.body === 'whole')
      .map((p) => p.geometry.userData.swatchPlane);
    expect(dress.length).toBe(2);
    expect(dress[0]).toBeDefined();
    expect(dress[1]).toEqual(dress[0]);
  }, 60000);

  it('Tシャツのおなか〜腰のまわりに、横にぐるっと出っぱる帯やふくらみができない', async () => {
    const h = await load();
    const profile = { heightCm: 158, weightKg: 55, fit: 'womens' as const };
    const fit = fitHuman(h, defaultScan(profile), profile, { warp: false });
    const m = fit.marks;
    // 胴の布と、腰から下の筒を合わせて測る
    const pos = garmentPieces(h, fit, { kind: 'top', sleeve: 'short', hem: 'normal' })
      .filter((p) => p.body === 'whole')
      .flatMap((p) => dense(p.geometry));
    // 身長の 1%（約 1.7cm）ごとの、胴のいちばん前といちばん後ろ（腕は除く）
    const front = new Map<number, number>();
    const back = new Map<number, number>();
    for (let i = 0; i < pos.length; i += 3) {
      if (Math.abs(pos[i]) > 0.3) continue;
      const k = Math.round(pos[i + 1] * 100);
      front.set(k, Math.max(front.get(k) ?? -9, pos[i + 2]));
      back.set(k, Math.min(back.get(k) ?? 9, pos[i + 2]));
    }
    // 上下 3%（約 5cm）の平均より、前（後ろ）に出っぱった量。帯やふくらみができると 0.007（約 1.2cm）を超える（ならす前は 0.012、約 2cm）
    let bumpFront = 0;
    let bumpBack = 0;
    const lo = Math.round((m.crotchY + 0.06) * 100) + 3;
    const hi = Math.round((m.chestY - 0.04) * 100) - 3;
    expect(hi).toBeGreaterThan(lo);
    for (let k = lo; k < hi; k++) {
      const f = (d: number) => front.get(k + d) as number;
      const b = (d: number) => back.get(k + d) as number;
      bumpFront = Math.max(bumpFront, f(0) - (f(-3) + f(3)) / 2);
      bumpBack = Math.max(bumpBack, (b(-3) + b(3)) / 2 - b(0));
    }
    expect(bumpFront).toBeLessThan(0.007);
    expect(bumpBack).toBeLessThan(0.007);
  }, 60000);

  it('ベストは袖がない', async () => {
    const h = await load();
    const profile = { heightCm: 172, weightKg: 65, fit: 'mens' as const };
    const fit = fitHuman(h, defaultScan(profile), profile, { warp: false });
    const m = fit.marks;
    // 袖（材質 2）の頂点のいちばん下：ベストは袖ぐりまで、長袖は手首まで
    const sleeveBottom = (sleeve: 'none' | 'long') => {
      const geo = garmentPieces(h, fit, { kind: 'outer', length: 'short', puffy: true, sleeve })[0]
        .geometry;
      const pos = geo.getAttribute('position').array as Float32Array;
      const idx = geo.getIndex()!.array;
      const g = geo.groups[2];
      let lo = Infinity;
      for (let k = g.start; k < g.start + g.count; k++) lo = Math.min(lo, pos[idx[k] * 3 + 1]);
      return lo;
    };
    expect(sleeveBottom('none')).toBeGreaterThan(m.chestY - 0.05);
    expect(sleeveBottom('long')).toBeLessThan(m.chestY - 0.2);
  }, 60000);

  it('えりの形ごとに、首のまわりを囲むえりができる', async () => {
    const h = await load();
    const profile = { heightCm: 172, weightKg: 65, fit: 'mens' as const };
    const fit = fitHuman(h, defaultScan(profile), profile, { warp: false });
    const m = fit.marks;
    const necks = ['crew', 'v', 'plain', 'collar', 'stand', 'hood'] as const;
    const height: Record<string, number> = {};
    for (const neck of necks) {
      const pieces = garmentPieces(h, fit, { kind: 'top', sleeve: 'short', hem: 'normal', neck });
      // 胴の布・えり・腰から下の筒
      expect(
        pieces.map((p) => p.body),
        neck,
      ).toEqual(['whole', 'swatch', 'whole']);
      const body = pieces[0].geometry.getAttribute('position').array as Float32Array;
      const pos = pieces[1].geometry.getAttribute('position').array as Float32Array;
      expect(finite(pos), neck).toBe(true);
      // 首のまわりを1周する（向きの 12 区切りのどれにも点がある）
      const seen = new Set<number>();
      let top = -Infinity;
      for (let i = 0; i < pos.length; i += 3) {
        const a = Math.atan2(pos[i], pos[i + 2] - m.neckCz);
        seen.add(Math.floor(((a + Math.PI) / (2 * Math.PI)) * 12) % 12);
        top = Math.max(top, pos[i + 1]);
        expect(pos[i + 1], neck).toBeGreaterThan(m.chestY - 0.12);
      }
      expect(seen.size, neck).toBe(12);
      let clothTop = -Infinity;
      for (let i = 1; i < body.length; i += 3) clothTop = Math.max(clothTop, body[i]);
      height[neck] = top - clothTop;
      if (neck !== 'collar') continue;
      // シャツのえりの上のふちは、前から後ろへ上がる。首の横（肩の上）だけが角のように盛り上がらない
      const at = [-Infinity, -Infinity, -Infinity]; // 前・横・後ろ
      for (let i = 0; i < pos.length; i += 3) {
        const c = Math.cos(Math.atan2(pos[i], pos[i + 2] - m.neckCz));
        const k = c > 0.8 ? 0 : c < -0.8 ? 2 : Math.abs(c) < 0.3 ? 1 : -1;
        if (k >= 0) at[k] = Math.max(at[k], pos[i + 1]);
      }
      expect(at[1]).toBeGreaterThan(at[0]);
      expect(at[2]).toBeGreaterThan(at[1]);
    }
    // リブやふちの折り返しは低く、シャツのえり・立ちえり・フードは首に沿って立つ
    expect(height.crew).toBeLessThan(0.006);
    expect(height.plain).toBeLessThan(0.004);
    expect(height.collar).toBeGreaterThan(0.006);
    expect(height.collar).toBeLessThan(0.024);
    expect(height.stand).toBeGreaterThan(0.01);
    expect(height.hood).toBeGreaterThan(0.015);
  }, 60000);

  it('写真の体型でも、長いスカートとワンピースは、ひざの下でふくらまず、前が割れない', async () => {
    const h = await load();
    const profile = { heightCm: 158, weightKg: 50, fit: 'womens' as const };
    for (const warp of [true, false]) {
      const fit = fitHuman(h, defaultScan(profile), profile, { warp });
      const m = fit.marks;
      const shapes: LookShape[] = [
        { kind: 'skirt', length: 'long' },
        { kind: 'dress', sleeve: 'long', length: 'long' },
      ];
      for (const shape of shapes) {
        const name = `${shape.kind} ${warp}`;
        const pos = garmentPieces(h, fit, shape).at(-1)!.geometry.getAttribute('position').array;
        /** 高さ y の、横の太さ（半分）と、前のまん中・その左右 3cm ほどのところの z */
        const at = (y: number) => {
          let half = 0;
          let mid = -Infinity;
          let beside = -Infinity;
          for (let i = 0; i < pos.length; i += 3) {
            if (Math.abs(pos[i + 1] - y) > 0.012) continue;
            const x = Math.abs(pos[i]);
            half = Math.max(half, x);
            if (x < 0.012) mid = Math.max(mid, pos[i + 2]);
            else if (x > 0.02 && x < 0.04) beside = Math.max(beside, pos[i + 2]);
          }
          return { half, dent: beside - mid };
        };
        const top = m.crotchY - 0.06;
        const hem = m.crotchY - 0.34;
        for (let k = 0; k <= 8; k++) {
          const y = top + ((hem - top) * k) / 8;
          const line = at(top).half + ((at(hem).half - at(top).half) * k) / 8;
          expect(at(y).half - line, `${name} ${k}`).toBeLessThan(0.006);
          expect(at(y).dent, `${name} ${k}`).toBeLessThan(0.006);
        }
      }
    }
  }, 60000);

  it('袖のない服は、わきに腕の布を残さず、肩先まで胴の布で作る', async () => {
    const h = await load();
    const profile = { heightCm: 158, weightKg: 50, fit: 'womens' as const };
    for (const warp of [true, false]) {
      const fit = fitHuman(h, defaultScan(profile), profile, { warp });
      const m = fit.marks;
      const shape: LookShape = { kind: 'top', sleeve: 'none', hem: 'normal', neck: 'crew' };
      const geo = garmentPieces(h, fit, shape)[0].geometry;
      // 袖の見本（group 2）は使わない
      expect(geo.groups[2].count, `${warp}`).toBe(0);
      // わきより下に、腕の軸より外の布がない
      const pos = geo.getAttribute('position').array;
      for (let i = 0; i < pos.length; i += 3) {
        const y = pos[i + 1];
        if (y > m.shoulderY - 0.06 || y < m.elbow[0][1]) continue;
        const k = (m.shoulderY - y) / (m.shoulder[1][1] - m.elbow[1][1]);
        const arm = m.shoulder[1][0] + (m.elbow[1][0] - m.shoulder[1][0]) * k;
        expect(Math.abs(pos[i]), `${warp} ${y}`).toBeLessThan(Math.abs(arm) + 0.005);
      }
    }
  }, 60000);

  /** 向き（36 区切り）ごとの、軸からのいちばん外の距離。y0〜y1 の高さの点だけ */
  const ring = (
    pos: ArrayLike<number>,
    y0: number,
    y1: number,
    axis: (y: number) => [number, number],
  ) => {
    const r = new Float32Array(36);
    for (let i = 0; i < pos.length; i += 3) {
      const [x, y, z] = [pos[i], pos[i + 1], pos[i + 2]];
      if (y < y0 || y > y1) continue;
      const [cx, cz] = axis(y);
      const a = Math.floor(((Math.atan2(x - cx, z - cz) + Math.PI) / (2 * Math.PI)) * 36) % 36;
      r[a] = Math.max(r[a], Math.hypot(x - cx, z - cz));
    }
    return r;
  };
  it('体の写真で変形した体型でも、重ね着したダウンのえりが立ち、パンツのすそは平らに切れる', async () => {
    const h = await load();
    for (const profile of [
      { heightCm: 170, weightKg: 62, fit: 'mens' as const },
      { heightCm: 158, weightKg: 50, fit: 'womens' as const },
    ]) {
      const fit = fitHuman(h, defaultScan(profile), profile, { warp: true });
      const m = fit.marks;
      const layers = new Layers(m.torsoCz);
      const cloth = (weave: keyof typeof FABRIC_SPECS) => ({ spec: FABRIC_SPECS[weave], seed: 3 });
      const top: LookShape = { kind: 'top', sleeve: 'long', hem: 'normal', neck: 'v' };
      const down: LookShape = {
        kind: 'outer',
        length: 'short',
        puffy: true,
        sleeve: 'long',
        neck: 'stand',
      };
      for (const [shape, weave] of [
        [top, 'jersey'],
        [down, 'down'],
      ] as const) {
        const [body] = garmentPieces(h, fit, shape, {}, layers, cloth(weave));
        const rim = neckRim(body.geometry, m.neckCz)!;
        // えりぐりの輪は首のまわり（すその輪や、折れた布をたどった長い輪ではない）
        expect(Math.min(...rim.p.map((q) => q[1])), profile.fit).toBeGreaterThan(m.chestY - 0.03);
        expect(rim.total, profile.fit).toBeLessThan(0.56);
      }
      const wide: LookShape = { kind: 'pants', width: 'wide', length: 'full' };
      const [pants] = garmentPieces(h, fit, wide, {}, undefined, cloth('denim'));
      const pos = pants.geometry.getAttribute('position').array;
      // すその高さ：向きごとのいちばん低い点が、だいたいそろう
      const low = new Array<number>(24).fill(Infinity);
      const [ax, , az] = m.foot[1].ankle;
      for (let i = 0; i < pos.length; i += 3) {
        if (pos[i] < 0) continue;
        const k = Math.floor((Math.atan2(pos[i + 2] - az, pos[i] - ax) / Math.PI + 1) * 12) % 24;
        low[k] = Math.min(low[k], pos[i + 1]);
      }
      expect(Math.max(...low) - Math.min(...low), profile.fit).toBeLessThan(0.012);
    }
  }, 60000);

  it('コート・ワンピースの上下は、腰で段にならずにつながる', async () => {
    const h = await load();
    const profile = { heightCm: 170, weightKg: 62, fit: 'mens' as const };
    const fit = fitHuman(h, defaultScan(profile), profile, { warp: false });
    const m = fit.marks;
    for (const shape of [
      { kind: 'outer', length: 'long', puffy: false, sleeve: 'long' },
      { kind: 'dress', sleeve: 'short', length: 'knee' },
    ] satisfies LookShape[]) {
      const [upper, lower] = garmentPieces(h, fit, shape)
        .filter((p) => p.body === 'whole')
        .map((p) => dense(p.geometry, false));
      // つなぎ目の高さ：下の筒のいちばん上（少し重ねてある）
      let cut = -Infinity;
      for (let i = 1; i < lower.length; i += 3) cut = Math.max(cut, lower[i]);
      cut -= 0.006;
      const axis = (y: number): [number, number] => [0, m.torsoCz(y)];
      const a = ring(upper, cut, cut + 0.012, axis);
      const b = ring(lower, cut - 0.012, cut + 0.012, axis);
      let step = 0;
      let seen = 0;
      a.forEach((v, k) => {
        if (v === 0 || b[k] === 0) return;
        seen++;
        step = Math.max(step, Math.abs(v - b[k]));
      });
      expect(seen, shape.kind).toBeGreaterThan(24);
      // 身長の 0.5%（約 8mm）まで
      expect(step, shape.kind).toBeLessThan(0.005);
    }
  }, 60000);

  it('ワンピースの腰から、体や下着が出ない（やせ型でも太めでも）', async () => {
    const h = await load();
    for (const profile of [
      { heightCm: 158, weightKg: 50, fit: 'womens' as const },
      { heightCm: 170, weightKg: 95, fit: 'mens' as const },
    ]) {
      const fit = fitHuman(h, defaultScan(profile), profile, { warp: false });
      const m = fit.marks;
      const axis = (y: number): [number, number] => [0, m.torsoCz(y)];
      const dress = garmentPieces(h, fit, { kind: 'dress', sleeve: 'none', length: 'knee' })
        .filter((p) => p.body === 'whole')
        .flatMap((p) => dense(p.geometry, false));
      const under = dense(underwear(h, fit)!);
      for (let y = m.crotchY + 0.01; y < m.crotchY + 0.12; y += 0.01) {
        const cloth = ring(dress, y - 0.004, y + 0.004, axis);
        ring(under, y - 0.004, y + 0.004, axis).forEach((v, k) => {
          if (v && cloth[k])
            expect(cloth[k], `${profile.fit} y=${y.toFixed(2)}`).toBeGreaterThan(v);
        });
      }
    }
  }, 60000);

  it('ふつうのパンツは、ひざの下で急にふくらまず、すそまでなめらかに落ちる', async () => {
    const h = await load();
    const profile = { heightCm: 170, weightKg: 62, fit: 'mens' as const };
    const fit = fitHuman(h, defaultScan(profile), profile, { warp: false });
    const pos = dense(
      garmentPieces(h, fit, { kind: 'pants', width: 'regular', length: 'full' })[0].geometry,
    );
    // 高さ 2% ごとの、左脚のいちばん外（x）
    const out: number[] = [];
    for (let y = 0.1; y < 0.42; y += 0.02) {
      let x = 0;
      for (let i = 0; i < pos.length; i += 3)
        if (Math.abs(pos[i + 1] - y) < 0.01) x = Math.max(x, pos[i]);
      out.push(x);
    }
    for (let k = 1; k < out.length; k++)
      expect(Math.abs(out[k] - out[k - 1]), `${k}`).toBeLessThan(0.008);
    // すそのふちがそろっている（まわりの向きごとの、いちばん下の点の差が約 3cm まで）
    const foot = fit.marks.foot[1].ankle;
    const low = new Map<number, number>();
    for (let i = 0; i < pos.length; i += 3) {
      if (pos[i] < 0 || pos[i + 1] > 0.12) continue;
      const a = Math.floor((Math.atan2(pos[i] - foot[0], pos[i + 2] - foot[2]) / Math.PI) * 9);
      low.set(a, Math.min(low.get(a) ?? 9, pos[i + 1]));
    }
    const ys = [...low.values()];
    expect(ys.length).toBeGreaterThan(14);
    expect(Math.max(...ys) - Math.min(...ys)).toBeLessThan(0.018);
  }, 60000);

  it('上に着た服のすそは、中のパンツより外に出る（突き抜けない）', async () => {
    const h = await load();
    const profile = { heightCm: 170, weightKg: 62, fit: 'mens' as const };
    const fit = fitHuman(h, defaultScan(profile), profile, { warp: false });
    const m = fit.marks;
    const layers = new Layers(m.torsoCz);
    const pants = dense(
      garmentPieces(h, fit, { kind: 'pants', width: 'wide', length: 'full' }, {}, layers)[0]
        .geometry,
    );
    const hoodie = garmentPieces(
      h,
      fit,
      { kind: 'top', sleeve: 'long', hem: 'normal', neck: 'hood' },
      {},
      layers,
    );
    const tube = dense(hoodie.filter((p) => p.body === 'whole')[1].geometry);
    let hem = Infinity;
    for (let i = 1; i < tube.length; i += 3) hem = Math.min(hem, tube[i]);
    const axis = (y: number): [number, number] => [0, m.torsoCz(y)];
    const under = ring(pants, hem + 0.002, hem + 0.014, axis);
    const over = ring(tube, hem, hem + 0.016, axis);
    under.forEach((r, k) => {
      if (over[k] > 0) expect(over[k], `${k * 10}度`).toBeGreaterThan(r);
    });
  }, 60000);

  it('袖口は手首に寄る（つつのまま広がらない）', async () => {
    const h = await load();
    const profile = { heightCm: 170, weightKg: 62, fit: 'mens' as const };
    const fit = fitHuman(h, defaultScan(profile), profile, { warp: false });
    // 袖口のふち（袖のいちばん下から 1.5% の高さ）の左右の幅
    const cuff = (shape: LookShape) => {
      const geo = garmentPieces(h, fit, shape)[0].geometry;
      const pos = geo.getAttribute('position').array;
      const idx = geo.getIndex()!.array;
      const g = geo.groups[2];
      const vs = new Set<number>();
      for (let k = g.start; k < g.start + g.count; k++) if (pos[idx[k] * 3] > 0) vs.add(idx[k]);
      const low = Math.min(...[...vs].map((v) => pos[v * 3 + 1]));
      const xs = [...vs].filter((v) => pos[v * 3 + 1] < low + 0.015).map((v) => pos[v * 3]);
      return Math.max(...xs) - Math.min(...xs);
    };
    expect(cuff({ kind: 'top', sleeve: 'long', hem: 'normal' })).toBeLessThan(0.06);
    expect(cuff({ kind: 'outer', length: 'long', puffy: false, sleeve: 'long' })).toBeLessThan(
      0.075,
    );
  }, 60000);
});

describe('縦にならす（smoothVertical）', () => {
  // 軸が原点の円筒：段（rows）× 周（sectors）。奇数段だけ半径を 2mm ふくらませて「横の段」を作る（段の間隔は 5mm）
  const ROWS = 24;
  const SECTORS = 12;
  const R0 = 0.1;
  function tube(bump: number) {
    const p = new Float32Array(ROWS * SECTORS * 3);
    const index: number[] = [];
    for (let r = 0; r < ROWS; r++)
      for (let s = 0; s < SECTORS; s++) {
        const a = (s / SECTORS) * Math.PI * 2;
        const rad = R0 + (r % 2 ? bump : 0);
        const i = r * SECTORS + s;
        p[i * 3] = Math.sin(a) * rad;
        p[i * 3 + 1] = r * 0.005;
        p[i * 3 + 2] = Math.cos(a) * rad;
      }
    for (let r = 0; r + 1 < ROWS; r++)
      for (let s = 0; s < SECTORS; s++) {
        const a = r * SECTORS + s;
        const b = r * SECTORS + ((s + 1) % SECTORS);
        const c = (r + 1) * SECTORS + s;
        const d = (r + 1) * SECTORS + ((s + 1) % SECTORS);
        index.push(a, b, c, b, d, c);
      }
    return { p, nb: neighbors(index, ROWS * SECTORS) };
  }
  const radius = (p: Float32Array, i: number) => Math.hypot(p[i * 3], p[i * 3 + 2]);
  const all = Array.from({ length: ROWS * SECTORS }, (_, i) => i);
  const axis = (): [number, number] => [0, 0];

  it('段ごとの半径のぎざぎざがなくなり、向きと高さは変わらず、まん丸のまま', () => {
    const { p, nb } = tube(0.002);
    const before = Float32Array.from(p);
    // 内側へは入らない下限は、ふくらませる前の半径
    smoothVertical(p, all, nb, axis, new Float32Array(all.length).fill(R0), 30);
    for (let r = 2; r < ROWS - 2; r++) {
      const i = r * SECTORS;
      const j = (r + 1) * SECTORS;
      expect(Math.abs(radius(p, i) - radius(p, j))).toBeLessThan(0.0005);
      for (let s = 0; s < SECTORS; s++) {
        const k = r * SECTORS + s;
        expect(radius(p, k)).toBeCloseTo(radius(p, i), 5);
        expect(p[k * 3 + 1]).toBe(before[k * 3 + 1]);
        // 向き（軸のまわりの角度）は同じ
        const a0 = Math.atan2(before[k * 3], before[k * 3 + 2]);
        const a1 = Math.atan2(p[k * 3], p[k * 3 + 2]);
        expect(a1).toBeCloseTo(a0, 5);
      }
    }
  });

  it('下限より内側には入らない：下限が元の半径なら、谷は埋まり、山は動かない', () => {
    const { p, nb } = tube(0.002);
    const floor = new Float32Array(all.length);
    all.forEach((i) => (floor[i] = radius(p, i)));
    smoothVertical(p, all, nb, axis, floor, 30);
    all.forEach((i) => expect(radius(p, i)).toBeGreaterThanOrEqual(floor[i] - 1e-6));
    // 谷（偶数段）は山の高さまで上がり、山（奇数段）はそのまま
    const valley = radius(p, 10 * SECTORS);
    const peak = radius(p, 11 * SECTORS);
    expect(peak).toBeCloseTo(R0 + 0.002, 5);
    expect(valley).toBeGreaterThan(R0 + 0.0012);
  });

  it('回数 0 や、となりのない頂点は何も変えない', () => {
    const { p, nb } = tube(0.002);
    const before = Float32Array.from(p);
    smoothVertical(p, all, nb, axis, new Float32Array(all.length), 0);
    expect(Array.from(p)).toEqual(Array.from(before));
    smoothVertical(p, [], nb, axis, new Float32Array(0), 10);
    expect(Array.from(p)).toEqual(Array.from(before));
  });
});

describe('えりの形', () => {
  it('上着の中のフードは背中に垂らさず、面の向きがそろっていないふちでもえりが裏返らない', async () => {
    const h = await load();
    for (const weightKg of [65, 100]) {
      const profile = { heightCm: 172, weightKg, fit: 'mens' as const };
      const fit = fitHuman(h, defaultScan(profile), profile, { warp: false });
      const m = fit.marks;
      const pieces = (neck: 'hood' | 'hood-in' | 'stand') =>
        garmentPieces(h, fit, { kind: 'top', sleeve: 'long', hem: 'normal', neck }, {});
      // 肩より下の背中で、後ろへいちばん出ているところ（首の軸からの距離）
      const back = (neck: 'hood' | 'hood-in') => {
        let z = Infinity;
        for (const { geometry } of pieces(neck)) {
          const pos = geometry.getAttribute('position');
          for (let i = 0; i < pos.count; i++)
            if (pos.getY(i) < m.shoulderY && pos.getY(i) > m.shoulderY - 0.04)
              z = Math.min(z, pos.getZ(i) - m.neckCz);
        }
        return -z;
      };
      expect(back('hood') - back('hood-in'), `${weightKg}kg`).toBeGreaterThan(0.01);
      const rim = neckRim(pieces('stand')[0].geometry, m.neckCz)!;
      for (let j = 0; j < rim.p.length; j++) {
        const [p, n] = [rim.p[j], rim.n[j]];
        const r = Math.hypot(p[0], p[2] - m.neckCz);
        const out = (n[0] * p[0] + n[2] * (p[2] - m.neckCz)) / r + n[1];
        expect(out, `${weightKg}kg ${j}`).toBeGreaterThan(0);
      }
    }
  }, 60000);
});

it('立ちえりの前は、のどより外にある', async () => {
  const h = await load();
  const profile = { heightCm: 172, weightKg: 65, fit: 'mens' as const };
  const fit = fitHuman(h, defaultScan(profile), profile, { warp: false });
  const pieces = garmentPieces(
    h,
    fit,
    { kind: 'top', sleeve: 'long', hem: 'normal', neck: 'stand' },
    {},
    undefined,
    { spec: FABRIC_SPECS.knit, seed: 1 },
  );
  // えりは首のまわりだけの、小さな部品
  const collar = pieces
    .map((p) => p.geometry.getAttribute('position').array as Float32Array)
    .find((a) => yRange(a)[0] > 0.75)!;
  const front = (a: Float32Array, y0: number, y1: number) => {
    let z = -Infinity;
    for (let i = 0; i < a.length; i += 3)
      if (Math.abs(a[i]) < 0.006 && a[i + 1] > y0 && a[i + 1] < y1) z = Math.max(z, a[i + 2]);
    return z;
  };
  const top = Math.min(yRange(collar)[1], fit.marks.chinY - 0.004);
  expect(front(collar, top - 0.02, 1)).toBeGreaterThan(front(fit.body, top - 0.02, top));
});

it('シャツの上に着たコートの前は、腰のつなぎ目で段にならない', async () => {
  const h = await load();
  const profile = { heightCm: 190, weightKg: 70, fit: 'mens' as const };
  const fit = fitHuman(h, defaultScan(profile), profile, { warp: false });
  const cloth = { spec: FABRIC_SPECS.wool, seed: 1 };
  const layers = new Layers(fit.marks.torsoCz);
  const wear = (shape: LookShape) => garmentPieces(h, fit, shape, {}, layers, cloth);
  wear({ kind: 'pants', length: 'full', width: 'regular' });
  wear({ kind: 'top', sleeve: 'long', hem: 'normal', neck: 'collar' });
  const coat = wear({
    kind: 'outer',
    sleeve: 'long',
    length: 'middle',
    neck: 'lapel',
    puffy: false,
  });
  // 前のまん中の、つなぎ目のすぐ上（上の布）とすぐ下（下の布）の z
  const cut = fit.marks.crotchY + 0.1;
  const z = (y0: number, y1: number) => {
    let v = -Infinity;
    for (const p of coat) {
      const pos = p.geometry.getAttribute('position');
      for (const i of p.geometry.getIndex()!.array)
        if (Math.abs(pos.getX(i)) < 0.004 && pos.getY(i) > y0 && pos.getY(i) < y1)
          v = Math.max(v, pos.getZ(i));
    }
    return v;
  };
  expect(Math.abs(z(cut - 0.0005, cut + 0.005) - z(cut - 0.008, cut - 0.0015))).toBeLessThan(0.002);
});
