import type { TimeLog } from '@arv/contracts/scheduling';
import { CircleAlertIcon, PencilIcon, Trash2Icon } from 'lucide-react';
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
// ending now), and the time log with its entries, where a span is added, changed or removed.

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

/** A span as typed: its start date and two clock times («24:00» ends a day). */
type SpanForm = { readonly date: string; readonly from: string; readonly to: string };

/** The form's end date: an end at or before the start is the next day's (across midnight). */
const endsOnOf = (form: SpanForm) => {
  const [fh, fm] = form.from.split(':').map(Number);
  const [th, tm] = form.to.split(':').map(Number);
  if ((th ?? 0) * 60 + (tm ?? 0) > (fh ?? 0) * 60 + (fm ?? 0)) return form.date;
  const next = new Date(`${form.date}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return next.toISOString().slice(0, 10);
};

/** The date, «From» and «To» inputs of a span; a running timer has no «To». */
function SpanFields({
  id,
  form,
  onChange,
  running = false,
}: {
  id: string;
  form: SpanForm;
  onChange: (form: SpanForm) => void;
  running?: boolean;
}) {
  return (
    <>
      <label className="grid gap-1 text-xs text-muted-foreground" htmlFor={`${id}-date`}>
        Date
        <Input
          id={`${id}-date`}
          type="date"
          value={form.date}
          onChange={(e) => onChange({ ...form, date: e.target.value })}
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
          onChange={(e) => onChange({ ...form, from: e.target.value })}
          className="num w-20"
        />
      </label>
      {running ? null : (
        <label className="grid gap-1 text-xs text-muted-foreground" htmlFor={`${id}-to`}>
          To
          <Input
            id={`${id}-to`}
            placeholder="10:30"
            inputMode="numeric"
            value={form.to}
            onChange={(e) => onChange({ ...form, to: e.target.value })}
            className="num w-20"
          />
        </label>
      )}
    </>
  );
}

/**
 * The allocation's logged time (D-09): «Logged 1h 40m of 3h», its entries by start (a running timer
 * last), and for editors a span to add, and a change and a remove on each entry. Every write answers the new log.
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
  const [form, setForm] = useState<SpanForm>({ date: today, from: '', to: '' });
  // The entry being changed in place, with its fields (the api's PATCH, a timer keeps running).
  const [editing, setEditing] = useState<{
    readonly id: string;
    readonly version: number;
    readonly running: boolean;
    readonly form: SpanForm;
  } | null>(null);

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
      setEditing(null);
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
    fetcher.submit(
      {
        intent: 'log-time',
        allocationId: target.allocation.id,
        startsOn: form.date,
        startsAt: form.from,
        endsOn: endsOnOf(form),
        endsAt: form.to,
      },
      { method: 'post', action: ACTION },
    );
  };

  const change = (event: React.FormEvent) => {
    event.preventDefault();
    if (!editing) return;
    const { form: span } = editing;
    fetcher.submit(
      {
        intent: 'time-change',
        timeEntryId: editing.id,
        version: String(editing.version),
        startsOn: span.date,
        startsAt: span.from,
        // An empty end keeps a running timer running.
        endsOn: editing.running ? '' : endsOnOf(span),
        endsAt: editing.running ? '' : span.to,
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
                  {canEdit ? <TableHead className="w-20" /> : null}
                </TableRow>
              </TableHeader>
              <TableBody>
                {log.entries.map((entry) => {
                  const end = entry.endsAt ?? now;
                  const minutes = end
                    ? Math.max(0, Math.floor(minutesBetween(entry.startsAt, end)))
                    : 0;
                  if (editing?.id === entry.id) {
                    return (
                      <TableRow key={entry.id}>
                        <TableCell colSpan={3}>
                          <form
                            onSubmit={change}
                            className="flex flex-wrap items-end gap-2"
                            aria-label={`Change ${spanText(entry.startsAt, entry.endsAt)}`}
                          >
                            <SpanFields
                              id={`${id}-edit`}
                              form={editing.form}
                              running={editing.running}
                              onChange={(next) => setEditing({ ...editing, form: next })}
                            />
                            <Button
                              type="submit"
                              size="sm"
                              disabled={
                                submitting ||
                                !editing.form.from ||
                                (!editing.running && !editing.form.to)
                              }
                            >
                              Save
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              onClick={() => setEditing(null)}
                            >
                              Cancel
                            </Button>
                          </form>
                        </TableCell>
                      </TableRow>
                    );
                  }
                  return (
                    <TableRow key={entry.id}>
                      <TableCell className="num">
                        {spanText(entry.startsAt, entry.endsAt)}
                      </TableCell>
                      <TableCell className="num text-right">{durationText(minutes)}</TableCell>
                      {canEdit ? (
                        <TableCell className="whitespace-nowrap text-right">
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label={`Change ${spanText(entry.startsAt, entry.endsAt)}`}
                            disabled={submitting}
                            onClick={() =>
                              setEditing({
                                id: entry.id,
                                version: entry.version,
                                running: entry.endsAt === null,
                                form: {
                                  date: entry.startsAt.date,
                                  from: clockText(entry.startsAt.minute),
                                  to: entry.endsAt ? clockText(entry.endsAt.minute) : '',
                                },
                              })
                            }
                          >
                            <PencilIcon aria-hidden="true" />
                          </Button>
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
              <SpanFields id={id} form={form} onChange={setForm} />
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
