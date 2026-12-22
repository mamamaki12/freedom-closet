import { describe, expect, it } from 'vitest';
import { backStack } from '../src/components/back';

/** ブラウザの履歴のまね。go のあとの popstate は、本物と同じく少し遅れて届く */
function fakeBrowser() {
  const entries: unknown[] = [null];
  let at = 0;
  const pending: (() => void)[] = [];
  const h = {
    get state() {
      return entries[at];
    },
    pushState(s: unknown) {
      entries.splice(at + 1);
      entries.push(s);
      at++;
    },
    go(n = 0) {
      pending.push(() => {
        at += n;
        stack.onPopState();
      });
    },
  };
  const stack = backStack(h, (f) => pending.push(f));
  const settle = () => {
    while (pending.length) pending.shift()!();
  };
  return {
    stack,
    settle,
    length: () => at,
    /** 端末の「戻る」。履歴の先頭ならアプリの外に出る */
    back() {
      if (at === 0) return 'left';
      at--;
      stack.onPopState();
      settle();
      return 'stayed';
    },
  };
}

describe('端末の「戻る」', () => {
  it('開いている画面を上から1つずつ閉じ、何もなければアプリの外に出る', () => {
    const b = fakeBrowser();
    const open: string[] = [];
    const show = (name: string) => {
      open.push(name);
      const remove = b.stack.add({
        close: () => {
          open.splice(open.indexOf(name), 1);
          remove();
        },
      });
      b.settle();
    };
    show('コーデのタブ');
    show('回して見る画面');
    expect(b.back()).toBe('stayed');
    expect(open).toEqual(['コーデのタブ']);
    expect(b.back()).toBe('stayed');
    expect(open).toEqual([]);
    expect(b.back()).toBe('left');
  });

  it('画面のボタンで閉じたら、履歴も1つ戻しておく（空振りの「戻る」を作らない）', () => {
    const b = fakeBrowser();
    const remove = b.stack.add({ close: () => undefined });
    b.settle();
    expect(b.length()).toBe(1);
    remove();
    b.settle();
    expect(b.length()).toBe(0);
  });

  it('閉じてすぐ別の画面を開いても、新しい画面は閉じない', () => {
    const b = fakeBrowser();
    let closed = 0;
    const remove = b.stack.add({ close: () => closed++ });
    b.settle();
    remove();
    b.stack.add({ close: () => closed++ });
    b.settle();
    expect(closed).toBe(0);
    expect(b.length()).toBe(1);
  });
});
