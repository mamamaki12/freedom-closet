// 買い足し提案。買う服の種類・色を決めて、ユニクロ・GUの公式サイトの検索結果へつなぐ。
import {
  Check,
  ChevronDown,
  ChevronRight,
  Ruler,
  Search,
  ShoppingBag,
  SlidersHorizontal,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ClosetAI } from '../ai';
import { ColorChips, ColorDot, errorMessage, GarmentChip, GarmentFace } from '../components/common';
import { BtnText, ICON } from '../components/icons';
import { colorLabel } from '../domain/colors';
import { recommendSize, type Profile } from '../domain/profile';
import {
  CATEGORY_LABELS,
  toInfo,
  type ColorName,
  type Feedback,
  type Garment,
  type PurchaseSuggestion,
} from '../domain/types';
import { findCurated } from '../shop/curated';
import { outfitGainLabel } from '../shop/labels';
import { searchLinks } from '../shop/links';

export function ShopScreen({
  ai,
  garments,
  feedback,
  profile,
  onGoSettings,
}: {
  ai: ClosetAI;
  garments: Garment[];
  feedback: Feedback[];
  profile: Profile;
  onGoSettings: () => void;
}) {
  const [avoidColors, setAvoidColors] = useState<ColorName[]>([]);
  const [preferenceInput, setPreferenceInput] = useState('');
  const [budgetInput, setBudgetInput] = useState('');
  const [extra, setExtra] = useState<{ preference?: string; budgetYen?: number }>({});
  const [result, setResult] = useState<PurchaseSuggestion[]>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>();
  const byId = new Map(garments.map((g) => [g.id, g]));
  const seqRef = useRef(0);
  const feedbackRef = useRef(feedback);
  feedbackRef.current = feedback;
  const closetJson = useMemo(() => JSON.stringify(garments.map(toInfo)), [garments]);
  const profileJson = JSON.stringify(profile);
  const knowsSize =
    !!(profile.usualSize && Object.values(profile.usualSize).some(Boolean)) ||
    !!(profile.heightCm && profile.fit);

  // 画面を開いたらすぐ提案する。避けたい色を変えたらすぐ出し直す
  useEffect(() => {
    const seq = ++seqRef.current;
    setLoading(true);
    setError(undefined);
    ai.suggestPurchases({
      closet: JSON.parse(closetJson),
      request: { avoidColors, ...extra },
      feedback: feedbackRef.current,
      profile: JSON.parse(profileJson),
    })
      .then((r) => seq === seqRef.current && setResult(r))
      .catch((e) => seq === seqRef.current && setError(errorMessage(e)))
      .finally(() => seq === seqRef.current && setLoading(false));
  }, [ai, closetJson, profileJson, avoidColors, extra]);

  function applyExtra(e: React.FormEvent) {
    e.preventDefault();
    const b = Number(budgetInput);
    setExtra({
      preference: preferenceInput.trim() || undefined,
      budgetYen: budgetInput.trim() && Number.isFinite(b) ? Math.round(b) : undefined,
    });
  }

  const conditionSummary =
    [
      avoidColors.length ? `${avoidColors.map(colorLabel).join('・')}以外` : '',
      extra.preference ?? '',
      extra.budgetYen ? `${extra.budgetYen}円まで` : '',
    ]
      .filter(Boolean)
      .join('／') || '指定なし';

  return (
    <section className="panel">
      <h2>買い足すなら</h2>
      <p className="hint">
        手持ちの服と合わせやすく、コーデが増える服を選びました。商品はユニクロ・GUの公式サイトで探せます。
      </p>

      {/* たたんだ行は、コーデの「今：…」と同じ灰色の囲みにそろえる */}
      <details className="more fold">
        <summary>
          <SlidersHorizontal {...ICON} />
          <span className="fold-label">条件を変える</span>{' '}
          <span className="hint">{conditionSummary}</span>
          <ChevronRight className="fold-chevron" {...ICON} />
        </summary>
        <div className="more-body">
          <p className="hint">避けたい色</p>
          <ColorChips
            value={avoidColors}
            onToggle={(c) =>
              setAvoidColors((cur) => (cur.includes(c) ? cur.filter((x) => x !== c) : [...cur, c]))
            }
          />
          <form className="row wrap" onSubmit={applyExtra}>
            <input
              className="text"
              value={preferenceInput}
              placeholder="好み（任意）例：スカート、赤、きれいめ"
              onChange={(e) => setPreferenceInput(e.target.value)}
              maxLength={300}
            />
            {/* 端末内AIは商品の値段を知らないので、予算は聞かない */}
            {ai.id === 'claude' && (
              <label className="field">
                予算（円・任意）
                <input
                  className="text short"
                  type="number"
                  inputMode="numeric"
                  value={budgetInput}
                  onChange={(e) => setBudgetInput(e.target.value)}
                />
              </label>
            )}
            <button className="btn" type="submit" title="反映">
              <Check {...ICON} />
              <BtnText text="反映" />
            </button>
          </form>
          {ai.id === 'local' && (
            <p className="hint">
              端末内AIは、服の種類・色・「きれいめ」「楽」などの言葉を拾って選びます。値段は分からないので、公式サイトで確かめてください。
            </p>
          )}
        </div>
      </details>

      {!knowsSize && (
        <p className="hint">
          <button className="link" onClick={onGoSettings}>
            設定
          </button>
          で身長やいつものサイズを入れると、買うときのサイズの目安も出ます。
        </p>
      )}
      {loading && <p className="hint">考え中…</p>}
      {error && <p className="error">{error}</p>}
      {result && result.length === 0 && (
        <p className="empty">今の手持ちで十分そうです。服を登録すると提案が変わります。</p>
      )}

      {result?.map((s) => {
        const curated = findCurated(s);
        return (
          <article key={`${s.category}-${s.subType}-${s.color}`} className="outfit">
            {/* 名前は途中で割らず、入らなければ札（アウター など）だけ次の行へ送る */}
            <h3 className="shop-title">
              <span className="shop-name">
                <ColorDot color={s.color} />
                {colorLabel(s.color)}の{s.subType}
              </span>
              <span className="tag">{CATEGORY_LABELS[s.category]}</span>
            </h3>
            <p>{s.reason}</p>
            {(() => {
              const size = recommendSize(profile, s.category);
              return (
                size && (
                  <p className="with-icon size-hint">
                    <Ruler {...ICON} />
                    {/* 文はひとまとまりで折り返す（狭い画面で「サイズの目 / 安：」のように割れないように） */}
                    <span>
                      サイズの目安：<strong>{size.size}</strong>
                      <span className="hint">
                        {size.basis === 'usual' ? '（いつものサイズ）' : '（身長・体重から）'}
                      </span>
                    </span>
                  </p>
                )
              );
            })()}
            {(() => {
              // 合わせられる手持ちの服は「手持ち6着と合わせられる」の1行にたたみ、押すと小さな写真と名前で全部見せる
              // （開いたままだと案ごとに2〜3行を使い、買い足しの画面がとても長くなるため）
              // 増えるコーデの数も、この1行の2段目に出す（説明文では繰り返さない）
              const matches = s.matchesWith.flatMap((id) => byId.get(id) ?? []);
              const gain =
                s.newOutfitCount > 0 ? `コーデ ${outfitGainLabel(s.newOutfitCount)}` : undefined;
              if (!matches.length)
                return gain ? <p className="matches-gain alone">{gain}</p> : null;
              return (
                <details className="matches">
                  <summary>
                    <span className="garment-faces" aria-hidden>
                      {matches.slice(0, 4).map((g) => (
                        <GarmentFace key={g.id} garment={g} />
                      ))}
                    </span>
                    <span className="grow matches-text">
                      <span>
                        手持ち<strong>{matches.length}着</strong>と合わせられる
                      </span>
                      {gain && <span className="matches-gain">{gain}</span>}
                    </span>
                    <ChevronDown className="matches-chevron" {...ICON} />
                  </summary>
                  <ul className="garment-chips">
                    {matches.map((g) => (
                      <GarmentChip key={g.id} garment={g} />
                    ))}
                  </ul>
                </details>
              );
            })()}
            {/* 検索のボタンは同じ幅で横いっぱいに並べ、上の1行と左右の端をそろえる */}
            <div className="actions shop-links">
              {curated.map((c) => (
                <a
                  key={c.url}
                  className="btn primary"
                  href={c.url}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <ShoppingBag {...ICON} />
                  {c.store}：{c.name}
                </a>
              ))}
              {searchLinks(s.searchQuery).map((l) => (
                <a
                  key={l.store}
                  className="btn"
                  href={l.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  title={l.label}
                >
                  <Search {...ICON} />
                  <BtnText text={l.label} short={l.store === 'UNIQLO' ? 'ユニクロ' : 'GU'} />
                </a>
              ))}
            </div>
          </article>
        );
      })}
    </section>
  );
}
