// 端末の「戻る」（Android のボタン・画面の端からのスワイプ・ブラウザの戻る）で、開いている画面を1つずつ閉じる。
// 開いている画面の数だけ履歴を積んでおき、「戻る」で履歴が減ったら、いちばん上の画面を閉じる。
import { useEffect, useRef } from 'react';

type Layer = { close: () => void };

/** 履歴と画面の重なりをそろえる。history を渡せるようにしてあるのはテストのため */
export function backStack(
  h: Pick<History, 'state' | 'pushState' | 'go'>,
  later: (f: () => void) => void = queueMicrotask,
) {
  const layers: Layer[] = [];
  /** 自分で history.go を呼び、popstate を待っている間 */
  let going = false;
  let queued = false;
  const depth = () => (h.state as { depth?: number } | null)?.depth ?? 0;

  function sync() {
    queued = false;
    if (going) return;
    while (depth() < layers.length) h.pushState({ depth: depth() + 1 }, '');
    if (depth() > layers.length) {
      going = true;
      h.go(layers.length - depth());
    }
  }
  // 画面を閉じて別の画面を開くときに、履歴を行き来しないよう、まとめて1回だけそろえる
  function schedule() {
    if (queued) return;
    queued = true;
    later(sync);
  }

  return {
    add(layer: Layer) {
      layers.push(layer);
      schedule();
      return () => {
        layers.splice(layers.indexOf(layer), 1);
        schedule();
      };
    },
    onPopState() {
      if (going) {
        going = false;
        return sync();
      }
      // 「戻る」で減ったぶんを、上から閉じる（「進む」で増えたときは sync が元に戻す）
      const over = layers.slice(depth()).reverse();
      if (over.length === 0) return sync();
      over.forEach((l) => l.close());
    },
  };
}

let stack: ReturnType<typeof backStack> | undefined;
function sharedStack() {
  if (!stack) {
    stack = backStack(window.history);
    // 画面の位置は App が覚えて戻すので、ブラウザには任せない
    window.history.scrollRestoration = 'manual';
    window.addEventListener('popstate', stack.onPopState);
  }
  return stack;
}

/** open のあいだ、「戻る」で close を呼ぶ */
export function useBackToClose(open: boolean, close: () => void) {
  const latest = useRef(close);
  useEffect(() => {
    latest.current = close;
  });
  useEffect(() => {
    if (!open) return;
    return sharedStack().add({ close: () => latest.current() });
  }, [open]);
}
