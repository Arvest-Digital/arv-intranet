import type { TimeLog } from '@arv/contracts/scheduling';
import { CircleAlertIcon, Trash2Icon } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { useFetcher } from 'react-router';
import { PATHS } from '~/shared/paths';
import { Alert } from '~/shared/ui/alert';
import { Button } from '~/shared/ui/button';
import {
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '~/shared/ui/dialog';
import { Input } from '~/shared/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '~/shared/ui/table';
import {
  type AllocationActionResult,
  type AllocationTarget,
  clockText,
  effortOf,
  type TimeLogResult,
} from '../allocation';
import { durationText } from '../anchor';
import { allocationName } from '../board';
import { dayName } from '../day-view';
import { elapsedText, type Instant, loggedNow } from '../now';
import { useNow } from './now';

// Logged time, the fact (planner-tracker D-09, stage 5): kept apart from the plan. Two bodies of
// the allocation dialog: a quick fact action sent as it opens (start / stop a timer, «+30m / +1h»
// ending now), and the time log with its entries, where a span is added or removed.

/** The quick fact actions (D-08 once time is logged, D-09). */
export type FactOperation =
  | { readonly intent: 'timer-start' }
  | { readonly intent: 'timer-stop' }
  | { readonly intent: 'log-until-now'; readonly minutes: number };

/** The allocation route: these writes and the log read. */
const ACTION = PATHS.allocations;

/**
 * A quick fact action, sent once as the dialog opens; it closes with what happened, or says why
 * nothing changed (logged time shares no time with other entries, nothing is logged in the future).
 */
export function FactBody({
  target,
  operation,
  action,
  onDone,
}: {
  target: AllocationTarget;
  operation: FactOperation;
  action: string;
  onDone: (message: string) => void;
}) {
  const fetcher = useFetcher<AllocationActionResult>();
  const name = allocationName(target.allocation);
  const who = `${name} for ${target.employeeName}`;
  const sent = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: one send per opened dialog
  useEffect(() => {
    if (sent.current) return;
    sent.current = true;
    fetcher.submit(
      {
        allocationId: target.allocation.id,
        ...(operation.intent === 'log-until-now'
          ? { intent: operation.intent, minutes: String(operation.minutes) }
          : { intent: operation.intent }),
      },
      { method: 'post', action: ACTION },
    );
  }, []);
  const result = fetcher.state === 'idle' ? fetcher.data : undefined;
  // biome-ignore lint/correctness/useExhaustiveDependencies: run once per answer, not per render
  useEffect(() => {
    if (result?.ok && result.intent === 'time') {
      onDone(`${action}: ${who} has ${durationText(result.log.loggedMinutes)} logged.`);
    }
  }, [result]);
  const error = result && !result.ok && result.kind === 'error' ? result.error : null;
  return (
    <div role={error ? 'alertdialog' : 'status'} className="flex flex-col gap-4">
      <DialogHeader>
        <DialogTitle>{action}</DialogTitle>
        <DialogDescription>
          {target.employeeName} · {name}
        </DialogDescription>
      </DialogHeader>
      {error ? (
        <Alert variant="destructive">
          <CircleAlertIcon aria-hidden="true" />
          <p>{error}</p>
        </Alert>
      ) : (
        <p className="text-[13px] text-muted-foreground">Saving…</p>
      )}
      {error ? (
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>Close</DialogClose>
        </DialogFooter>
      ) : null}
    </div>
  );
}

const spanText = (start: Instant, end: Instant | null) => {
  const from = `${dayName(start.date)} ${clockText(start.minute)}`;
  if (end === null) return `${from} – running`;
  const to =
    end.date === start.date
      ? clockText(end.minute)
      : `${dayName(end.date)} ${clockText(end.minute)}`;
  return `${from} – ${to}`;
};

const minutesBetween = (a: Instant, b: Instant) =>
  (Date.parse(b.date) - Date.parse(a.date)) / 60_000 + b.minute - a.minute;

/**
 * The allocation's logged time (D-09): «Logged 1h 40m of 3h», its entries by start (a running timer
 * last), and for editors a span to add and a remove on each entry. Every write answers the new log.
 */
export function TimeBody({
  target,
  canEdit,
  today,
}: {
  target: AllocationTarget;
  canEdit: boolean;
  today: string;
}) {
  const id = useId();
  const now = useNow();
  const effort = effortOf(target.allocation);
  const name = allocationName(target.allocation);
  const [log, setLog] = useState<TimeLog | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const fetcher = useFetcher<AllocationActionResult>();
  const [form, setForm] = useState({ date: today, from: '', to: '' });

  useEffect(() => {
    const abort = new AbortController();
    fetch(`${ACTION}?time=log&allocationId=${target.allocation.id}`, {
      signal: abort.signal,
      headers: { Accept: 'application/json' },
    })
      .then((res) => res.json() as Promise<TimeLogResult>)
      .then((answer) => (answer.ok ? setLog(answer.log) : setReadError(answer.text)))
      .catch(() => {
        if (!abort.signal.aborted) setReadError('Could not read the logged time.');
      });
    return () => abort.abort();
  }, [target.allocation.id]);

  const result = fetcher.state === 'idle' ? fetcher.data : undefined;
  useEffect(() => {
    if (result?.ok && result.intent === 'time') {
      setLog(result.log);
      setForm((f) => ({ ...f, from: '', to: '' }));
    }
  }, [result]);
  const error = result && !result.ok && result.kind === 'error' ? result.error : null;
  const submitting = fetcher.state !== 'idle';

  const logged = log
    ? loggedNow(
        {
          loggedMinutes: log.loggedMinutes,
          ...(log.runningSince ? { timerStartedAt: log.runningSince } : {}),
        },
        now,
      )
    : null;

  const add = (event: React.FormEvent) => {
    event.preventDefault();
    // A span that ends at or before its start is the next day's end (across midnight).
    const [fh, fm] = form.from.split(':').map(Number);
    const [th, tm] = form.to.split(':').map(Number);
    const overnight = (th ?? 0) * 60 + (tm ?? 0) <= (fh ?? 0) * 60 + (fm ?? 0);
    const next = new Date(`${form.date}T00:00:00Z`);
    next.setUTCDate(next.getUTCDate() + 1);
    fetcher.submit(
      {
        intent: 'log-time',
        allocationId: target.allocation.id,
        startsOn: form.date,
        startsAt: form.from,
        endsOn: overnight ? next.toISOString().slice(0, 10) : form.date,
        endsAt: form.to,
      },
      { method: 'post', action: ACTION },
    );
  };

  return (
    <div className="flex flex-col gap-4">
      <DialogHeader>
        <DialogTitle>Logged time</DialogTitle>
        <DialogDescription>
          {target.employeeName} · {name}
        </DialogDescription>
      </DialogHeader>
      {readError ? (
        <Alert variant="destructive">
          <CircleAlertIcon aria-hidden="true" />
          <p>{readError}</p>
        </Alert>
      ) : log === null ? (
        <p className="text-[13px] text-muted-foreground">Loading…</p>
      ) : (
        <>
          <p className="text-sm">
            Logged <span className="num">{elapsedText(logged ?? 0, effort.estimateMinutes)}</span>{' '}
            estimated
          </p>
          {log.entries.length === 0 ? (
            <p className="text-[13px] text-muted-foreground">No time logged yet.</p>
          ) : (
            <Table aria-label="Logged time">
              <TableHeader>
                <TableRow>
                  <TableHead>When</TableHead>
                  <TableHead className="text-right">Time</TableHead>
                  {canEdit ? <TableHead className="w-10" /> : null}
                </TableRow>
              </TableHeader>
              <TableBody>
                {log.entries.map((entry) => {
                  const end = entry.endsAt ?? now;
                  const minutes = end
                    ? Math.max(0, Math.floor(minutesBetween(entry.startsAt, end)))
                    : 0;
                  return (
                    <TableRow key={entry.id}>
                      <TableCell className="num">
                        {spanText(entry.startsAt, entry.endsAt)}
                      </TableCell>
                      <TableCell className="num text-right">{durationText(minutes)}</TableCell>
                      {canEdit ? (
                        <TableCell className="text-right">
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label={`Remove ${spanText(entry.startsAt, entry.endsAt)}`}
                            disabled={submitting}
                            onClick={() =>
                              fetcher.submit(
                                {
                                  intent: 'time-remove',
                                  timeEntryId: entry.id,
                                  version: String(entry.version),
                                },
                                { method: 'post', action: ACTION },
                              )
                            }
                          >
                            <Trash2Icon aria-hidden="true" />
                          </Button>
                        </TableCell>
                      ) : null}
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
          {canEdit ? (
            <form onSubmit={add} className="flex flex-wrap items-end gap-2" aria-label="Log time">
              <label className="grid gap-1 text-xs text-muted-foreground" htmlFor={`${id}-date`}>
                Date
                <Input
                  id={`${id}-date`}
                  type="date"
                  value={form.date}
                  onChange={(e) => setForm({ ...form, date: e.target.value })}
                  className="num w-40"
                />
              </label>
              <label className="grid gap-1 text-xs text-muted-foreground" htmlFor={`${id}-from`}>
                From
                <Input
                  id={`${id}-from`}
                  placeholder="09:00"
                  inputMode="numeric"
                  value={form.from}
                  onChange={(e) => setForm({ ...form, from: e.target.value })}
                  className="num w-20"
                />
              </label>
              <label className="grid gap-1 text-xs text-muted-foreground" htmlFor={`${id}-to`}>
                To
                <Input
                  id={`${id}-to`}
                  placeholder="10:30"
                  inputMode="numeric"
                  value={form.to}
                  onChange={(e) => setForm({ ...form, to: e.target.value })}
                  className="num w-20"
                />
              </label>
              <Button type="submit" size="sm" disabled={submitting || !form.from || !form.to}>
                Log time
              </Button>
            </form>
          ) : null}
          {error ? (
            <Alert variant="destructive">
              <CircleAlertIcon aria-hidden="true" />
              <p>{error}</p>
            </Alert>
          ) : null}
        </>
      )}
      <DialogFooter>
        <DialogClose render={<Button variant="outline" />}>Close</DialogClose>
      </DialogFooter>
    </div>
  );
}
