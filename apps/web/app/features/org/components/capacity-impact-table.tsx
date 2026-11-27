import { CalendarXIcon, TriangleAlertIcon } from 'lucide-react';
import { cn } from '~/shared/lib/utils';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '~/shared/ui/table';
import {
  type OverbookedWeek,
  weekAllocatedText,
  weekDayNotes,
  weekLabel,
  weekOverHours,
} from '../employee-record';

const Dash = () => <span className="text-muted-foreground">—</span>;

/**
 * The weeks an employee-record or holiday change would overbook or make worse (AC-19c, AC-27;
 * schedule-daily-view AC-07; design V3 EmployeeImpactDay, HolidayImpactDay): each week's allocated
 * of capacity after the change, its own hours over — «—» when it stays within capacity, never
 * «+0h» — and per-day notes: the days that would become overbooked with their hours over, and the
 * booked days the change takes out of the week. Without the figures (holiday confirm, QG-2) it
 * lists the weeks, their hours over and the overbooked days only.
 */
export function CapacityImpactTable({ weeks }: { weeks: ReadonlyArray<OverbookedWeek> }) {
  // The holiday confirm withholds the figures from a caller who may not see employment ends
  // (QG-2): then there is no allocated / capacity column and the days carry no hours.
  const withFigures = weeks.some((week) => weekAllocatedText(week) !== null);
  return (
    <Table>
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead>Resource</TableHead>
          <TableHead>Week</TableHead>
          {withFigures && <TableHead className="text-right">Allocated / capacity</TableHead>}
          <TableHead className="text-right">Over</TableHead>
          <TableHead>Overbooked days</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {weeks.map((week) => {
          const over = weekOverHours(week);
          const notes = weekDayNotes(week);
          return (
            <TableRow key={`${week.employeeId}-${week.weekStart}`}>
              <TableCell>{week.employeeName}</TableCell>
              <TableCell className="num whitespace-nowrap">{weekLabel(week.weekStart)}</TableCell>
              {withFigures && (
                <TableCell className="num text-right">
                  {weekAllocatedText(week) ?? <Dash />}
                </TableCell>
              )}
              <TableCell className="num text-right">
                {over ? (
                  <span className="inline-flex items-center gap-1 font-medium text-overload">
                    <TriangleAlertIcon aria-hidden="true" className="size-3.5 shrink-0" />
                    {over}
                  </span>
                ) : (
                  <Dash />
                )}
              </TableCell>
              <TableCell>
                {notes.length > 0 ? (
                  <ul className="flex flex-col">
                    {notes.map((note) => (
                      <li
                        key={`${note.kind}-${note.date}`}
                        className={cn(
                          'inline-flex items-center gap-1',
                          note.kind === 'over' ? 'font-medium' : 'text-muted-foreground',
                        )}
                      >
                        {note.kind === 'over' ? (
                          <TriangleAlertIcon
                            aria-hidden="true"
                            className="size-3.5 shrink-0 text-overload"
                          />
                        ) : (
                          <CalendarXIcon aria-hidden="true" className="size-3.5 shrink-0" />
                        )}
                        <span className="num">{note.text}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <Dash />
                )}
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}
