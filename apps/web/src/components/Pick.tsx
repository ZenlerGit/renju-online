/** 一个小下拉框（建房弹窗、房间里改规则） */
export function Pick<T extends string | number>({ label, value, options, onChange, wide }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void; wide?: boolean }) {
  return (
    <select
      class={`input bold cs-pick${wide ? ' grow' : ''}`}
      aria-label={label}
      value={String(value)}
      onChange={(e) => {
        const raw = (e.currentTarget as HTMLSelectElement).value;
        onChange((typeof value === 'number' ? Number(raw) : raw) as T);
      }}
    >
      {options.map(([v, text]) => (
        <option key={String(v)} value={String(v)}>
          {text}
        </option>
      ))}
    </select>
  );
}
