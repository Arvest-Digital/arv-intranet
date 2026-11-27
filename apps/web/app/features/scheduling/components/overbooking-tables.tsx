import { TriangleAlertIcon } from 'lucide-react';
import { useId } from 'react';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '~/shared/ui/table';
import {
  intervalText,
  type OverDay,
  type Overlap,
  type OverWeek,
  weekdayDate,
  weekOverDays,
  weekOverHours,
} from '../allocation';
import { dayMonth, hours, isoWeek } from '../board';

// The overbooking confirm's lists (schedule-daily-view AC-06, AC-08), shared by the allocation and
// leave dialogs: the availability chart (design V3), the days the save makes worse, then the weeks
// — a week within its capacity shows «—» for hours over and names its overbooked days instead,
// never «+0h» — and the times the save books the person twice (AC-25).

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

/**
 * «Booked twice» (schedule-daily-view AC-25): each day and time the save creates or lengthens an
 * overlap, naming both projects.
 */
export function TimeOverlapsTable({ overlaps }: { overlaps: ReadonlyArray<Overlap> }) {
  if (overlaps.length === 0) return null;
  return (
    <Section title="Booked twice">
      {(id) => (
        <Table aria-labelledby={id}>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead>Day</TableHead>
              <TableHead>Time</TableHead>
              <TableHead>Projects</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {overlaps.map((overlap) => (
              <TableRow key={`${overlap.date}-${overlap.startMinute}-${overlap.projects.join()}`}>
                <TableCell className="num">{weekdayDate(overlap.date)}</TableCell>
                <TableCell className="num">
                  {intervalText(overlap.startMinute, overlap.endMinute)}
                </TableCell>
                <TableCell>{overlap.projects.join(' · ')}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </Section>
  );
}

/** Share of `scale` as a CSS width, 0–100 %. */
const pct = (minutes: number, scale: number) =>
  `${scale > 0 ? Math.min(100, (Math.max(0, minutes) / scale) * 100) : 0}%`;

/** The chart's legend: swatch class and words. */
const LEGEND = [
  ['bg-muted-foreground/40', 'Booked'],
  ['bg-primary', 'This change'],
  ['bg-overload', 'Over'],
] as const;

/**
 * «Availability · <name>» (design V3 OverDay, OverDayWeek): one bar per listed week, the hours
 * already booked and this change's hours apart, a tick at capacity, the hours past it in the
 * overload colour, and a marker naming the week's overbooked days. The bar is decoration; each row
 * says the same in words for screen readers.
 */
export function AvailabilityChart({
  personName,
  weeks,
}: {
  personName: string;
  weeks: ReadonlyArray<OverWeek>;
}) {
  const id = useId();
  if (weeks.length === 0) return null;
  const title = `Availability · ${personName}`;
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={id} className="font-semibold text-[13px] leading-5">
          {title}
        </h3>
        <div aria-hidden="true" className="flex items-center gap-3 text-xs text-muted-foreground">
          {LEGEND.map(([swatch, text]) => (
            <span key={text} className="inline-flex items-center gap-1">
              <span className={`size-2 rounded-[2px] ${swatch}`} />
              {text}
            </span>
          ))}
        </div>
      </div>
      <ul aria-labelledby={id} className="flex flex-col gap-2">
        {weeks.map((week) => {
          const scale = Math.max(week.capacityMinutes, week.allocatedMinutes);
          const overStart = Math.min(week.capacityMinutes, week.allocatedMinutes);
          const days = weekOverDays(week);
          const label = `W${isoWeek(week.weekStart)}`;
          const words = [
            `${label}: ${hours(week.existingMinutes)}h booked`,
            `${hours(week.changeMinutes)}h this change`,
            `${hours(week.allocatedMinutes)} of ${hours(week.capacityMinutes)}h`,
            ...(days ? [`overbooked on ${days}`] : []),
          ].join(', ');
          return (
            <li
              key={week.weekStart}
              className="grid grid-cols-[2.5rem_1fr_auto] items-center gap-2 text-xs"
            >
              <span className="sr-only">{words}</span>
              <span aria-hidden="true" className="num text-muted-foreground">
                {label}
              </span>
              <div aria-hidden="true" className="relative h-3 rounded-sm bg-muted">
                <div className="absolute inset-y-0 left-0 flex w-full overflow-hidden rounded-sm">
                  <span
                    className="h-full bg-muted-foreground/40"
                    style={{ width: pct(week.existingMinutes, scale) }}
                  />
                  <span
                    className="h-full bg-primary"
                    style={{ width: pct(week.changeMinutes, scale) }}
                  />
                </div>
                {week.allocatedMinutes > week.capacityMinutes ? (
                  <span
                    className="absolute inset-y-0 bg-overload"
                    style={{
                      left: pct(overStart, scale),
                      width: pct(week.allocatedMinutes - overStart, scale),
                    }}
                  />
                ) : null}
                <span
                  className="absolute -inset-y-0.5 w-px bg-foreground"
                  style={{ left: pct(week.capacityMinutes, scale) }}
                />
              </div>
              <span aria-hidden="true" className="flex items-center gap-2 whitespace-nowrap">
                <span className="num">
                  {hours(week.allocatedMinutes)}/{hours(week.capacityMinutes)}
                </span>
                {days ? (
                  <span className="inline-flex items-center gap-1 font-medium text-overload">
                    <TriangleAlertIcon aria-hidden="true" className="size-3 shrink-0" />
                    {days}
                  </span>
                ) : null}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
