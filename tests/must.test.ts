import { describe, expect, it } from 'vitest';
import { toggleMust } from '../src/domain/must';

const garments = [
  { id: 't1', category: 'tops' },
  { id: 't2', category: 'tops' },
  { id: 'b1', category: 'bottoms' },
  { id: 'b2', category: 'bottoms' },
  { id: 'd1', category: 'onepiece' },
  { id: 'o1', category: 'outer' },
  { id: 's1', category: 'shoes' },
] as const;
const pick = (...ids: string[]) =>
  ids.reduce<string[]>((cur, id) => toggleMust(cur, id, [...garments]), []);

describe('使いたい服の選び方', () => {
  it('同じ種類は、あとから選んだほうに入れかわる', () => {
    expect(pick('b1', 't1', 'b2')).toEqual(['t1', 'b2']);
  });
  it('ワンピースと、トップス・ボトムスは、いっしょに選べない', () => {
    expect(pick('t1', 'b1', 'o1', 'd1')).toEqual(['o1', 'd1']);
    expect(pick('d1', 's1', 'b1')).toEqual(['s1', 'b1']);
  });
  it('もう一度押すと外れ、4着目を選ぶと古いものから外れる', () => {
    expect(pick('t1', 'b1', 't1')).toEqual(['b1']);
    expect(pick('t1', 'b1', 'o1', 's1')).toEqual(['b1', 'o1', 's1']);
  });
});
