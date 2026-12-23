// 服1着ぶんの入力欄。種類はタップで選ぶだけ、細かい項目は「詳しく」にしまっておく。
import { ChevronRight, SlidersHorizontal } from 'lucide-react';
import { useState } from 'react';
import { ColorChips, ColorDot, usePhotoUrl } from '../components/common';
import { ICON } from '../components/icons';
import { guessFabric } from '../body/fabric';
import { COLORS } from '../domain/colors';
import { cutChoices, cutOf } from '../domain/look';
import { PRESETS, applyPreset, changeKind } from '../domain/presets';
import { CLOTHING_SIZES, SHOE_SIZES } from '../domain/profile';
import {
  CATEGORIES,
  CATEGORY_LABELS,
  FABRICS,
  FABRIC_LABELS,
  FORMALITIES,
  FORMALITY_LABELS,
  PATTERNS,
  PATTERN_LABELS,
  SEASONS,
  SEASON_LABELS,
  type Category,
  type ColorName,
  type GarmentInfo,
  type Season,
  type Warmth,
} from '../domain/types';

export type Draft = Omit<GarmentInfo, 'id'>;

export const EMPTY_DRAFT: Draft = {
  category: 'tops',
  subType: '',
  color: 'black',
  seasons: ['spring', 'autumn'],
  formality: 'casual',
  warmth: 2,
};

const WARMTH_LABELS = ['薄手', '普通', '厚手'];

/** 「花柄のシャツ」のように、今の入力内容を一言で */
export function detailSummary(d: Draft): string {
  const seasons =
    d.seasons.length === 4
      ? '通年'
      : d.seasons.map((s) => SEASON_LABELS[s]).join('・') || '季節なし';
  const material = d.material ? `／${FABRIC_LABELS[d.material]}` : '';
  const cut = cutOf(d);
  const choices = cutChoices(d);
  const shape = [
    choices.sleeve.find(([v]) => v === cut.sleeve)?.[1],
    choices.length.find(([v]) => v === cut.length)?.[1],
  ]
    .filter(Boolean)
    .join('・');
  return `${shape ? `${shape}／` : ''}${seasons}／${FORMALITY_LABELS[d.formality]}／${WARMTH_LABELS[d.warmth - 1]}${material}`;
}

export function GarmentEditor({
  photo,
  value,
  onChange,
  status,
}: {
  photo: Blob;
  value: Draft;
  onChange: (d: Draft) => void;
  /** 「判定中…」などの表示 */
  status?: { text: string; progress?: number; tone?: 'info' | 'warn' };
}) {
  const url = usePhotoUrl(photo);
  const [category, setCategory] = useState<Category>(value.category);
  const [custom, setCustom] = useState(false);
  // 一覧にない名前（AIが「ポロシャツ」と答えたなど）のときも、入力欄を出す
  const showCustom =
    custom ||
    (value.subType !== '' &&
      !PRESETS.some((p) => p.category === value.category && p.subType === value.subType));
  const set = (patch: Partial<Draft>) => onChange({ ...value, ...patch });

  // AIの判定などで種類が外から変わったら、表示中のカテゴリもそろえる
  const [prevCategory, setPrevCategory] = useState(value.category);
  if (value.category !== prevCategory) {
    setPrevCategory(value.category);
    setCategory(value.category);
  }

  const presets = PRESETS.filter((p) => p.category === category);
  const baseSizes: readonly string[] = value.category === 'shoes' ? SHOE_SIZES : CLOTHING_SIZES;
  // 一覧にないサイズ（「W30」など）も選ばれた状態で見せる
  const sizeChoices =
    value.size && !baseSizes.includes(value.size) ? [value.size, ...baseSizes] : baseSizes;
  const cut = cutOf(value);
  const choices = cutChoices(value);
  const toggleSeason = (s: Season) =>
    set({
      seasons: value.seasons.includes(s)
        ? value.seasons.filter((x) => x !== s)
        : [...value.seasons, s],
    });

  return (
    <div className="editor">
      <div className="editor-photo">{url && <img src={url} alt="登録する服" />}</div>

      {status && (
        <div className={`status ${status.tone ?? 'info'}`} role="status">
          {status.text}
          {status.progress !== undefined && <progress value={status.progress} max={1} />}
        </div>
      )}

      <section className="field-group" aria-label="種類">
        {/* 狭い画面では 3つ＋2つ の2段にして、右端で切れないようにする */}
        <div className="seg" role="tablist">
          {CATEGORIES.map((c) => (
            <button
              key={c}
              type="button"
              role="tab"
              aria-selected={category === c}
              className={category === c ? 'on' : ''}
              onClick={() => setCategory(c)}
            >
              {CATEGORY_LABELS[c]}
            </button>
          ))}
        </div>
        <div className="chips big">
          {presets.map((p) => (
            <button
              key={p.subType}
              type="button"
              className={`chip${!showCustom && value.category === p.category && value.subType === p.subType ? ' on' : ''}`}
              aria-pressed={
                !showCustom && value.category === p.category && value.subType === p.subType
              }
              onClick={() => {
                setCustom(false);
                onChange(applyPreset(value, p));
              }}
            >
              {p.subType}
            </button>
          ))}
          <button
            type="button"
            className={`chip${showCustom ? ' on' : ''}`}
            aria-pressed={showCustom}
            onClick={() => {
              setCustom(true);
              // もう一度押しても、書いた名前は消さない
              onChange(changeKind(value, category, showCustom ? value.subType : ''));
            }}
          >
            その他
          </button>
        </div>
        {showCustom && (
          <input
            id="custom-subtype"
            className="text"
            value={value.subType}
            placeholder="服の名前（例：ポロシャツ）"
            aria-label="服の名前"
            onChange={(e) => onChange(changeKind(value, category, e.target.value))}
            maxLength={40}
            autoFocus
          />
        )}
      </section>

      <section className="field-group" aria-label="色">
        <div className="swatches">
          {(Object.keys(COLORS) as ColorName[]).map((c) => (
            <button
              key={c}
              type="button"
              className={`swatch${value.color === c ? ' on' : ''}`}
              onClick={() => set({ color: c })}
              aria-pressed={value.color === c}
            >
              <ColorDot color={c} />
              <span>{COLORS[c].label}</span>
            </button>
          ))}
        </div>
      </section>

      <section className="field-group" aria-label="柄">
        <div className="chips">
          {PATTERNS.map((p) => {
            const on = (value.pattern ?? 'solid') === p;
            return (
              <button
                key={p}
                type="button"
                className={`chip${on ? ' on' : ''}`}
                aria-pressed={on}
                onClick={() =>
                  set(p === 'solid' ? { pattern: 'solid', subColor: undefined } : { pattern: p })
                }
              >
                {PATTERN_LABELS[p]}
              </button>
            );
          })}
        </div>
        {value.pattern && value.pattern !== 'solid' && (
          <>
            <p className="hint">柄の色（分かれば）</p>
            <ColorChips
              small
              value={value.subColor ? [value.subColor] : []}
              onToggle={(c) => set({ subColor: value.subColor === c ? undefined : c })}
            />
          </>
        )}
      </section>

      {/* 設定の「いつものサイズ」と同じ、同じ幅のマス目（右端で切れない） */}
      <section className="field-group size-row" aria-label="サイズ">
        <span className="size-row-label">サイズ</span>
        <div className={`size-grid ${value.category === 'shoes' ? 'shoes' : 'clothing'}`}>
          {sizeChoices.map((s) => (
            <button
              key={s}
              type="button"
              className={`chip${value.size === s ? ' on' : ''}`}
              aria-pressed={value.size === s}
              onClick={() => set({ size: value.size === s ? undefined : s })}
            >
              {s}
            </button>
          ))}
        </div>
      </section>

      {/* たたんだ行は、コーデ・買い足しと同じ灰色の囲みにそろえる */}
      <details className="more fold">
        <summary>
          <SlidersHorizontal {...ICON} />
          <span className="fold-label">詳しく</span>{' '}
          <span className="hint">{detailSummary(value)}</span>
          <ChevronRight className="fold-chevron" {...ICON} />
        </summary>
        <div className="more-body">
          {/* 写真から見た袖と丈。違っていたら選び直せる */}
          {choices.length.length > 0 && (
            <>
              <p className="hint">
                {choices.sleeve.length > 0 ? '袖と丈' : '丈'}（着たときのイメージの形）
              </p>
              {choices.sleeve.length > 0 && (
                <div className="chips" aria-label="袖">
                  {choices.sleeve.map(([v, label]) => (
                    <button
                      key={v}
                      type="button"
                      className={`chip${cut.sleeve === v ? ' on' : ''}`}
                      aria-pressed={cut.sleeve === v}
                      onClick={() => set({ sleeve: v })}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}
              <div className="chips" aria-label="丈">
                {choices.length.map(([v, label]) => (
                  <button
                    key={v}
                    type="button"
                    className={`chip${cut.length === v ? ' on' : ''}`}
                    aria-pressed={cut.length === v}
                    onClick={() => set({ length: v })}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <p className="hint">季節・きれいめ度・厚さ</p>
            </>
          )}
          <div className="chips">
            {SEASONS.map((s) => (
              <button
                key={s}
                type="button"
                className={`chip${value.seasons.includes(s) ? ' on' : ''}`}
                aria-pressed={value.seasons.includes(s)}
                onClick={() => toggleSeason(s)}
              >
                {SEASON_LABELS[s]}
              </button>
            ))}
          </div>
          <div className="chips">
            {FORMALITIES.map((f) => (
              <button
                key={f}
                type="button"
                className={`chip${value.formality === f ? ' on' : ''}`}
                aria-pressed={value.formality === f}
                onClick={() => set({ formality: f })}
              >
                {FORMALITY_LABELS[f]}
              </button>
            ))}
          </div>
          <div className="chips">
            {([1, 2, 3] as Warmth[]).map((w) => (
              <button
                key={w}
                type="button"
                className={`chip${value.warmth === w ? ' on' : ''}`}
                aria-pressed={value.warmth === w}
                onClick={() => set({ warmth: w })}
              >
                {WARMTH_LABELS[w - 1]}
              </button>
            ))}
          </div>
          {/* 素材は3Dの見え方（光り方・編み目や織り目・しわ）に使う。靴は靴の型で描くので出さない */}
          {value.category !== 'shoes' && (
            <>
              <p className="hint">素材（3Dの見え方）</p>
              <div className="chips" aria-label="素材">
                <button
                  type="button"
                  className={`chip${value.material ? '' : ' on'}`}
                  aria-pressed={!value.material}
                  onClick={() => set({ material: undefined })}
                >
                  自動（{FABRIC_LABELS[guessFabric(value)]}）
                </button>
                {FABRICS.map((f) => (
                  <button
                    key={f}
                    type="button"
                    className={`chip${value.material === f ? ' on' : ''}`}
                    aria-pressed={value.material === f}
                    onClick={() => set({ material: value.material === f ? undefined : f })}
                  >
                    {FABRIC_LABELS[f]}
                  </button>
                ))}
              </div>
            </>
          )}
          <input
            id="garment-note"
            className="text"
            value={value.note ?? ''}
            placeholder="メモ（任意）"
            aria-label="メモ"
            onChange={(e) => set({ note: e.target.value || undefined })}
            maxLength={200}
          />
        </div>
      </details>
    </div>
  );
}
