// 「使いたい服」の選び方。いっしょに着られない服（ボトムス2着、ワンピースとトップス など）は入れかえる。
import type { Category, Garment } from './types';

/** 選べる数 */
export const MAX_MUST = 3;

const clash = (a: Category, b: Category): boolean =>
  a === b ||
  (a === 'onepiece' && (b === 'tops' || b === 'bottoms')) ||
  (b === 'onepiece' && (a === 'tops' || a === 'bottoms'));

/** 服を選ぶ・外す。いっしょに着られない服は外し、多すぎるときは古く選んだものから外す */
export function toggleMust(
  current: string[],
  id: string,
  garments: Pick<Garment, 'id' | 'category'>[],
): string[] {
  if (current.includes(id)) return current.filter((x) => x !== id);
  const kind = new Map(garments.map((g) => [g.id, g.category]));
  const added = kind.get(id);
  if (!added) return current;
  const rest = current.filter((x) => {
    const c = kind.get(x);
    return c && !clash(c, added);
  });
  return [...rest, id].slice(-MAX_MUST);
}
