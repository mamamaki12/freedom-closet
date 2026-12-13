// 服の素材（ニット・デニム・綿など）ごとの、3Dでの見え方。
//   光り方（つや・毛羽のやわらかい光）・表面の細かい凹凸（編み目・織り目）・しわの深さと硬さ・すその厚み。
// 素材は本人が選んだもの（GarmentInfo.material）か、服の種類の名前から決める。
import type { Fabric, GarmentInfo } from '../domain/types';

export type { Fabric };

/** 表面の細かい凹凸の模様（weave.ts で作る） */
export type Weave =
  | 'jersey'
  | 'knit'
  | 'rib'
  | 'twill'
  | 'fineTwill'
  | 'plain'
  | 'felt'
  | 'crinkle'
  | 'pebble'
  | 'wale'
  | 'fleece'
  | 'smooth';

export interface FabricSpec {
  /** 光り方：粗さ（1 で完全なつや消し）・布らしいやわらかな光（sheen）・つや（specular） */
  roughness: number;
  sheen: number;
  sheenRoughness: number;
  specular: number;
  clearcoat?: number;
  clearcoatRoughness?: number;
  /** 表面の細かい凹凸と、その模様1枚の大きさ [横, 縦]（身長＝1。0.006 ≈ 1cm）、凹凸の強さ */
  weave: Weave;
  weaveSize: [number, number];
  bump: number;
  /** 糸の色のむら（杢・霜降り）の強さ */
  heather: number;
  /** デニムの白い横糸が見える強さ */
  weft?: number;
  /** しわ・ひだの深さ（身長＝1） */
  fold: number;
  /** 硬さ（0 やわらかい〜1 硬い）。硬いほど、しわが少なく大きく、ひだの山がとがる */
  stiff: number;
  /** 布の厚み（すそ・袖口のふちの厚み。身長＝1） */
  thick: number;
  /** すそ・袖口にリブ（ゴム編み）が付く素材 */
  rib?: boolean;
  /** しわの谷の暗さ（0〜1） */
  crease: number;
  /** しわの山の色落ち（デニムのあたり） */
  wear?: number;
}

const mm = (v: number) => v / 1700;

export const FABRIC_SPECS: Record<Fabric, FabricSpec> = {
  // Tシャツ・カットソー：細かい天竺編み。やわらかく、細かいしわがたくさん
  jersey: {
    roughness: 0.95,
    sheen: 0.45,
    sheenRoughness: 0.55,
    specular: 0.25,
    weave: 'jersey',
    weaveSize: [mm(28), mm(28)],
    bump: 0.6,
    heather: 0.06,
    fold: mm(9),
    stiff: 0.15,
    thick: mm(2),
    crease: 0.42,
  },
  // ニット・セーター：太い編み目。ふんわり毛羽立って、ふちにやわらかい光
  knit: {
    roughness: 1,
    sheen: 0.8,
    sheenRoughness: 0.7,
    specular: 0.06,
    weave: 'knit',
    weaveSize: [mm(46), mm(40)],
    bump: 1.4,
    heather: 0.12,
    fold: mm(10),
    stiff: 0.3,
    thick: mm(4),
    rib: true,
    crease: 0.45,
  },
  // スウェット・パーカー：厚手の裏毛。丸みのある太いしわ
  sweat: {
    roughness: 1,
    sheen: 0.7,
    sheenRoughness: 0.5,
    specular: 0.15,
    weave: 'jersey',
    weaveSize: [mm(34), mm(34)],
    bump: 0.5,
    heather: 0.1,
    fold: mm(11),
    stiff: 0.4,
    thick: mm(3.5),
    rib: true,
    crease: 0.42,
  },
  // シャツ：薄い平織り。ぱりっとした、少し角のあるしわ
  shirting: {
    roughness: 0.78,
    sheen: 0.3,
    sheenRoughness: 0.4,
    specular: 0.35,
    weave: 'plain',
    weaveSize: [mm(16), mm(16)],
    bump: 0.35,
    heather: 0.03,
    fold: mm(8),
    stiff: 0.55,
    thick: mm(1.2),
    crease: 0.42,
  },
  // ブラウス・ワンピース（とろみ素材）：しなやかに垂れて、つやがある
  silky: {
    roughness: 0.62,
    sheen: 0.6,
    sheenRoughness: 0.3,
    specular: 0.35,
    weave: 'smooth',
    weaveSize: [mm(20), mm(20)],
    bump: 0,
    heather: 0.02,
    fold: mm(10),
    stiff: 0.05,
    thick: mm(1),
    crease: 0.39,
  },
  // デニム：あや織りの斜めの線と白い横糸。硬くて、大きく角のあるしわ。山は色が落ちる
  denim: {
    roughness: 0.95,
    sheen: 0.15,
    sheenRoughness: 0.6,
    specular: 0.2,
    weave: 'twill',
    weaveSize: [mm(22), mm(22)],
    bump: 1,
    heather: 0.1,
    weft: 0.22,
    fold: mm(12),
    stiff: 0.8,
    thick: mm(2.5),
    crease: 0.53,
    wear: 0.28,
  },
  // チノ・綿のパンツ：細かいあや織り
  twill: {
    roughness: 0.9,
    sheen: 0.3,
    sheenRoughness: 0.5,
    specular: 0.25,
    weave: 'fineTwill',
    weaveSize: [mm(16), mm(16)],
    bump: 0.6,
    heather: 0.04,
    fold: mm(10),
    stiff: 0.6,
    thick: mm(2),
    crease: 0.48,
    wear: 0.1,
  },
  // ウールのコート：起毛したフェルトのような表面。重くて、ゆるやかな大きいひだ
  wool: {
    roughness: 1,
    sheen: 0.85,
    sheenRoughness: 0.55,
    specular: 0.12,
    weave: 'felt',
    weaveSize: [mm(40), mm(40)],
    bump: 0.7,
    heather: 0.06,
    fold: mm(13),
    stiff: 0.65,
    thick: mm(4.5),
    crease: 0.42,
  },
  // スラックス・ジャケット：細い糸のなめらかな織物。前の折り目
  suiting: {
    roughness: 0.75,
    sheen: 0.5,
    sheenRoughness: 0.35,
    specular: 0.3,
    weave: 'fineTwill',
    weaveSize: [mm(10), mm(10)],
    bump: 0.3,
    heather: 0.04,
    fold: mm(9),
    stiff: 0.55,
    thick: mm(1.8),
    crease: 0.42,
  },
  // ナイロン（ブルゾン・マウンテンパーカー）：しゃりっとした細かいしわと、つや
  nylon: {
    roughness: 0.45,
    sheen: 0.2,
    sheenRoughness: 0.3,
    specular: 0.6,
    weave: 'crinkle',
    weaveSize: [mm(60), mm(60)],
    bump: 0.8,
    heather: 0.02,
    fold: mm(10),
    stiff: 0.5,
    thick: mm(1.5),
    crease: 0.49,
  },
  // ダウン：ナイロンの表地に、ふくらんだ横の筋
  down: {
    roughness: 0.42,
    sheen: 0.25,
    sheenRoughness: 0.3,
    specular: 0.65,
    weave: 'crinkle',
    weaveSize: [mm(60), mm(60)],
    bump: 0.6,
    heather: 0.02,
    fold: mm(9),
    stiff: 0.45,
    thick: mm(5),
    crease: 0.56,
  },
  // レザー：細かいしぼと、つや
  leather: {
    roughness: 0.42,
    sheen: 0,
    sheenRoughness: 0.5,
    specular: 0.55,
    clearcoat: 0.35,
    clearcoatRoughness: 0.4,
    weave: 'pebble',
    weaveSize: [mm(14), mm(14)],
    bump: 0.5,
    heather: 0.04,
    fold: mm(11),
    stiff: 0.75,
    thick: mm(2),
    crease: 0.56,
  },
  // コーデュロイ：たての畝
  corduroy: {
    roughness: 0.95,
    sheen: 0.9,
    sheenRoughness: 0.35,
    specular: 0.1,
    weave: 'wale',
    weaveSize: [mm(24), mm(24)],
    bump: 1.2,
    heather: 0.04,
    fold: mm(11),
    stiff: 0.6,
    thick: mm(2.5),
    crease: 0.48,
  },
  // フリース・ボア：もこもこした毛足
  fleece: {
    roughness: 1,
    sheen: 1,
    sheenRoughness: 0.75,
    specular: 0.05,
    weave: 'fleece',
    weaveSize: [mm(30), mm(30)],
    bump: 1.3,
    heather: 0.1,
    fold: mm(11),
    stiff: 0.45,
    thick: mm(5),
    crease: 0.39,
  },
};

/** 服の種類の名前から素材を決める（上から順に、先に当てはまったもの） */
const RULES: [RegExp, Fabric][] = [
  [/ダウン|中綿|パファー/, 'down'],
  [/レザー|革|ライダース|スエード/, 'leather'],
  [/デニム|ジーンズ|ジーパン|Gジャン|ダンガリー/, 'denim'],
  [/コーデュロイ|コール天/, 'corduroy'],
  [/フリース|ボア/, 'fleece'],
  [/ニット|セーター|カーディガン|タートル|ケーブル|モヘア/, 'knit'],
  [/スウェット|トレーナー|パーカー|フーディ|ジャージ|ジョガー/, 'sweat'],
  [/マウンテン|ウインドブレーカー|ナイロン|ブルゾン|MA-?1|スタジャン|ジャンパー|コーチ/, 'nylon'],
  [/チェスター|ピーコート|ダッフル|ウール|ツイード|コート/, 'wool'],
  [/トレンチ|ステンカラー/, 'twill'],
  [/スラックス|テーラード|ブレザー|ジャケット|スーツ|センタープレス/, 'suiting'],
  [/チノ|カーゴ|ワーク|ベイカー|綿パン/, 'twill'],
  [/ブラウス|シフォン|サテン|とろみ|プリーツ|ワンピース|キャミ/, 'silky'],
  // 「Tシャツ」「ポロシャツ」は「シャツ」より先に見る
  [/Tシャツ|ロンT|カットソー|タンク|ポロ/, 'jersey'],
  [/シャツ|オックスフォード|リネン|麻/, 'shirting'],
];

/** 服の素材。本人が選んでいればそれ、なければ種類の名前（と分類）から */
export function fabricOf(g: Pick<GarmentInfo, 'category' | 'subType' | 'material'>): Fabric {
  if (g.material) return g.material;
  return guessFabric(g);
}

/** 種類の名前（と分類）から決めた素材（「自動」のときに使う） */
export function guessFabric(g: Pick<GarmentInfo, 'category' | 'subType'>): Fabric {
  // 「トレンチ」は「コート」より先に見る（トレンチコートはギャバジンの綿）
  if (/トレンチ|ステンカラー/.test(g.subType)) return 'twill';
  for (const [re, f] of RULES) if (re.test(g.subType)) return f;
  switch (g.category) {
    case 'tops':
      return 'jersey';
    case 'outer':
      return 'nylon';
    case 'bottoms':
      return /スカート/.test(g.subType) ? 'silky' : 'twill';
    case 'onepiece':
      return 'silky';
    case 'shoes':
      return 'leather';
  }
}
