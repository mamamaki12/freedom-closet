// 「もう一度押すと削除」のボタン。1回目で構え、しばらく押さなければ元に戻す（あとでうっかり触っても消えないように）。
import { useEffect, useState } from 'react';

export function useArmed(ms = 4000): [boolean, (v: boolean) => void] {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), ms);
    return () => clearTimeout(t);
  }, [armed, ms]);
  return [armed, setArmed];
}
