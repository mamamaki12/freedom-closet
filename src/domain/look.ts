// コーデを「着たときの形」にする。イラストの描き分けと、似た着こなし写真の検索語に使う。
import type { Category, ColorName, Cut, GarmentInfo, Length, Sleeve } from './types';
import type { Profile } from './profile';

/**
 * えりの形（3Dで作り分ける）。crew: 丸首のリブ、v: Vネック、plain: ふちを折り返しただけ、
 * collar: シャツのえり、stand: 立ちえり・タートルネック、hood: フード、lapel: ジャケット・コートのえり、
 * hood-in: 上着の中に着たパーカーのフード（背中には垂らさず、首のまわりだけに見せる）
 */
export type Neck = 'crew' | 'v' | 'plain' | 'collar' | 'stand' | 'hood' | 'hood-in' | 'lapel';

/** イラストと3Dで描く形。服の種類の名前（subType）と、写真から見た（または本人が選んだ）袖と丈から決める */
export type LookShape =
  | { kind: 'top'; sleeve: Sleeve; hem: 'short' | 'normal' | 'long'; neck?: Neck }
  | {
      kind: 'outer';
      length: 'short' | 'middle' | 'long';
      puffy: boolean;
      sleeve: 'none' | 'long';
      neck?: Neck;
    }
  | { kind: 'pants'; width: 'slim' | 'regular' | 'wide'; length: 'short' | 'full' }
  | { kind: 'skirt'; length: 'mini' | 'knee' | 'long' }
  | { kind: 'dress'; sleeve: Sleeve; length: 'knee' | 'long'; neck?: Neck }
  | { kind: 'shoes'; style: 'sneakers' | 'leather' | 'boots' | 'sandals' };

const has = (s: string, re: RegExp) => re.test(s);

/** 服の種類の名前から、えりの形を決める（上から順に、先に当てはまったもの） */
function neckOf(category: 'tops' | 'outer' | 'onepiece', s: string): Neck {
  const rules: [RegExp, Neck][] =
    category === 'tops'
      ? [
          [/パーカー|フーディ|フード/, 'hood'],
          [/タートル|ハイネック|モックネック|ボトルネック/, 'stand'],
          [/Vネック|カーディガン/, 'v'],
          [/ポロ/, 'collar'],
          [/Tシャツ|ロンT|スウェット|トレーナー/, 'crew'],
          [/シャツ/, 'collar'],
          [/ブラウス|キャミ|タンク|ノースリーブ/, 'plain'],
        ]
      : category === 'outer'
        ? [
            [/パーカー|フード|マウンテン|ウインドブレーカー/, 'hood'],
            [/カーディガン/, 'v'],
            [/デニム|Gジャン|シャツ/, 'collar'],
            [/ダウン|中綿|ブルゾン|MA-?1|ジャンパー|スタジャン|フリース|ベスト/, 'stand'],
            [/ジャケット|コート|トレンチ|チェスター|ブレザー|テーラード/, 'lapel'],
          ]
        : [
            [/シャツ/, 'collar'],
            [/Vネック/, 'v'],
          ];
  for (const [re, neck] of rules) if (re.test(s)) return neck;
  return category === 'tops' ? 'crew' : category === 'outer' ? 'stand' : 'plain';
}

/** 名前に書いてある袖と丈（「長袖Tシャツ」「ノースリーブワンピース」「ロングダウン」）。書いてなければ省略 */
export function namedCut(category: Category, subType: string): Cut {
  const s = subType.replace(/ロングスリーブ/, '長袖');
  const pick = <T>(rules: [RegExp, T][]) => rules.find(([re]) => re.test(s))?.[1];
  const sleeve =
    category === 'bottoms' || category === 'shoes'
      ? undefined
      : pick<Sleeve>([
          [/ノースリーブ|タンク|キャミ|ベスト|ジレ/, 'none'],
          [/長袖|ロンT/, 'long'],
          [/半袖/, 'short'],
        ]);
  const length: Record<Category, [RegExp, Length][]> = {
    tops: [
      [/クロップ|ショート丈/, 'short'],
      [/チュニック|ロング/, 'long'],
    ],
    outer: [
      [/ロング|トレンチ|チェスター/, 'long'],
      [/ショート/, 'short'],
    ],
    bottoms: [
      [/ミニ|ショート|ハーフ|短パン/, 'short'],
      [/ロング|マキシ|フレア/, 'long'],
    ],
    onepiece: [[/ロング|マキシ/, 'long']],
    shoes: [],
  };
  return { sleeve, length: pick(length[category]) };
}

/** 袖を写真から見ていない服か（名前に書いてある服は見なくてよい） */
export function needsCut(g: Pick<GarmentInfo, 'category' | 'subType'> & Cut): boolean {
  return (
    (g.category === 'tops' || g.category === 'outer' || g.category === 'onepiece') &&
    !g.sleeve &&
    !namedCut(g.category, g.subType).sleeve
  );
}

/** 袖と丈。本人が選んだもの・写真から見たもの → 名前に書いてあるもの → その種類でふつうのもの、の順 */
export function cutOf(g: Pick<GarmentInfo, 'category' | 'subType'> & Cut): Required<Cut> {
  const named = namedCut(g.category, g.subType);
  const usual: Required<Cut> = {
    // ワンピースは夏物が多いので半袖（写真があれば写真から決まる）
    sleeve:
      g.category === 'onepiece' || (g.category === 'tops' && has(g.subType, /Tシャツ|ポロ/))
        ? 'short'
        : 'long',
    length:
      g.category === 'outer'
        ? has(g.subType, /コート/)
          ? 'middle'
          : 'short'
        : g.category === 'bottoms' && !has(g.subType, /スカート/)
          ? 'long'
          : 'middle',
  };
  return {
    sleeve: g.sleeve ?? named.sleeve ?? usual.sleeve,
    length: g.length ?? named.length ?? usual.length,
  };
}

/** 幅のあるボトムスか（ミニやタイトのスカートはふくまない） */
export function isRoomy(g: Pick<GarmentInfo, 'category' | 'subType'> & Cut): boolean {
  if (g.category !== 'bottoms' || has(g.subType, /タイト|ペンシル/)) return false;
  return has(g.subType, /スカート/)
    ? cutOf(g).length !== 'short'
    : has(g.subType, /ワイド|フレア|ガウチョ|バギー/);
}

/** 本人が選び直せる袖と丈（種類によって、選べるものと呼び方が違う） */
export function cutChoices(g: Pick<GarmentInfo, 'category' | 'subType'>): {
  sleeve: [Sleeve, string][];
  length: [Length, string][];
} {
  const long: [Sleeve, string] = ['long', '長袖'];
  const short: [Sleeve, string] = ['short', '半袖'];
  const none: [Sleeve, string] = ['none', '袖なし'];
  switch (g.category) {
    case 'tops':
      return {
        sleeve: [long, short, none],
        length: [
          ['short', '短め'],
          ['middle', 'ふつうの丈'],
          ['long', '長め'],
        ],
      };
    case 'outer':
      return {
        sleeve: [long, none],
        length: [
          ['short', '腰まで'],
          ['middle', 'ひざ上'],
          ['long', 'ひざ下'],
        ],
      };
    case 'onepiece':
      return {
        sleeve: [long, short, none],
        length: [
          ['middle', 'ひざ丈'],
          ['long', 'ロング'],
        ],
      };
    case 'bottoms':
      return {
        sleeve: [],
        length: has(g.subType, /スカート/)
          ? [
              ['short', 'ミニ'],
              ['middle', 'ひざ丈'],
              ['long', 'ロング'],
            ]
          : [
              ['short', 'ショート'],
              ['long', 'フルレングス'],
            ],
      };
    case 'shoes':
      return { sleeve: [], length: [] };
  }
}

export function lookShape(g: Pick<GarmentInfo, 'category' | 'subType'> & Cut): LookShape {
  const s = g.subType;
  const cut = cutOf(g);
  switch (g.category) {
    case 'tops':
      return {
        kind: 'top',
        sleeve: cut.sleeve,
        hem: cut.length === 'middle' ? 'normal' : cut.length,
        neck: neckOf('tops', s),
      };
    case 'outer':
      return {
        kind: 'outer',
        length: cut.length,
        puffy: has(s, /ダウン|中綿|ダウンジャケット/),
        sleeve: cut.sleeve === 'none' ? 'none' : 'long',
        neck: neckOf('outer', s),
      };
    case 'bottoms':
      if (has(s, /スカート/))
        return {
          kind: 'skirt',
          length: cut.length === 'short' ? 'mini' : cut.length === 'middle' ? 'knee' : 'long',
        };
      return {
        kind: 'pants',
        width: has(s, /ワイド|ガウチョ|バギー|カーゴ/)
          ? 'wide'
          : has(s, /スキニー|スリム|レギンス|スラックス/)
            ? 'slim'
            : 'regular',
        length: cut.length === 'short' ? 'short' : 'full',
      };
    case 'onepiece':
      return {
        kind: 'dress',
        sleeve: cut.sleeve,
        length: cut.length === 'long' ? 'long' : 'knee',
        neck: neckOf('onepiece', s),
      };
    case 'shoes':
      return {
        kind: 'shoes',
        style: has(s, /ブーツ/)
          ? 'boots'
          : has(s, /サンダル|ミュール/)
            ? 'sandals'
            : has(s, /革|ローファー|パンプス|ヒール/)
              ? 'leather'
              : 'sneakers',
      };
  }
}

/** イラストの枠いっぱいになる身長。これより低い人は小さく描く */
export const FIGURE_BASE_HEIGHT = 190;

export interface BodyShape {
  /** 背の高さ。枠いっぱいを1とした倍率 */
  scale: number;
  /** 肩・腕・脚の太さの倍率 */
  width: number;
  /** おなかまわりの倍率。体重が重めだと肩より大きく増える */
  belly: number;
  /** メンズ・レディース（肩と腰の形） */
  curvy: boolean;
  /** 体格指数（体重÷身長²）。分からなければ21。3Dの標準体型の太さに使う */
  bmi: number;
  /** 身長と体重の両方が登録されているか */
  known: boolean;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** 身長・体重から、イラストの体の大きさと太さを決める。分からないところは標準 */
export function bodyShape(profile: Profile): BodyShape {
  const { heightCm, weightKg } = profile;
  const curvy = profile.fit === 'womens';
  // 体重だけ分かるときは、平均くらいの身長として太さを出す
  const h = heightCm ?? (curvy ? 158 : profile.fit === 'mens' ? 171 : 165);
  const bmi = weightKg ? weightKg / (h / 100) ** 2 : 21;
  return {
    scale: heightCm ? clamp(heightCm / FIGURE_BASE_HEIGHT, 0.75, 1) : 0.9,
    width: clamp(1 + (bmi - 21) * 0.04, 0.82, 1.35),
    belly: clamp(1 + (bmi - 21) * 0.075, 0.8, 1.7),
    curvy,
    bmi,
    known: !!heightCm && !!weightKg,
  };
}

// 検索語は英語にする（写真サイトの検索は英語のほうが見つかりやすい）
const COLOR_EN: Record<ColorName, string> = {
  black: 'black',
  white: 'white',
  gray: 'gray',
  navy: 'navy',
  blue: 'blue',
  lightblue: 'light blue',
  beige: 'beige',
  brown: 'brown',
  khaki: 'khaki',
  green: 'green',
  red: 'red',
  pink: 'pink',
  yellow: 'yellow',
  orange: 'orange',
  purple: 'purple',
};

const SUBTYPE_EN: Record<Category, [RegExp, string][]> = {
  tops: [
    [/Tシャツ|ロンT/, 't-shirt'],
    [/ブラウス/, 'blouse'],
    [/シャツ/, 'shirt'],
    [/ニット|セーター/, 'sweater'],
    [/スウェット|トレーナー/, 'sweatshirt'],
    [/パーカー/, 'hoodie'],
  ],
  outer: [
    [/デニム|Gジャン/, 'denim jacket'],
    [/カーディガン/, 'cardigan'],
    [/ダウン/, 'puffer jacket'],
    [/トレンチ/, 'trench coat'],
    [/コート/, 'coat'],
    [/パーカー/, 'hoodie'],
  ],
  bottoms: [
    [/スカート/, 'skirt'],
    [/ショート|短パン|ハーフ/, 'shorts'],
    [/ワイド/, 'wide leg pants'],
    [/スラックス/, 'slacks'],
    [/チノ/, 'chinos'],
    [/デニム|ジーンズ/, 'jeans'],
  ],
  onepiece: [],
  shoes: [],
};

const CATEGORY_EN: Record<Category, string> = {
  tops: 'top',
  outer: 'jacket',
  bottoms: 'pants',
  onepiece: 'dress',
  shoes: 'shoes',
};

/** 「navy shirt beige wide leg pants outfit」のような検索語。靴は省き、目立つ服から最大3つ */
export function lookQuery(
  items: Pick<GarmentInfo, 'category' | 'color' | 'subType'>[],
  profile: Profile = {},
): string {
  const order = ['outer', 'onepiece', 'tops', 'bottoms'];
  const words = items
    .filter((g) => g.category !== 'shoes')
    .sort((a, b) => order.indexOf(a.category) - order.indexOf(b.category))
    .slice(0, 3)
    .map(
      (g) =>
        `${COLOR_EN[g.color]} ${SUBTYPE_EN[g.category].find(([re]) => re.test(g.subType))?.[1] ?? CATEGORY_EN[g.category]}`,
    );
  const who = profile.fit === 'mens' ? 'men' : profile.fit === 'womens' ? 'women' : '';
  return [...words, who, 'outfit'].filter(Boolean).join(' ');
}
