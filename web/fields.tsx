// The form parts that settings and panels share.
export function Choice<T extends string>(p: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <fieldset class="choice"><legend>{p.label}</legend>
      <div>{p.options.map(([v, name]) => (
        <label key={v}><input type="radio" name={p.label} checked={p.value === v} onChange={() => p.onChange(v)} /><span>{name}</span></label>
      ))}</div>
    </fieldset>
  );
}

export const Check = (p: { label: string; hint: string; checked: boolean; onChange: (v: boolean) => void }) => (
  <label class="check"><input type="checkbox" checked={p.checked} onChange={(e) => p.onChange(e.currentTarget.checked)} />
    <span><b>{p.label}</b><small>{p.hint}</small></span></label>
);
export const Range = (p: { label: string; min: number; max: number; value: number; step?: number; onChange: (v: number) => void }) => (
  <label class="field">{p.label}: {p.value}<input type="range" min={p.min} max={p.max} step={p.step} value={p.value} onInput={(e) => p.onChange(Number(e.currentTarget.value))} /></label>
);
