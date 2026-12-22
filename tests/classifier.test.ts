import { describe, expect, it } from 'vitest';
import {
  bankFromJson,
  classifyEmbedding,
  cutPrompts,
  decodeVectors,
  DEFAULT_LOCAL_MODEL,
  encodeVectors,
  guessCut,
  LABELS,
  normalize,
  PATTERN_PROMPTS,
  PATTERN_TEMPLATES,
  patternPrompts,
  scorePrompts,
  SKIRT_OR_SHORTS,
  softmax,
  TYPE_TEMPLATES,
  typePrompts,
  type Banks,
  type PromptBank,
  type TextEmbeddingsJson,
} from '../src/ai/local/classifier';
import { mergeAnalysis } from '../src/ai/local/index';
import bundled from '../src/ai/local/textEmbeddings.json';

const json = bundled as TextEmbeddingsJson;

describe('同梱の説明文の数値（textEmbeddings.json）', () => {
  it('いまの言い方・ひな型・モデルと一致している（違っていたら npm run ai:embeddings で作り直す）', () => {
    const types = bankFromJson(json, 'types', typePrompts(), TYPE_TEMPLATES, DEFAULT_LOCAL_MODEL);
    const patterns = bankFromJson(
      json,
      'patterns',
      patternPrompts(),
      PATTERN_TEMPLATES,
      DEFAULT_LOCAL_MODEL,
    );
    expect(types).not.toBeNull();
    expect(patterns).not.toBeNull();
    expect(types!.vectors).toHaveLength(typePrompts().length);
    expect(patterns!.vectors).toHaveLength(patternPrompts().length);
    const cuts = bankFromJson(json, 'cuts', cutPrompts(), TYPE_TEMPLATES, DEFAULT_LOCAL_MODEL);
    expect(cuts!.vectors).toHaveLength(cutPrompts().length);
    expect(json.dim).toBe(512);
  });
  it('数値は長さ1に正規化されている', () => {
    const types = bankFromJson(json, 'types', typePrompts(), TYPE_TEMPLATES, DEFAULT_LOCAL_MODEL)!;
    for (const v of types.vectors)
      expect(Math.sqrt(v.reduce((s, x) => s + x * x, 0))).toBeCloseTo(1, 3);
  });
  it('言い方が変わっていたら使わない（端末で計算し直す）', () => {
    expect(
      bankFromJson(
        json,
        'types',
        [...typePrompts(), 'a kimono'],
        TYPE_TEMPLATES,
        DEFAULT_LOCAL_MODEL,
      ),
    ).toBeNull();
    expect(
      bankFromJson(json, 'types', typePrompts(), ['a photo of {}'], DEFAULT_LOCAL_MODEL),
    ).toBeNull();
    expect(
      bankFromJson(json, 'types', typePrompts(), TYPE_TEMPLATES, 'Xenova/clip-vit-base-patch16'),
    ).toBeNull();
  });
});

describe('encodeVectors / decodeVectors', () => {
  it('int16 に量子化しても誤差は 1/32767 以内', () => {
    const vectors = [normalize([0.3, -0.4, 0.5, 0.1]), normalize([1, 0, 0, 0])];
    const back = decodeVectors(encodeVectors(vectors), 4);
    expect(back).toHaveLength(2);
    vectors.forEach((v, i) =>
      v.forEach((x, j) => expect(Math.abs(back[i][j] - x)).toBeLessThan(1 / 32767)),
    );
  });
});

/** テスト用の小さな説明文の数値。各言い方を別々の方向のベクトルにする */
function fakeBank(prompts: string[], dim: number): PromptBank {
  const vectors = prompts.map((_, i) => {
    const v = new Float32Array(dim);
    v[i % dim] = 1;
    return v;
  });
  return { prompts, templates: ['{}'], vectors };
}

describe('scorePrompts / classifyEmbedding', () => {
  it('softmax は合計1で、大きい値ほど高い', () => {
    const p = softmax([1, 2, 3]);
    expect(p.reduce((s, x) => s + x, 0)).toBeCloseTo(1);
    expect(p[2]).toBeGreaterThan(p[1]);
  });
  it('写真の数値に一番近い言い方が一番高い点数になる', () => {
    const bank = fakeBank(['a', 'b', 'c'], 3);
    const r = scorePrompts(normalize([0.9, 0.1, 0]), bank);
    expect(r[0].label).toBe('a');
    expect(r[0].score).toBeGreaterThan(r[1].score);
    expect(r.reduce((s, x) => s + x.score, 0)).toBeCloseTo(1);
  });
  it('種類と柄の両方を、同じ写真の数値から出す', () => {
    const dim = Math.max(typePrompts().length, patternPrompts().length, cutPrompts().length);
    const banks: Banks = {
      types: fakeBank(typePrompts(), dim),
      patterns: fakeBank(patternPrompts(), dim),
      cuts: fakeBank(cutPrompts(), dim),
    };
    // "jeans" の方向に強く寄せる
    const image = new Float32Array(dim);
    image[typePrompts().indexOf('jeans')] = 1;
    const r = classifyEmbedding(normalize(image), banks);
    expect(r.types[0].label.subType).toBe('デニム');
    expect(r.types).toHaveLength(LABELS.length);
    expect(r.patterns).toHaveLength(PATTERN_PROMPTS.length);
  });
});

describe('袖と丈の判定', () => {
  const cuts = bankFromJson(json, 'cuts', cutPrompts(), TYPE_TEMPLATES, DEFAULT_LOCAL_MODEL)!;
  /** その言い方にぴったりの写真のつもりの数値 */
  const like = (prompt: string) => cuts.vectors[cuts.prompts.indexOf(prompt)];

  it('長袖に見えれば「Tシャツ」でも長袖、半袖に見えれば「シャツ」でも半袖', () => {
    expect(guessCut(like('a long-sleeve t-shirt'), cuts, 'tops', 'Tシャツ')).toEqual({
      sleeve: 'long',
    });
    expect(guessCut(like('a short-sleeve button-up shirt'), cuts, 'tops', 'シャツ')).toEqual({
      sleeve: 'short',
    });
    expect(guessCut(like('a sleeveless dress'), cuts, 'onepiece', 'ワンピース')).toEqual({
      sleeve: 'none',
    });
  });
  it('アウターは丈も見る', () => {
    expect(guessCut(like('a knee-length puffer coat'), cuts, 'outer', 'ダウン').length).toBe(
      'middle',
    );
    expect(guessCut(like('a short puffer jacket'), cuts, 'outer', 'ダウン').length).toBe('short');
  });
  it('名前に書いてあれば、写真では決めない', () => {
    expect(guessCut(like('a short-sleeve t-shirt'), cuts, 'tops', '長袖Tシャツ')).toEqual({});
  });
});

describe('mergeAnalysis：服でないもの', () => {
  const palette = {
    colors: [
      {
        name: 'black' as const,
        hex: '#111111',
        rgb: [17, 17, 17] as [number, number, number],
        lab: [5, 0, 0],
        share: 1,
      },
    ],
    multiColor: false,
  };
  it('1位が「服ではないもの」なら、種類は分からないとして色だけ返す', () => {
    const other = LABELS.find((l) => l.category === null)!;
    const knit = LABELS.find((l) => l.subType === 'ニット')!;
    const r = mergeAnalysis(
      {
        types: [
          { label: other, score: 0.6 },
          { label: knit, score: 0.3 },
        ],
        patterns: [{ pattern: 'solid', score: 0.9 }],
        cut: {},
      },
      palette,
    );
    expect(r.category).toBeNull();
    expect(r.subType).toBeNull();
    expect(r.color).toBe('black');
    expect(r.confidence).toBe(0);
    expect(r.warning).toContain('服ではないもの');
    // 候補には服の種類だけを入れる
    expect(r.candidates.map((c) => c.subType)).toEqual(['ニット']);
  });
  it('服が1位なら、これまでどおり種類を返す', () => {
    const other = LABELS.find((l) => l.category === null)!;
    const knit = LABELS.find((l) => l.subType === 'ニット')!;
    const r = mergeAnalysis(
      {
        types: [
          { label: knit, score: 0.7 },
          { label: other, score: 0.2 },
        ],
        patterns: [{ pattern: 'solid', score: 0.9 }],
        cut: {},
      },
      palette,
    );
    expect(r.category).toBe('tops');
    expect(r.subType).toBe('ニット');
    expect(r.confidence).toBeCloseTo(0.7);
  });
});

describe('まちがえやすい種類と柄', () => {
  const shoe = LABELS.find((l) => l.category === 'shoes')!;
  const shirt = LABELS.find((l) => l.subType === 'シャツ')!;
  const merge = (label: typeof shoe, score: number, multiColor = false) =>
    mergeAnalysis(
      {
        types: [{ label, score: 0.9 }],
        patterns: [
          { pattern: 'stripe', score },
          { pattern: 'solid', score: 0.3 },
        ],
        cut: {},
      },
      {
        colors: [{ name: 'white', hex: '#fff', rgb: [255, 255, 255], lab: [100, 0, 0], share: 1 }],
        multiColor,
      },
    ).pattern;
  it('靴は、はっきり柄のときだけ柄にする（底やひもの色ちがいを柄にしない）', () => {
    expect(merge(shirt, 0.5)).toBe('stripe');
    expect(merge(shoe, 0.5)).toBe('solid');
    expect(merge(shoe, 0.2, true)).toBe('solid');
    expect(merge(shoe, 0.95)).toBe('stripe');
  });
  it('スカートとショートパンツは、見分け用の言い方で決め直す', () => {
    const banks = {
      types: bankFromJson(json, 'types', typePrompts(), TYPE_TEMPLATES, DEFAULT_LOCAL_MODEL)!,
      patterns: bankFromJson(
        json,
        'patterns',
        patternPrompts(),
        PATTERN_TEMPLATES,
        DEFAULT_LOCAL_MODEL,
      )!,
      cuts: bankFromJson(json, 'cuts', cutPrompts(), TYPE_TEMPLATES, DEFAULT_LOCAL_MODEL)!,
    };
    const like = (p: string) => banks.cuts.vectors[banks.cuts.prompts.indexOf(p)];
    for (const p of SKIRT_OR_SHORTS.skirt)
      expect(classifyEmbedding(like(p), banks).types[0].label.subType, p).toBe('スカート');
    expect(classifyEmbedding(like('shorts'), banks).types[0].label.subType).toBe('ショートパンツ');
  });
});
