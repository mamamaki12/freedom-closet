// 端末内AIのコーデ提案。種類・色・気温・目的・過去の評価から点数を付けて上位3案を選ぶ。
import { colorHarmony, garmentLabel, paletteOf, patternBalance } from '../../domain/colors';
import { cutOf, isRoomy } from '../../domain/look';
import { bodyTips, type Profile } from '../../domain/profile';
import type {
  Feedback,
  Formality,
  GarmentInfo,
  Outfit,
  OutfitRequest,
  Purpose,
  Season,
  Warmth,
} from '../../domain/types';
import { outfitKey } from '../../domain/types';
import { MAX_OUTFITS } from '../types';

const PURPOSE_FORMALITY: Record<Purpose, Formality[]> = {
  everyday: ['casual', 'smart'],
  work: ['smart', 'formal'],
  date: ['smart', 'casual'],
  outdoor: ['casual'],
  formal: ['formal', 'smart'],
};

/** 気温に合う季節と、トップス・アウターに求める暖かさ */
export function climateFor(temperatureC: number | undefined): {
  seasons: Season[];
  outer: 'none' | 'optional' | 'required';
  warmth: Warmth;
} {
  if (temperatureC === undefined) return { seasons: [], outer: 'optional', warmth: 2 };
  if (temperatureC >= 25) return { seasons: ['summer'], outer: 'none', warmth: 1 };
  if (temperatureC >= 20)
    return { seasons: ['spring', 'summer', 'autumn'], outer: 'none', warmth: 1 };
  if (temperatureC >= 15) return { seasons: ['spring', 'autumn'], outer: 'optional', warmth: 2 };
  if (temperatureC >= 10)
    return { seasons: ['spring', 'autumn', 'winter'], outer: 'required', warmth: 2 };
  return { seasons: ['winter'], outer: 'required', warmth: 3 };
}

interface Combo {
  items: GarmentInfo[];
}

/**
 * 手持ちの服から、着られる組み合わせを全部作る（トップス×ボトムス or ワンピース、＋アウター、＋靴）。
 * required を渡すと、その服を含む組み合わせだけを作る（買い足し候補の計算を速くするため）。
 * wearOuter は、暑い日でもアウターを必ず入れる（本人がアウターを「使いたい服」に選んだとき）。
 */
export function buildCombos(
  closet: GarmentInfo[],
  temperatureC?: number,
  required?: GarmentInfo,
  wearOuter = false,
): Combo[] {
  const by = (c: GarmentInfo['category']) => closet.filter((g) => g.category === c);
  const tops = by('tops');
  const bottoms = by('bottoms');
  const onepieces = by('onepiece');
  const outers = by('outer');
  const shoes = by('shoes');
  const outer = wearOuter ? 'required' : climateFor(temperatureC).outer;

  const req = required?.category;
  const only = (c: GarmentInfo['category'], list: GarmentInfo[]) =>
    req === c ? [required!] : list;

  const bases: GarmentInfo[][] = [];
  if (req !== 'onepiece')
    for (const t of only('tops', tops))
      for (const b of only('bottoms', bottoms)) bases.push([t, b]);
  if (req !== 'tops' && req !== 'bottoms')
    for (const o of only('onepiece', onepieces)) bases.push([o]);

  let outerOptions: (GarmentInfo | null)[] =
    outer === 'none'
      ? [null]
      : outer === 'required' && outers.length > 0
        ? outers
        : [null, ...outers];
  if (req === 'outer') outerOptions = outer === 'none' ? [] : [required!];
  const shoeOptions: (GarmentInfo | null)[] =
    req === 'shoes' ? [required!] : shoes.length > 0 ? shoes : [null];

  const combos: Combo[] = [];
  for (const base of bases)
    for (const o of outerOptions)
      for (const s of shoeOptions) {
        const items = [...base];
        if (o) items.push(o);
        if (s) items.push(s);
        combos.push({ items });
      }
  return combos;
}

interface FeedbackIndex {
  dislikedOutfits: Set<string>;
  likedOutfits: Set<string>;
  /** 服2着の組み合わせごとの好み（好き +1 / 好みじゃない -1 の合計） */
  pairs: Map<string, number>;
}

function pairKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

export function indexFeedback(feedback: Feedback[]): FeedbackIndex {
  const idx: FeedbackIndex = {
    dislikedOutfits: new Set(),
    likedOutfits: new Set(),
    pairs: new Map(),
  };
  for (const f of feedback) {
    (f.liked ? idx.likedOutfits : idx.dislikedOutfits).add(f.outfitKey);
    const ids = f.garmentIds;
    for (let i = 0; i < ids.length; i++)
      for (let j = i + 1; j < ids.length; j++) {
        const k = pairKey(ids[i], ids[j]);
        idx.pairs.set(k, (idx.pairs.get(k) ?? 0) + (f.liked ? 1 : -1));
      }
  }
  return idx;
}

export interface ScoredCombo {
  items: GarmentInfo[];
  score: number;
  reasons: string[];
}

export function scoreCombo(
  items: GarmentInfo[],
  request: OutfitRequest,
  fb: FeedbackIndex,
): ScoredCombo {
  const reasons: string[] = [];
  let score = 0;

  // 色（柄ものは柄の色も数える）
  const harmony = colorHarmony(paletteOf(items));
  score += harmony.score;
  reasons.push(...harmony.reasons);

  // 柄は1点まで
  const pattern = patternBalance(items);
  score += pattern.score;
  reasons.push(...pattern.reasons);

  // 季節・気温
  const climate = climateFor(request.temperatureC);
  if (climate.seasons.length > 0) {
    // 季節の合わない靴・ボトムス・アウター（寒い日のサンダルやデニムジャケット、真夏のブーツ）は、
    // 重ね着で調節できないので大きく引く
    for (const g of items)
      if (g.seasons.length > 0 && !g.seasons.some((s) => climate.seasons.includes(s)))
        score -= g.category === 'tops' || g.category === 'onepiece' ? 1.5 : 3;
    const main = items.find((g) => g.category === 'tops' || g.category === 'onepiece');
    if (main) score -= Math.abs(main.warmth - climate.warmth) * 0.75;
    const outer = items.find((g) => g.category === 'outer');
    if (outer && request.temperatureC !== undefined) {
      const name = outer.subType || 'アウター';
      reasons.push(
        climate.outer === 'none'
          ? `気温${request.temperatureC}℃では、${name}は暑いかもしれません。冷房のきいた所や夜に羽織るのに向いています。`
          : `気温${request.temperatureC}℃なので、${name}を重ねています。脱いでもまとまる組み合わせです。`,
      );
    }
  }

  // 目的とのきれいめ度
  const wanted = PURPOSE_FORMALITY[request.purpose];
  for (const g of items) {
    if (g.formality === wanted[0]) score += 0.5;
    else if (!wanted.includes(g.formality)) score -= 1;
  }
  if (request.purpose === 'formal') {
    const casual = items.filter((g) => g.formality === 'casual');
    if (casual.length)
      reasons.push(
        `${casual.map((g) => g.subType || '服').join('と')}はカジュアルなので、改まった場では浮くかもしれません。`,
      );
  }

  // 外で動く日に、脱げやすい・歩きにくい靴はすすめない
  if (
    request.purpose === 'outdoor' &&
    items.some((g) => g.category === 'shoes' && /サンダル|ヒール|パンプス|ミュール/.test(g.subType))
  )
    score -= 2;

  // 好みの記録
  const key = outfitKey(items.map((g) => g.id));
  if (fb.likedOutfits.has(key)) {
    score += 1.5;
    reasons.push('前に「好き」を付けた組み合わせです。');
  }
  let pairScore = 0;
  for (let i = 0; i < items.length; i++)
    for (let j = i + 1; j < items.length; j++)
      pairScore += fb.pairs.get(pairKey(items[i].id, items[j].id)) ?? 0;
  score += Math.max(-3, Math.min(3, pairScore * 0.5));

  // 最近着た服は少し後回し（昨日と同じ服にならないように。靴は毎日でもよいので数えない）
  score -= recentWearPenalty(items, request.recentlyWorn);

  // 自由記述の好み（端末内AIは簡単なキーワードだけ見る）
  const pref = request.preference ?? '';
  if (
    /明る|華やか|派手/.test(pref) &&
    items.some((g) => !['black', 'gray', 'navy', 'brown'].includes(g.color))
  )
    score += 0.5;
  if (
    /落ち着|シック|地味|モノトーン/.test(pref) &&
    items.every((g) => ['black', 'white', 'gray', 'navy'].includes(g.color))
  )
    score += 0.5;

  reasons.push(...stylingTips(items, request));
  return { items, score, reasons };
}

/** 直近に着た服ほど大きく引く（1件目=昨日相当 1.0、2件目 0.6、3件目 0.3）。靴は除く */
export function recentWearPenalty(
  items: GarmentInfo[],
  recent: OutfitRequest['recentlyWorn'],
): number {
  if (!recent?.length) return 0;
  const weights = [1, 0.6, 0.3];
  let penalty = 0;
  for (const g of items) {
    if (g.category === 'shoes') continue;
    const idx = recent.findIndex((r) => r.garmentIds.includes(g.id));
    if (idx >= 0 && idx < weights.length) penalty += weights[idx];
  }
  return Math.min(2.5, penalty);
}

/** 袖・裾などの着こなしのコツ（種類の名前と、袖・丈から判断） */
export function stylingTips(
  items: GarmentInfo[],
  { temperatureC, purpose }: Partial<OutfitRequest> = {},
): string[] {
  const tips: string[] = [];
  const top = items.find((g) => g.category === 'tops');
  const bottom = items.find((g) => g.category === 'bottoms');
  const outer = items.find((g) => g.category === 'outer');
  const has = (g: GarmentInfo | undefined, re: RegExp) => !!g && re.test(g.subType);

  if (top && bottom && isRoomy(bottom)) {
    tips.push(
      `ボトムスにボリュームがあるので、${top.subType || 'トップス'}の裾は前だけ入れるとバランスが取りやすいです。`,
    );
  } else if (top && has(bottom, /スキニー|スリム|テーパード/)) {
    tips.push(
      `細身のボトムスなので、${top.subType || 'トップス'}は外に出してゆるさを足すと今っぽく見えます。`,
    );
  }
  // 「Tシャツ」は袖をまくる対象にしない
  const shirt = /(?<![TＴロ])シャツ|ブラウス/;
  // 寒い日と、改まった場では、袖をまくらない
  const keepSleeves = (temperatureC !== undefined && temperatureC < 10) || purpose === 'formal';
  const longShirt = has(top, shirt) && cutOf(top!).sleeve === 'long' && !keepSleeves;
  if (longShirt && outer && cutOf(outer).sleeve !== 'none') {
    tips.push('アウターの袖を少しまくって、シャツの袖口をのぞかせると軽く見えます。');
  } else if (longShirt) {
    tips.push('シャツの袖を2回ほどまくると、こなれた印象になります。');
  }
  if (has(top, /ニット|セーター|スウェット|パーカー/) && bottom && bottom.formality !== 'casual') {
    tips.push('カジュアルなトップスにきれいめのボトムスを合わせて、ほどよく大人っぽくしています。');
  }
  if (purpose === 'formal') return tips;
  // すそが靴に届かない丈（ショートパンツ・スカート）と、すそを中に入れることもあるブーツには言わない
  const shoes = items.find((g) => g.category === 'shoes');
  if (
    has(bottom, /デニム|ジーンズ/) &&
    !has(bottom, /スカート/) &&
    cutOf(bottom!).length === 'long' &&
    shoes &&
    !has(shoes, /ブーツ/)
  ) {
    tips.push('デニムの裾は靴に少しかかる長さか、1回ロールアップすると足元がすっきりします。');
  }
  return tips;
}

function titleFor(items: GarmentInfo[]): string {
  return items
    .filter((g) => g.category !== 'shoes')
    .map((g) => garmentLabel(g))
    .join(' × ');
}

/** 似た案ばかりにならないように、服がかぶる案は後回しにしながら上位を選ぶ */
export function pickDiverse(scored: ScoredCombo[], n: number): ScoredCombo[] {
  const sorted = [...scored].sort((a, b) => b.score - a.score);
  const picked: ScoredCombo[] = [];
  const used = new Map<string, number>();
  const clothes = (c: ScoredCombo) =>
    outfitKey(c.items.filter((g) => g.category !== 'shoes').map((g) => g.id));
  const pickedClothes = new Set<string>();
  const remaining = [...sorted];
  while (picked.length < n && remaining.length > 0) {
    let bestIdx = 0;
    let bestVal = -Infinity;
    for (let i = 0; i < remaining.length; i++) {
      // 靴は持っている数が少ないので軽めに数える（それでも3案とも同じ靴にはなりにくくする）
      const overlap = remaining[i].items.reduce(
        (s, g) => s + (used.get(g.id) ?? 0) * (g.category === 'shoes' ? 0.5 : 1),
        0,
      );
      // 靴だけ違う案は、見た目がほとんど同じなので、ほかに案があれば出さない
      const same = pickedClothes.has(clothes(remaining[i])) ? 5 : 0;
      const val = remaining[i].score - overlap * 1.2 - same;
      if (val > bestVal) {
        bestVal = val;
        bestIdx = i;
      }
    }
    const [c] = remaining.splice(bestIdx, 1);
    picked.push(c);
    pickedClothes.add(clothes(c));
    for (const g of c.items) used.set(g.id, (used.get(g.id) ?? 0) + 1);
  }
  return picked;
}

/** 全部の組み合わせを調べる上限。これより多いときは、上下の相性がよいものに絞ってから、アウターと靴を合わせる */
const MAX_COMBOS = 12_000;

/**
 * 服が多いとき（100着で数十万通り）に、画面が固まらないよう、調べる組み合わせを先に減らす。
 * 上下（またはワンピース）の点数がよい順に残す。同じ服ばかり残らないよう、1着あたりの数には上限を付ける
 */
function shortlist(
  closet: GarmentInfo[],
  request: OutfitRequest,
  fb: FeedbackIndex,
  wearOuter: boolean,
): Combo[] {
  const of = (c: GarmentInfo['category']) => closet.filter((g) => g.category === c);
  const [tops, bottoms, onepieces, outers, shoes] = (
    ['tops', 'bottoms', 'onepiece', 'outer', 'shoes'] as const
  ).map(of);
  const bases = tops.length * bottoms.length + onepieces.length;
  const perBase = (outers.length + 1) * Math.max(1, shoes.length);
  if (bases * perBase <= MAX_COMBOS)
    return buildCombos(closet, request.temperatureC, undefined, wearOuter);

  const best = (list: GarmentInfo[][], n: number, perItem: number) => {
    const count = new Map<string, number>();
    const out: GarmentInfo[][] = [];
    const ranked = list
      .map((items) => ({ items, score: scoreCombo(items, request, fb).score }))
      .sort((a, b) => b.score - a.score);
    for (const { items } of ranked) {
      if (out.length >= n) break;
      if (items.some((g) => (count.get(g.id) ?? 0) >= perItem)) continue;
      for (const g of items) count.set(g.id, (count.get(g.id) ?? 0) + 1);
      out.push(items);
    }
    return out;
  };
  const kept = best(
    [...tops.flatMap((t) => bottoms.map((b) => [t, b])), ...onepieces.map((o) => [o])],
    60,
    6,
  );
  return kept.flatMap((base) => {
    // 上下ごとに、合うアウターと靴を選ぶ（上下は決まっているので、1着あたりの上限はなし）
    const pick = (list: GarmentInfo[], n: number) =>
      best(
        list.map((g) => [...base, g]),
        n,
        Infinity,
      ).flatMap((items) => items.slice(-1));
    return buildCombos(
      [...base, ...pick(outers, 6), ...pick(shoes, 6)],
      request.temperatureC,
      undefined,
      wearOuter,
    );
  });
}

export function suggestOutfitsLocal(
  closet: GarmentInfo[],
  request: OutfitRequest,
  feedback: Feedback[],
  profile: Profile = {},
): Outfit[] {
  const fb = indexFeedback(feedback);
  const shown = new Set(request.exclude ?? []);
  // 「使いたい服」と同じ種類の、ほかの服は使わない
  const must = closet.filter((g) => request.mustInclude.includes(g.id));
  const usable = closet.filter(
    (g) => must.includes(g) || !must.some((m) => m.category === g.category),
  );
  const wearOuter = must.some((g) => g.category === 'outer');
  let combos = shortlist(usable, request, fb, wearOuter)
    .filter((c) => request.mustInclude.every((id) => c.items.some((g) => g.id === id)))
    .filter((c) => {
      const key = outfitKey(c.items.map((g) => g.id));
      return !fb.dislikedOutfits.has(key) && !shown.has(key);
    });
  // 改まった場には、カジュアルな服がいちばん少ない組み合わせだけを出す
  if (request.purpose === 'formal') {
    const casual = (c: Combo) => c.items.filter((g) => g.formality === 'casual').length;
    const least = combos.reduce((m, c) => Math.min(m, casual(c)), Infinity);
    combos = combos.filter((c) => casual(c) === least);
  }

  const scored = combos.map((c) => scoreCombo(c.items, request, fb));
  // 体型からのひとことは、どの案にも当てはまることが多いので、同じ文は1回だけ出す
  const said = new Set<string>();
  return pickDiverse(scored, MAX_OUTFITS).map((s) => {
    const ids = s.items.map((g) => g.id);
    // トップスの裾の助言は1つだけにする（「外に出す」と「前だけ入れる」が並ばないように、体型に合わせた方を残す）
    const body = bodyTips(s.items, profile).filter((t) => !said.has(t));
    for (const t of body) said.add(t);
    const hem = /裾は前だけ入れる|裾を前だけ入れて|は外に出して/;
    const reasons = body.some((t) => hem.test(t))
      ? s.reasons.filter((r) => !hem.test(r))
      : s.reasons;
    // 改まった場では、裾を出したり前だけ入れたりしない
    const explanation = [...reasons, ...body].filter(
      (t) => request.purpose !== 'formal' || !hem.test(t),
    );
    return {
      key: outfitKey(ids),
      garmentIds: ids,
      title: titleFor(s.items),
      explanation,
      score: s.score,
    };
  });
}
