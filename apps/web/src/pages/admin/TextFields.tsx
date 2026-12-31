import { useState } from 'preact/hooks';
import { SHELF_TEXT_MAX, type ShelfText } from '@renju/core';

/** 一行字，离开输入框时存 */
function TextField({ label, max, empty, value, onSave }: { label: string; max: number; empty: string; value: string; onSave: (v: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <label class="adm-starter-text">
      <span>{label}</span>
      <input class="adm-input" maxLength={max} placeholder={empty} value={draft ?? value} onInput={(e) => setDraft(e.currentTarget.value)} onBlur={() => {
        const v = (draft ?? value).trim();
        setDraft(null);
        if (v !== value) onSave(v);
      }} />
    </label>
  );
}

/** 名字和描述，玩家看到的；empty 是不填时的灰字 */
export function TextFields({ empty, text, onText }: { empty: ShelfText; text: ShelfText; onText: (t: ShelfText) => void }) {
  return (
    <>
      <TextField label="名字" max={SHELF_TEXT_MAX.name} empty={empty.name} value={text.name} onSave={(name) => onText({ ...text, name })} />
      <TextField label="描述" max={SHELF_TEXT_MAX.sub} empty={empty.sub} value={text.sub} onSave={(sub) => onText({ ...text, sub })} />
    </>
  );
}
