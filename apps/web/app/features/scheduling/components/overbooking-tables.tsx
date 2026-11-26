import { TriangleAlertIcon } from 'lucide-react';
import { useId } from 'react';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '~/shared/ui/table';
import {
  type OverDay,
  type OverWeek,
  weekdayDate,
  weekOverDays,
  weekOverHours,
} from '../allocation';
import { dayMonth, hours, isoWeek } from '../board';

// The overbooking confirm's lists (schedule-daily-view AC-06, AC-08), shared by the allocation and
// leave dialogs: the days the save makes worse, then the weeks — a week within its capacity shows
// «—» for hours over and names its overbooked days instead, never «+0h».

/** «+8h» in the overload colour with the overbooked icon. */
function OverHours({ text }: { text: string }) {
  return (
    <span className="inline-flex items-center gap-1 font-medium text-overload">
      <TriangleAlertIcon aria-hidden="true" className="size-3.5 shrink-0" />
      {text}
    </span>
  );
}

function Section({
  title,
  children,
}: {
  title: string;
  children: (headingId: string) => React.ReactNode;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-col gap-1">
      <h3 id={id} className="font-semibold text-[13px] leading-5">
        {title}
      </h3>
      <div className="overflow-auto rounded-lg border border-border">{children(id)}</div>
    </section>
  );
}

/** «Overbooked days»: each day's capacity, hours allocated and hours over. */
export function OverbookedDaysTable({ days }: { days: ReadonlyArray<OverDay> }) {
  if (days.length === 0) return null;
  return (
    <Section title="Overbooked days">
      {(id) => (
        <Table aria-labelledby={id}>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead>Day</TableHead>
              <TableHead className="text-right">Capacity</TableHead>
              <TableHead className="text-right">Allocated</TableHead>
              <TableHead className="text-right">Over</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {days.map((day) => (
              <TableRow key={day.date}>
                <TableCell className="num">{weekdayDate(day.date)}</TableCell>
                <TableCell className="num text-right">{hours(day.capacityMinutes)}h</TableCell>
                <TableCell className="num text-right">{hours(day.allocatedMinutes)}h</TableCell>
                <TableCell className="num text-right">
                  <OverHours text={`+${hours(day.overMinutes)}h`} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </Section>
  );
}

/** «Weeks»: allocated of capacity, the week's own hours over («—» when within), its overbooked days. */
export function OverbookedWeeksTable({ weeks }: { weeks: ReadonlyArray<OverWeek> }) {
  if (weeks.length === 0) return null;
  return (
    <Section title="Weeks">
      {(id) => (
        <Table aria-labelledby={id}>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead>Week</TableHead>
              <TableHead className="text-right">Allocated / capacity</TableHead>
              <TableHead className="text-right">Over</TableHead>
              <TableHead>Overbooked days</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {weeks.map((week) => {
              const over = weekOverHours(week);
              return (
                <TableRow key={week.weekStart}>
                  <TableCell className="num">
                    W{isoWeek(week.weekStart)} · {dayMonth(week.weekStart)}
                  </TableCell>
                  <TableCell className="num text-right">
                    {hours(week.allocatedMinutes)}/{hours(week.capacityMinutes)}
                  </TableCell>
                  <TableCell className="num text-right">
                    {over ? (
                      <OverHours text={over} />
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </TableCell>
                  <TableCell>{weekOverDays(week) ?? '—'}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
    </Section>
  );
}
