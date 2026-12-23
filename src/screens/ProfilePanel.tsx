// 身長・体重・いつものサイズ。買い足しのサイズの目安と、コーデの着こなしのひとことに使う。
import { UserRound } from 'lucide-react';
import { useState } from 'react';
import { ICON } from '../components/icons';
import {
  CLOTHING_SIZES,
  FIT_LABELS,
  FITS,
  SHOE_SIZES,
  SIZE_GROUP_LABELS,
  type Profile,
  type SizeGroup,
} from '../domain/profile';

function NumberField({
  label,
  unit,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  unit: string;
  value: number | undefined;
  min: number;
  max: number;
  onChange: (v: number | undefined) => void;
}) {
  const [text, setText] = useState(value?.toString() ?? '');
  const [left, setLeft] = useState(false);
  const n = Number(text);
  // 打っている途中の小さい数（「17」など）には、入力を終えるまで言わない
  const wrong = text.trim() !== '' && !(n >= min && n <= max) && (left || n > max);
  return (
    <label className="field">
      {label}
      <span className="row">
        <input
          className="text short"
          type="number"
          inputMode="decimal"
          value={text}
          min={min}
          max={max}
          aria-invalid={wrong}
          onBlur={() => setLeft(true)}
          onChange={(e) => {
            setLeft(false);
            setText(e.target.value);
            const n = Number(e.target.value);
            // 入力の途中（空や範囲外）は保存しない
            if (e.target.value.trim() === '') onChange(undefined);
            else if (Number.isFinite(n) && n >= min && n <= max) onChange(Math.round(n * 10) / 10);
          }}
        />
        {unit}
      </span>
      {wrong && (
        <span className="error" role="alert">
          {min}〜{max}の数字を入れてください（まだ保存していません）
        </span>
      )}
    </label>
  );
}

export function ProfilePanel({
  profile,
  onChange,
}: {
  profile: Profile;
  onChange: (p: Profile) => void;
}) {
  const setSize = (group: SizeGroup, size: string) =>
    onChange({
      ...profile,
      usualSize: {
        ...profile.usualSize,
        [group]: profile.usualSize?.[group] === size ? undefined : size,
      },
    });

  return (
    <fieldset>
      <legend className="with-icon">
        <UserRound {...ICON} />
        あなたについて（任意）
      </legend>
      <p className="hint">
        買い足しで「どのサイズを買えばいいか」の目安と、身長に合った着こなしのひとことに使います。端末の中に保存し、Claude
        APIを使うときだけ提案のために送ります。
      </p>
      <div className="row wrap">
        <NumberField
          label="身長"
          unit="cm"
          min={80}
          max={230}
          value={profile.heightCm}
          onChange={(v) => onChange({ ...profile, heightCm: v })}
        />
        <NumberField
          label="体重"
          unit="kg"
          min={20}
          max={250}
          value={profile.weightKg}
          onChange={(v) => onChange({ ...profile, weightKg: v })}
        />
      </div>

      <p className="hint">サイズ表はどちらで見ますか</p>
      <div className="chips">
        {FITS.map((f) => (
          <button
            key={f}
            type="button"
            className={`chip${profile.fit === f ? ' on' : ''}`}
            aria-pressed={profile.fit === f}
            onClick={() => onChange({ ...profile, fit: profile.fit === f ? undefined : f })}
          >
            {FIT_LABELS[f]}
          </button>
        ))}
      </div>

      <p className="hint">いつものサイズ（登録する服に自動で入ります）</p>
      {/* 見出しを上に置き、チップは同じ幅のマス目に並べる（はみ出さず、上下の列もそろう） */}
      {(['tops', 'bottoms', 'shoes'] as SizeGroup[]).map((group) => (
        <div key={group} className="size-row" role="group" aria-labelledby={`size-${group}`}>
          <span className="size-row-label" id={`size-${group}`}>
            {SIZE_GROUP_LABELS[group]}
          </span>
          <div className={`size-grid ${group === 'shoes' ? 'shoes' : 'clothing'}`}>
            {(group === 'shoes' ? SHOE_SIZES : CLOTHING_SIZES).map((s) => (
              <button
                key={s}
                type="button"
                className={`chip${profile.usualSize?.[group] === s ? ' on' : ''}`}
                aria-pressed={profile.usualSize?.[group] === s}
                onClick={() => setSize(group, s)}
              >
                {s}
              </button>
            ))}
          </div>
        </div>
      ))}
    </fieldset>
  );
}
