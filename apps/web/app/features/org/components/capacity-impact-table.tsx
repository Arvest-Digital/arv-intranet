import { TriangleAlertIcon } from 'lucide-react';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '~/shared/ui/table';
import { type OverbookedWeek, weekLabel, weekOverDays, weekOverHours } from '../employee-record';

const Dash = () => <span className="text-muted-foreground">—</span>;

/**
 * The weeks an employee-record or holiday change would overbook or make worse (AC-19c, AC-27;
 * schedule-daily-view AC-07): each week's own hours over — «—» when it stays within capacity — and
 * the days that would become overbooked, never «+0h».
 */
export function CapacityImpactTable({ weeks }: { weeks: ReadonlyArray<OverbookedWeek> }) {
  return (
    <Table>
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead>Resource</TableHead>
          <TableHead>Week</TableHead>
          <TableHead className="text-right">Over</TableHead>
          <TableHead>Overbooked days</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {weeks.map((week) => {
          const over = weekOverHours(week);
          const days = weekOverDays(week);
          return (
            <TableRow key={`${week.employeeName}-${week.weekStart}`}>
              <TableCell>{week.employeeName}</TableCell>
              <TableCell className="num whitespace-nowrap">{weekLabel(week.weekStart)}</TableCell>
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
                {days.length > 0 ? (
                  <ul className="flex flex-col">
                    {days.map((day) => (
                      <li key={day} className="inline-flex items-center gap-1 font-medium">
                        <TriangleAlertIcon
                          aria-hidden="true"
                          className="size-3.5 shrink-0 text-overload"
                        />
                        <span className="num">{day}</span>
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
