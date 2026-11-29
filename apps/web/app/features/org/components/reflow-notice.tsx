import type { ReflowPreview } from '@arv/contracts/org';
import { InfoIcon } from 'lucide-react';
import { Alert } from '~/shared/ui/alert';
import { reflowText } from '../employee-record';

/**
 * What a holiday or employee-record change would move (schedule-effort-allocations D-07, D-08,
 * D-17, T21): «5 allocations of 2 people will move», and how — estimates kept, laid out again from
 * `from` on, nothing before today; with `trims`, a new or earlier employment end cutting estimates
 * at that date. Replaces the overbooked-weeks table (D-16).
 */
export function ReflowNotice({
  reflow,
  from,
  trims = false,
}: {
  reflow: ReflowPreview;
  from: string;
  trims?: boolean;
}) {
  const how = `Estimates stay the same: the work is laid out again over the new working time ${from}.`;
  const cut = trims ? ' Work after the employment end is trimmed at that date.' : '';
  return (
    <div className="flex flex-col gap-3">
      <p className="rounded-lg border border-border px-3 py-2.5 text-sm font-medium">
        {reflowText(reflow)}
      </p>
      <Alert role="note" className="bg-muted">
        <InfoIcon aria-hidden="true" />
        <p>{`${how}${cut} Days before today don't move, and each moved allocation shows the change in its history.`}</p>
      </Alert>
    </div>
  );
}
