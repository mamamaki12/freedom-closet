// 端末内AIの買い足し提案。定番アイテムの候補を1つずつ仮に足してみて、
// 増えるコーデの数・手持ちとの重複・避けたい色から順位を付ける。
import { COLORS, colorLabel } from '../../domain/colors';
import { PRESETS } from '../../domain/presets';
import type { Profile } from '../../domain/profile';
import { CATEGORIES, CATEGORY_LABELS } from '../../domain/types';
import type {
  Category,
  ColorName,
  Feedback,
  Formality,
  GarmentInfo,
  PurchaseRequest,
  PurchaseSuggestion,
  Season,
  Warmth,
} from '../../domain/types';
import { MAX_PURCHASES } from '../types';
import { buildCombos, indexFeedback, scoreCombo } from './outfits';

interface Basic {
  category: Category;
  subType: string;
  colors: ColorName[];
  formality: Formality;
  warmth: Warmth;
  seasons: Season[];
  /** レディースの服。レディースを選んだ人・手持ちにある人・好みに書いた人にだけ出す */
  womens?: boolean;
}

/** ユニクロ・GUで見つけやすい定番の種類と色 */
const BASICS: Basic[] = [
  {
    category: 'tops',
    subType: 'Tシャツ',
    colors: ['white', 'black', 'gray', 'navy'],
    formality: 'casual',
    warmth: 1,
    seasons: ['spring', 'summer', 'autumn'],
  },
  {
    category: 'tops',
    subType: 'シャツ',
    colors: ['white', 'lightblue', 'navy'],
    formality: 'smart',
    warmth: 2,
    seasons: ['spring', 'summer', 'autumn'],
  },
  {
    category: 'tops',
    subType: 'ニット',
    colors: ['beige', 'gray', 'navy', 'black'],
    formality: 'smart',
    warmth: 3,
    seasons: ['autumn', 'winter'],
  },
  {
    category: 'tops',
    subType: 'スウェット',
    colors: ['gray', 'navy', 'green'],
    formality: 'casual',
    warmth: 2,
    seasons: ['spring', 'autumn', 'winter'],
  },
  {
    category: 'bottoms',
    subType: 'ワイドパンツ',
    colors: ['black', 'beige', 'gray'],
    formality: 'smart',
    warmth: 2,
    seasons: ['spring', 'summer', 'autumn', 'winter'],
  },
  {
    category: 'bottoms',
    subType: 'デニム',
    colors: ['blue', 'black'],
    formality: 'casual',
    warmth: 2,
    seasons: ['spring', 'summer', 'autumn', 'winter'],
  },
  {
    category: 'bottoms',
    subType: 'チノパンツ',
    colors: ['beige', 'khaki', 'navy'],
    formality: 'casual',
    warmth: 2,
    seasons: ['spring', 'summer', 'autumn'],
  },
  {
    category: 'bottoms',
    subType: 'スラックス',
    colors: ['black', 'gray', 'navy'],
    formality: 'formal',
    warmth: 2,
    seasons: ['spring', 'autumn', 'winter'],
  },
  {
    category: 'outer',
    subType: 'カーディガン',
    colors: ['navy', 'beige', 'black'],
    formality: 'smart',
    warmth: 2,
    seasons: ['spring', 'autumn'],
  },
  {
    category: 'outer',
    subType: 'ジャケット',
    colors: ['navy', 'black', 'beige'],
    formality: 'formal',
    warmth: 2,
    seasons: ['spring', 'autumn'],
  },
  {
    category: 'outer',
    subType: 'コート',
    colors: ['black', 'beige', 'navy'],
    formality: 'smart',
    warmth: 3,
    seasons: ['winter'],
  },
  {
    category: 'shoes',
    subType: 'スニーカー',
    colors: ['white', 'black'],
    formality: 'casual',
    warmth: 2,
    seasons: ['spring', 'summer', 'autumn', 'winter'],
  },
  {
    category: 'tops',
    subType: 'ブラウス',
    colors: ['white', 'beige', 'lightblue'],
    formality: 'smart',
    warmth: 1,
    seasons: ['spring', 'summer', 'autumn'],
    womens: true,
  },
  {
    category: 'bottoms',
    subType: 'スカート',
    colors: ['black', 'beige', 'navy'],
    formality: 'smart',
    warmth: 2,
    seasons: ['spring', 'summer', 'autumn', 'winter'],
    womens: true,
  },
  {
    category: 'onepiece',
    subType: 'ワンピース',
    colors: ['navy', 'black', 'beige'],
    formality: 'smart',
    warmth: 2,
    seasons: ['spring', 'summer', 'autumn'],
    womens: true,
  },
];

/** 好みに書かれた、同じ服・同じ色の別の呼び方 */
const SAME_WORDS: [RegExp, string][] = [
  [/ジーンズ|ジーパン/g, 'デニム'],
  [/セーター/g, 'ニット'],
  [/フーディー?/g, 'パーカー'],
  [/トレーナー/g, 'スウェット'],
  [/短パン|ハーフパンツ/g, 'ショートパンツ'],
  [/紺/g, 'ネイビー'],
  [/灰色/g, 'グレー'],
  [/ブラック/g, '黒'],
  [/ホワイト/g, '白'],
  [/レッド/g, '赤'],
  [/ブルー/g, '青'],
];
const CATEGORY_WORDS: [RegExp, Category][] = [
  [/アウター|上着|羽織/, 'outer'],
  [/トップス/, 'tops'],
  [/ボトムス|パンツ|ズボン/, 'bottoms'],
  [/靴|シューズ/, 'shoes'],
];

interface Wish {
  types: Set<string>;
  categories: Set<Category>;
  colors: Set<ColorName>;
  avoid: Set<ColorName>;
  formality: Formality[];
}

/** 自由に書かれた好みから、服の種類・色・雰囲気の言葉を拾う */
export function readWish(preference = ''): Wish {
  let s = SAME_WORDS.reduce((t, [re, to]) => t.replace(re, to), preference);
  const wish: Wish = {
    types: new Set(),
    categories: new Set(),
    colors: new Set(),
    avoid: new Set(),
    formality: /きれいめ|きちんと|上品|オフィス|仕事|大人/.test(s)
      ? ['smart', 'formal']
      : /楽|ラフ|カジュアル|ゆったり|動きやす/.test(s)
        ? ['casual']
        : [],
  };
  // 長い名前から順に拾って消す（「Tシャツ」を「シャツ」と、「水色」を別の色と間違えないように）
  const take = (word: string) => {
    const found = s.includes(word);
    s = s.replaceAll(word, ' ');
    return found;
  };
  const types = [...new Set(PRESETS.map((p) => p.subType))].sort((a, b) => b.length - a.length);
  for (const t of types) if (take(t)) wish.types.add(t);
  for (const [re, c] of CATEGORY_WORDS) if (re.test(s)) wish.categories.add(c);
  for (const [name, { label }] of Object.entries(COLORS) as [ColorName, { label: string }][]) {
    if (new RegExp(`${label}色?(以外|(は|が)?(苦手|嫌|いや|避け|なし))`).test(s))
      wish.avoid.add(name);
    else if (s.includes(label)) wish.colors.add(name);
  }
  return wish;
}

/** 候補が、好みの言葉にいくつ合うか */
function wishScore(b: Basic, color: ColorName, w: Wish): number {
  return (
    (w.types.has(b.subType) || w.categories.has(b.category) ? 2 : 0) +
    (w.colors.has(color) ? 2 : 0) +
    (w.formality.includes(b.formality) ? 1 : 0)
  );
}

const GOOD_SCORE = 1.5;

function goodCombos(
  closet: GarmentInfo[],
  fb: ReturnType<typeof indexFeedback>,
  required?: GarmentInfo,
) {
  const all = buildCombos(closet, undefined, required);
  // 服が多いと何万通りにもなって画面が固まるので、まんべんなく選んだ一部だけを調べて、全体の数を見積もる
  const step = all.length > SAMPLE ? stepFor(all.length) : 1;
  const n = Math.min(all.length, SAMPLE);
  const combos = Array.from({ length: n }, (_, i) => all[(i * step) % all.length]).filter(
    (c) => scoreCombo(c.items, { mustInclude: [], purpose: 'everyday' }, fb).score >= GOOD_SCORE,
  );
  return { combos, count: n ? Math.round((combos.length / n) * all.length) : 0 };
}

/** 1候補あたり、調べる組み合わせの数の上限 */
const SAMPLE = 1500;

/** 並びの中を同じ所に戻らずに飛び飛びに回る歩幅（n と共通の約数を持たない数） */
function stepFor(n: number): number {
  const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
  let s = Math.floor(n * 0.618);
  while (gcd(s, n) !== 1) s++;
  return s;
}

const seasonOf = (d: Date): Season =>
  (['winter', 'spring', 'summer', 'autumn'] as const)[Math.floor(((d.getMonth() + 1) % 12) / 3)];

export function suggestPurchasesLocal(
  closet: GarmentInfo[],
  request: PurchaseRequest,
  feedback: Feedback[],
  profile: Profile = {},
  today = new Date(),
): PurchaseSuggestion[] {
  const season = seasonOf(today);
  const fb = indexFeedback(feedback);
  const hasShoes = closet.some((g) => g.category === 'shoes');
  const before = hasShoes ? 0 : goodCombos(closet, fb).count;
  const results: (PurchaseSuggestion & { rank: number; wish: number })[] = [];

  const wish = readWish(request.preference);
  const womens = BASICS.filter((b) => b.womens).map((b) => b.subType);
  const showWomens =
    profile.fit === 'womens' || closet.some((g) => womens.some((s) => g.subType.includes(s)));
  const basics: Basic[] = [
    ...BASICS.filter((b) => !b.womens || showWomens || wish.types.has(b.subType)),
    // 定番にない種類（パーカー・サンダルなど）も、好みに書いてあれば候補に入れる
    ...PRESETS.filter(
      (p) => wish.types.has(p.subType) && !BASICS.some((b) => b.subType === p.subType),
    ).map((p): Basic => ({ ...p, colors: ['black', 'gray', 'navy', 'beige'] })),
  ];

  for (const { womens: _w, ...basic } of basics) {
    for (const color of new Set([...basic.colors, ...wish.colors])) {
      if (request.avoidColors.includes(color) || wish.avoid.has(color)) continue;
      const duplicate = closet.some(
        (g) =>
          g.category === basic.category &&
          g.color === color &&
          (g.subType === basic.subType || !g.subType),
      );
      if (duplicate) continue;

      const virtual: GarmentInfo = { id: '__new__', ...basic, color };
      // 足しても今の組み合わせは減らないので、新しい服を含む組み合わせだけ数えれば増えた数になる。
      // ただし初めての靴は、靴なしの組み合わせを置きかえるので、その分を引く
      const withNewCombos = goodCombos([...closet, virtual], fb, virtual);
      const gained = withNewCombos.count - (basic.category === 'shoes' && !hasShoes ? before : 0);
      if (gained <= 0) continue;

      const matches = withNewCombos.combos.flatMap((c) =>
        c.items.filter((g) => g.id !== '__new__' && g.category !== 'shoes').map((g) => g.id),
      );
      const matchesWith = [...new Set(matches)];

      const sameCategory = closet.filter((g) => g.category === basic.category).length;
      // 説明文には数を書かない（増えるコーデの数・合わせられる服の数は、画面で別に出す）
      const matchedCategories = CATEGORIES.filter((c) =>
        closet.some((g) => g.category === c && matchesWith.includes(g.id)),
      );
      const reason =
        sameCategory === 0
          ? `まだ持っていない${CATEGORY_LABELS[basic.category]}が加わり、組み合わせの幅が広がります。`
          : matchedCategories.length
            ? `手持ちの${matchedCategories.map((c) => CATEGORY_LABELS[c]).join('・')}と合わせやすい色です。`
            : '手持ちの服と合わせやすい定番です。';

      results.push({
        category: basic.category,
        color,
        subType: basic.subType,
        searchQuery: `${colorLabel(color)} ${basic.subType}`,
        reason,
        newOutfitCount: gained,
        matchesWith,
        // 持っていない種類を優先し、同じ種類が多いほど下げる
        wish: wishScore(basic, color, wish),
        // 今の季節に着られない服は後ろへ（冬に T シャツや短いパンツを先に勧めない）
        rank:
          (gained + (sameCategory === 0 ? 3 : 0)) * (basic.seasons.includes(season) ? 1 : 0.3) -
          sameCategory * 0.5,
      });
    }
  }

  // 好みに合うものを先に。同じ種類が並びすぎないよう、カテゴリごとに1つ → 服の名前ごとに1つ → 残り、の順に取る
  results.sort((a, b) => b.wish - a.wish || b.rank - a.rank);
  const picked: typeof results = [];
  for (const keyOf of [
    (r: (typeof results)[number]) => r.category,
    (r: (typeof results)[number]) => `${r.category}:${r.subType}`,
  ]) {
    const seen = new Set(picked.map(keyOf));
    for (const r of results) {
      if (picked.includes(r) || seen.has(keyOf(r))) continue;
      seen.add(keyOf(r));
      picked.push(r);
    }
  }
  for (const r of results) if (!picked.includes(r)) picked.push(r);

  return picked.slice(0, MAX_PURCHASES).map(({ rank: _rank, ...s }) => s);
}
