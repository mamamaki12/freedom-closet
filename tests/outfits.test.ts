import { describe, expect, it } from 'vitest';
import { buildCombos, stylingTips, suggestOutfitsLocal } from '../src/ai/local/outfits';
import { outfitKey } from '../src/domain/types';
import { g } from './fixtures';

const closet = [
  g({
    id: 't1',
    category: 'tops',
    color: 'white',
    subType: 'シャツ',
    seasons: ['spring', 'autumn'],
  }),
  g({
    id: 't2',
    category: 'tops',
    color: 'black',
    subType: 'Tシャツ',
    seasons: ['summer'],
    warmth: 1,
  }),
  g({
    id: 't3',
    category: 'tops',
    color: 'red',
    subType: 'ニット',
    seasons: ['winter'],
    warmth: 3,
  }),
  g({ id: 'b1', category: 'bottoms', color: 'navy', subType: 'ワイドパンツ', formality: 'smart' }),
  g({ id: 'b2', category: 'bottoms', color: 'blue', subType: 'デニム' }),
  g({
    id: 'o1',
    category: 'outer',
    color: 'beige',
    subType: 'コート',
    seasons: ['winter'],
    warmth: 3,
  }),
  g({ id: 's1', category: 'shoes', color: 'white', subType: 'スニーカー' }),
];

describe('buildCombos', () => {
  it('トップス×ボトムス×靴の組み合わせを作る', () => {
    expect(buildCombos(closet, 22)).toHaveLength(3 * 2);
  });
  it('寒い日はアウターを必ず入れる', () => {
    expect(buildCombos(closet, 5).every((c) => c.items.some((x) => x.category === 'outer'))).toBe(
      true,
    );
  });
});

describe('buildCombos（服を指定）', () => {
  it('指定した服を含む組み合わせだけを、全部作ったときと同じだけ作る', () => {
    for (const item of closet) {
      const all = buildCombos(closet, 17).filter((c) => c.items.some((x) => x.id === item.id));
      expect(buildCombos(closet, 17, item)).toHaveLength(all.length);
    }
  });
});

describe('suggestOutfitsLocal', () => {
  it('靴が2足以上あれば、3案とも同じ靴にはしない', () => {
    const withShoes = [
      ...closet,
      g({ id: 's2', category: 'shoes', color: 'black', subType: '革靴' }),
    ];
    const res = suggestOutfitsLocal(
      withShoes,
      { mustInclude: [], purpose: 'everyday', temperatureC: 22 },
      [],
    );
    const shoes = res.map((o) => o.garmentIds.find((id) => id.startsWith('s')));
    expect(new Set(shoes).size).toBeGreaterThan(1);
  });

  it('寒い日の薄い上着は、冬の上着があれば出さない', () => {
    const closet = [
      g({ id: 't1', category: 'tops', color: 'white', subType: 'ニット', seasons: ['winter'] }),
      g({ id: 't2', category: 'tops', color: 'gray', subType: 'スウェット', seasons: ['winter'] }),
      g({ id: 't3', category: 'tops', color: 'navy', subType: 'パーカー', seasons: ['winter'] }),
      g({ id: 'b1', category: 'bottoms', color: 'black', subType: 'スラックス', seasons: [] }),
      g({ id: 'b2', category: 'bottoms', color: 'navy', subType: 'デニム', seasons: [] }),
      g({ id: 'coat', category: 'outer', color: 'gray', subType: 'コート', seasons: ['winter'] }),
      g({
        id: 'thin',
        category: 'outer',
        color: 'navy',
        subType: 'カーディガン',
        seasons: ['spring'],
      }),
    ];
    const res = suggestOutfitsLocal(
      closet,
      { mustInclude: [], purpose: 'everyday', temperatureC: 6 },
      [],
    );
    expect(res).toHaveLength(3);
    for (const o of res) expect(o.garmentIds).toContain('coat');
  });

  it('寒い日のサンダルや、真夏のブーツは、ほかに靴があれば出さない', () => {
    const shoes = [
      g({ id: 's2', category: 'shoes', color: 'beige', subType: 'サンダル', seasons: ['summer'] }),
      g({
        id: 's3',
        category: 'shoes',
        color: 'black',
        subType: 'ブーツ',
        seasons: ['autumn', 'winter'],
      }),
    ];
    const used = (temperatureC: number) =>
      (['everyday', 'work', 'outdoor'] as const).flatMap((purpose) =>
        suggestOutfitsLocal(
          [...closet, ...shoes],
          { mustInclude: [], purpose, temperatureC },
          [],
        ).flatMap((o) => o.garmentIds),
      );
    expect(used(6)).not.toContain('s2');
    expect(used(33)).not.toContain('s3');
  });

  it('靴だけ違う案を並べない（ほかの服の案があるとき）', () => {
    const res = suggestOutfitsLocal(
      [
        ...closet,
        g({ id: 's2', category: 'shoes', color: 'black', subType: '革靴' }),
        // 点数が飛び抜けて高い1着があっても、3案とも同じ服にはしない
        g({ id: 'd1', category: 'onepiece', color: 'navy', subType: 'ワンピース' }),
      ],
      { mustInclude: [], purpose: 'everyday', temperatureC: 6 },
      [],
    );
    const clothes = res.map((o) => o.garmentIds.filter((id) => !id.startsWith('s')).join('+'));
    expect(new Set(clothes).size).toBe(3);
  });

  it('最大3案で、使いたい服が必ず入る', () => {
    const res = suggestOutfitsLocal(
      closet,
      { mustInclude: ['t3'], purpose: 'everyday', temperatureC: 5 },
      [],
    );
    expect(res.length).toBeGreaterThan(0);
    expect(res.length).toBeLessThanOrEqual(3);
    expect(res.every((o) => o.garmentIds.includes('t3'))).toBe(true);
    expect(res.every((o) => o.explanation.length > 0)).toBe(true);
  });

  it('「ほかの案」では、もう見せた組み合わせを出さない', () => {
    const first = suggestOutfitsLocal(
      closet,
      { mustInclude: [], purpose: 'everyday', temperatureC: 22 },
      [],
    );
    const shown = first.map((o) => o.key);
    const next = suggestOutfitsLocal(
      closet,
      { mustInclude: [], purpose: 'everyday', temperatureC: 22, exclude: shown },
      [],
    );
    expect(next.length).toBeGreaterThan(0);
    expect(next.some((o) => shown.includes(o.key))).toBe(false);
  });

  it('夏は夏服を上位にする', () => {
    const [first] = suggestOutfitsLocal(
      closet,
      { mustInclude: [], purpose: 'everyday', temperatureC: 30 },
      [],
    );
    expect(first.garmentIds).toContain('t2');
  });

  it('好みじゃないと評価した組み合わせは出さない', () => {
    const before = suggestOutfitsLocal(closet, { mustInclude: [], purpose: 'everyday' }, []);
    const disliked = before[0];
    const after = suggestOutfitsLocal(closet, { mustInclude: [], purpose: 'everyday' }, [
      { outfitKey: disliked.key, garmentIds: disliked.garmentIds, liked: false, at: 0 },
    ]);
    expect(after.map((o) => o.key)).not.toContain(disliked.key);
  });

  it('好きと評価した組み合わせは順位が上がる', () => {
    const all = suggestOutfitsLocal(
      closet,
      { mustInclude: [], purpose: 'everyday', temperatureC: 22 },
      [],
    );
    const last = all[all.length - 1];
    const fb = [{ outfitKey: last.key, garmentIds: last.garmentIds, liked: true, at: 0 }];
    const again = suggestOutfitsLocal(
      closet,
      { mustInclude: [], purpose: 'everyday', temperatureC: 22 },
      fb,
    );
    expect(again.findIndex((o) => o.key === last.key)).toBeLessThanOrEqual(
      all.findIndex((o) => o.key === last.key),
    );
  });

  it('3案はなるべく違う服を使う', () => {
    const res = suggestOutfitsLocal(
      closet,
      { mustInclude: [], purpose: 'everyday', temperatureC: 22 },
      [],
    );
    expect(new Set(res.map((o) => outfitKey(o.garmentIds))).size).toBe(res.length);
    const tops = res.map((o) => o.garmentIds.find((id) => id.startsWith('t')));
    expect(new Set(tops).size).toBeGreaterThan(1);
  });

  it('組み合わせが作れないときは空', () => {
    expect(suggestOutfitsLocal([closet[0]], { mustInclude: [], purpose: 'everyday' }, [])).toEqual(
      [],
    );
  });
});

describe('着こなしの説明', () => {
  const shirt = g({ category: 'tops', color: 'white', subType: 'シャツ', formality: 'smart' });
  const slacks = g({
    category: 'bottoms',
    color: 'black',
    subType: 'スラックス',
    formality: 'smart',
  });
  const vest = g({ category: 'outer', color: 'black', subType: 'ダウンベスト' });
  const sneakers = g({ category: 'shoes', color: 'white', subType: 'スニーカー' });
  const denim = (subType: string, length?: 'short') =>
    g({ category: 'bottoms', color: 'blue', subType, length });

  it('袖のない上着には「アウターの袖をまくる」と言わない', () => {
    expect(stylingTips([shirt, slacks, vest]).join()).not.toContain('アウターの袖');
  });
  it('寒い日と式では、袖をまくらない', () => {
    expect(stylingTips([shirt, slacks]).join()).toContain('まくる');
    expect(stylingTips([shirt, slacks], { temperatureC: 5 }).join()).not.toContain('まくる');
    expect(stylingTips([shirt, slacks], { purpose: 'formal' }).join()).not.toContain('まくる');
  });
  it('デニムの裾の話は、長い丈のときだけ', () => {
    expect(stylingTips([shirt, denim('デニム'), sneakers]).join()).toContain('デニムの裾');
    for (const b of [denim('デニム', 'short'), denim('デニムスカート')])
      expect(stylingTips([shirt, b, sneakers]).join()).not.toContain('デニムの裾');
  });
  it('トップスの裾の助言は1つだけ', () => {
    for (const heightCm of [150, 160, 172, 188])
      for (const weightKg of [45, 65, 95])
        for (const o of suggestOutfitsLocal(
          closet,
          { mustInclude: ['b1'], purpose: 'everyday', temperatureC: 22 },
          [],
          { heightCm, weightKg, fit: 'mens' },
        )) {
          const text = JSON.stringify(o);
          const hits = text.match(/裾は前だけ入れる|裾を前だけ入れて|は外に出して/g) ?? [];
          expect(hits.length, `${heightCm}cm ${weightKg}kg`).toBeLessThanOrEqual(1);
        }
  });
});

describe('目的と使いたい服', () => {
  it('式では、カジュアルな服がいちばん少ない組み合わせだけを出す', () => {
    const wardrobe = [
      g({ id: 'tee', category: 'tops', color: 'white', subType: 'Tシャツ' }),
      g({ id: 'shirt', category: 'tops', color: 'white', subType: 'シャツ', formality: 'smart' }),
      g({ id: 'jeans', category: 'bottoms', color: 'blue', subType: 'デニム' }),
      g({
        id: 'slacks',
        category: 'bottoms',
        color: 'black',
        subType: 'スラックス',
        formality: 'smart',
      }),
    ];
    const res = suggestOutfitsLocal(wardrobe, { mustInclude: [], purpose: 'formal' }, []);
    expect(res.map((o) => [...o.garmentIds].sort())).toEqual([['shirt', 'slacks']]);
  });
  it('暑い日でも、使いたい服に選んだ上着は着せる', () => {
    const res = suggestOutfitsLocal(
      closet,
      { mustInclude: ['o1'], purpose: 'everyday', temperatureC: 30 },
      [],
    );
    expect(res.length).toBeGreaterThan(0);
    for (const o of res) expect(o.garmentIds).toContain('o1');
  });
  it('150着あっても、すぐに3案を出す', () => {
    const colors = ['white', 'black', 'navy', 'gray', 'beige'] as const;
    const make = (n: number, category: 'tops' | 'bottoms' | 'outer' | 'shoes', subType: string) =>
      Array.from({ length: n }, (_, i) => g({ category, subType, color: colors[i % 5] }));
    const many = [
      ...make(60, 'tops', 'シャツ'),
      ...make(40, 'bottoms', 'スラックス'),
      ...make(25, 'outer', 'ジャケット'),
      ...make(25, 'shoes', '革靴'),
    ];
    const t = performance.now();
    const res = suggestOutfitsLocal(
      many,
      { mustInclude: [], purpose: 'everyday', temperatureC: 15 },
      [],
    );
    expect(res).toHaveLength(3);
    // 直す前は 10 秒以上。遅い計算機でも余裕のある上限にする
    expect(performance.now() - t).toBeLessThan(3000);
  });
});

describe('案どうしで同じことを言わない・目的に合う靴', () => {
  it('体型からのひとことは、3案のうち1回だけ出す', () => {
    const out = suggestOutfitsLocal(
      closet,
      { mustInclude: [], temperatureC: 22, purpose: 'everyday' },
      [],
      { heightCm: 160, fit: 'mens' },
    );
    expect(out).toHaveLength(3);
    const said = out.filter((o) => o.explanation.some((t) => /腰の位置を高く/.test(t)));
    expect(said).toHaveLength(1);
  });

  it('アウトドアでは、サンダルよりスニーカーをすすめる', () => {
    const shoes = [
      g({ id: 'sandal', category: 'shoes', color: 'black', subType: 'サンダル' }),
      g({ id: 'sneaker', category: 'shoes', color: 'black', subType: 'スニーカー' }),
    ];
    const clothes = closet.filter((x) => x.category !== 'shoes');
    const out = suggestOutfitsLocal(
      [...clothes, ...shoes],
      { mustInclude: [], temperatureC: 28, purpose: 'outdoor' },
      [],
    );
    expect(out.map((o) => o.garmentIds.includes('sandal'))).toEqual([false, false, false]);
  });
});
