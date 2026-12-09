import { cn } from '~/shared/lib/utils';

/**
 * The look of a segmented control, shared by the filter of pressed buttons below and by link
 * controls whose choices are URLs (scheduling's zoom, window and grouping, ADR-0002): a track, its
 * choices, and the current choice styled as a shadcn tab. The unpressed text is `foreground/65`,
 * which passes colour contrast on the `bg-input/50` track (own-schedule-editing T13).
 */
export const segmentedTrackClass =
  'inline-flex h-8 items-center gap-0.5 rounded-md border border-border bg-input/50 p-0.5';
export const segmentedItemClass =
  'inline-flex h-6.5 cursor-pointer items-center justify-center rounded-sm border border-transparent px-2.5 text-[13px] font-medium text-foreground/65 outline-none transition-[color,background-color,box-shadow] duration-150 ease-out hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/30';
/** The current choice: pressed (`aria-pressed`) or the current page (`aria-current`). */
export const segmentedChosenClass =
  'bg-background text-foreground shadow-sm dark:border-input dark:bg-input/30';

/**
 * A segmented filter of pressed buttons in a fieldset: one choice at a time, the pressed one styled
 * as a tab. Choices are `[value, label]` pairs.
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
    <fieldset className={cn(segmentedTrackClass, 'flex-wrap')}>
      <legend className="sr-only">{label}</legend>
      {choices.map(([choice, text]) => (
        <button
          key={choice}
          type="button"
          aria-pressed={value === choice}
          onClick={() => onChange(choice)}
          className={cn(segmentedItemClass, value === choice && segmentedChosenClass)}
        >
          {text}
        </button>
      ))}
    </fieldset>
  );
}
