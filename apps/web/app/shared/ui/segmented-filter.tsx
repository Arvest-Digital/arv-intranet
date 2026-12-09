/**
 * A segmented filter of pressed buttons in a fieldset: one choice at a time, the pressed one styled
 * as a tab. The unpressed text is `foreground/65`, which passes colour contrast on the
 * `bg-input/50` track (own-schedule-editing T13). Choices are `[value, label]` pairs.
 */
export function SegmentedFilter<V extends string>({
  label,
  choices,
  value,
  onChange,
}: {
  label: string;
  choices: ReadonlyArray<readonly [V, string]>;
  value: V;
  onChange: (value: V) => void;
}) {
  return (
    <fieldset className="inline-flex h-8 flex-wrap items-center gap-0.5 rounded-md border border-border bg-input/50 p-0.5">
      <legend className="sr-only">{label}</legend>
      {choices.map(([choice, text]) => (
        <button
          key={choice}
          type="button"
          aria-pressed={value === choice}
          onClick={() => onChange(choice)}
          className="h-6.5 cursor-pointer rounded-sm border border-transparent px-2.5 text-[13px] font-medium text-foreground/65 outline-none transition-[color,background-color,box-shadow] duration-150 ease-out hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/30 aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-sm dark:aria-pressed:border-input dark:aria-pressed:bg-input/30"
        >
          {text}
        </button>
      ))}
    </fieldset>
  );
}
