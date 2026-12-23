import { describe, expect, it } from 'vitest';
import { readWish, suggestPurchasesLocal } from '../src/ai/local/purchases';
import { outfitGainLabel } from '../src/shop/labels';
import { g } from './fixtures';

const closet = [
  g({ id: 't1', category: 'tops', color: 'white', subType: 'Tシャツ' }),
  g({ id: 't2', category: 'tops', color: 'navy', subType: 'シャツ', formality: 'smart' }),
  g({ id: 'b1', category: 'bottoms', color: 'blue', subType: 'デニム' }),
];

describe('suggestPurchasesLocal', () => {
  it('コーデが増える服を最大5つ出し、検索語を付ける', () => {
    const res = suggestPurchasesLocal(closet, { avoidColors: [] }, []);
    expect(res.length).toBeGreaterThan(0);
    expect(res.length).toBeLessThanOrEqual(5);
    for (const s of res) {
      expect(s.newOutfitCount).toBeGreaterThan(0);
      expect(s.searchQuery).toContain(s.subType);
    }
  });
  it('避けたい色は出さない', () => {
    const res = suggestPurchasesLocal(closet, { avoidColors: ['black', 'beige'] }, []);
    expect(res.some((s) => s.color === 'black' || s.color === 'beige')).toBe(false);
  });
  it('手持ちと同じ服は出さない', () => {
    const res = suggestPurchasesLocal(closet, { avoidColors: [] }, []);
    expect(res.some((s) => s.subType === 'デニム' && s.color === 'blue')).toBe(false);
  });
  it('同じ種類ばかりにならず、手持ちが少ないボトムスも入る', () => {
    const res = suggestPurchasesLocal(closet, { avoidColors: [] }, []);
    const kinds = res.slice(0, 3).map((s) => `${s.category}:${s.subType}`);
    expect(new Set(kinds).size).toBe(kinds.length);
    expect(res.some((s) => s.category === 'bottoms')).toBe(true);
  });
  it('今の季節に着られる服を先に出す', () => {
    const at = (month: number) =>
      suggestPurchasesLocal(closet, { avoidColors: [] }, [], {}, new Date(2026, month - 1, 15));
    const summerOnly = /Tシャツ|ショートパンツ|ポロシャツ/;
    expect(
      at(1)
        .slice(0, 4)
        .some((s) => summerOnly.test(s.subType)),
    ).toBe(false);
    expect(at(7).some((s) => /ダウン|ニット/.test(s.subType))).toBe(false);
    for (const month of [1, 4, 7, 10]) expect(at(month)).toHaveLength(5);
  });
  it('説明文には数を書かない（増えるコーデの数・合わせられる服の数は画面で別に出す）', () => {
    const res = suggestPurchasesLocal(closet, { avoidColors: [] }, []);
    for (const s of res) expect(s.reason).not.toMatch(/[0-9０-９]/);
    // 持っていない種類は、そのことを伝える
    const outer = res.find((s) => s.category === 'outer');
    if (outer) expect(outer.reason).toContain('まだ持っていないアウター');
    const tops = res.find((s) => s.category === 'tops');
    if (tops) expect(tops.reason).toMatch(/^手持ちの.+と合わせやすい色です。$/);
  });
});

describe('outfitGainLabel', () => {
  it('増えるコーデの数を「+14通り」と出し、100以上はまるめる', () => {
    expect(outfitGainLabel(14)).toBe('+14通り');
    expect(outfitGainLabel(591)).toBe('+100通り以上');
  });
});

describe('好みの言葉', () => {
  it('種類・色・避けたい色・雰囲気を拾う', () => {
    const w = readWish('きれいめのスカート、赤。黒は苦手');
    expect([...w.types]).toEqual(['スカート']);
    expect([...w.colors]).toEqual(['red']);
    expect([...w.avoid]).toEqual(['black']);
    expect(w.formality).toContain('smart');
  });
  it('「Tシャツ」を「シャツ」と取りちがえず、別の呼び方も分かる', () => {
    expect([...readWish('Tシャツ').types]).toEqual(['Tシャツ']);
    expect([...readWish('ジーンズ').types]).toEqual(['デニム']);
  });
  it('書いた種類・色を先に出し、苦手な色は出さない', () => {
    const top = (preference: string) =>
      suggestPurchasesLocal(closet, { avoidColors: [], preference }, []);
    expect(top('赤いスカート')[0]).toMatchObject({ subType: 'スカート', color: 'red' });
    expect(top('パーカー')[0].subType).toBe('パーカー');
    expect(top('黒は苦手').some((s) => s.color === 'black')).toBe(false);
  });
  it('スカートなどは、好み・手持ち・レディースの選択のどれかがあるときだけ出す', () => {
    const womens = /スカート|ブラウス|ワンピース/;
    const names = (fit?: 'mens' | 'womens') =>
      suggestPurchasesLocal(closet, { avoidColors: [] }, [], { fit }).map((s) => s.subType);
    expect(names('mens').some((n) => womens.test(n))).toBe(false);
    expect(names('womens').some((n) => womens.test(n))).toBe(true);
  });
});
