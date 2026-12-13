import {
  CalendarIcon,
  CircleAlertIcon,
  ClockIcon,
  HistoryIcon,
  InfoIcon,
  LockIcon,
  SquareCheckIcon,
  Trash2Icon,
} from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { useFetcher } from 'react-router';
import { projectColorStyle } from '~/shared/lib/project-color';
import { cn } from '~/shared/lib/utils';
import { PATHS } from '~/shared/paths';
import { Alert } from '~/shared/ui/alert';
import { Button } from '~/shared/ui/button';
import { Checkbox } from '~/shared/ui/checkbox';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '~/shared/ui/dialog';
import { Input } from '~/shared/ui/input';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '~/shared/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '~/shared/ui/table';
import {
  ALLOCATION_MESSAGE,
  type AllocationActionResult,
  type AllocationField,
  type AllocationTarget,
  type AllocationValues,
  allocationTerms,
  changedAtText,
  clockText,
  effortOf,
  estimateHours,
  estimateText,
  type FieldErrors,
  firstName,
  instantText,
  type LayoutPreviewResult,
  layoutPreviewHref,
  listedPartsParam,
  longDate,
  type MoveValues,
  parseClock,
  type SavedWork,
  type SplitPartsResult,
  type SplitPartValues,
  START_TIMES,
  spanText,
  splitPartsHref,
  TITLE_MAX,
  timeText,
  weekdayDate,
  workTerms,
} from '../allocation';
import { allocationName, dayMonth, type FilterOption, isIsoDate, TYPE_LABEL } from '../board';
import { Avatar } from './board-grid';
import { FactBody, type FactOperation, TimeBody } from './time-dialog';

/** Where the dialog's fetcher posts (ADR-0002: edits are route actions). */
export const ALLOCATION_ACTION = PATHS.allocations;

/** A person the create dialog can allocate. */
export type Resource = { readonly id: string; readonly fullName: string; readonly team: string };

/** Which dialog is open, and with what. */
export type AllocationDialogState =
  | {
      readonly mode: 'create';
      readonly employeeId: string | null;
      /** The start date; before today is allowed, once confirmed (D-09). */
      readonly startsOn: string | null;
      /** The selection's last day; the work form has no end date (D-01), so it is not shown. */
      readonly endsOn: string | null;
      /** A start time and an estimate to open with (a timeline or day-view selection, T17/T18). */
      readonly startsAtMinute?: number | null;
      readonly estimateMinutes?: number | null;
      /** A project to start with (a day-view selection in a project's row). */
      readonly projectId?: string | null;
      /** Opened from days selected on the day view (schedule-daily-view AC-09). */
      readonly fromSelection?: boolean;
    }
  | { readonly mode: 'edit'; readonly target: AllocationTarget }
  | { readonly mode: 'remove'; readonly target: AllocationTarget }
  /**
   * «Unlink» (`follows: false`) or «Follow previous» (`true`) on a work allocation (planner-tracker
   * D-05): sent as the dialog opens; it stays open only to confirm the past or show a conflict.
   */
  | { readonly mode: 'link'; readonly target: AllocationTarget; readonly follows: boolean }
  /**
   * A quick action on the booking under «now» (planner-tracker D-08): «Done now» or «+30m / +1h»
   * as a new estimate, sent as the dialog opens like «Unlink». `action` names it in the messages.
   */
  | {
      readonly mode: 'estimate';
      readonly target: AllocationTarget;
      readonly estimateMinutes: number;
      readonly action: string;
    }
  /** A quick fact action (planner-tracker D-09): start / stop a timer, «+30m / +1h» ending now. */
  | {
      readonly mode: 'fact';
      readonly target: AllocationTarget;
      readonly operation: FactOperation;
      readonly action: string;
    }
  /** The allocation's logged time (planner-tracker D-09); editors add and remove spans. */
  | { readonly mode: 'time'; readonly target: AllocationTarget; readonly canEdit: boolean };

const PROJECT_GROUPS = ['client', 'internal', 'bench', 'training'] as const;

/**
 * Create, change and remove an allocation (US-03, critical flow 1; schedule-daily-view flow 11).
 * Work is a start date, a start time (15-minute steps), an estimate in hours (0.25 h steps) and an
 * optional title (schedule-effort-allocations D-01, D-18); the end is computed by the api over the
 * person's working hours (D-02) and shown, with every allocation the save moved, once the action
 * answers (AC-01, D-16). There is no overbooking or time-overlap warning for work (AC-18). Each save
 * goes once without `confirm`: a change touching days before today lists every allocation it moves
 * and resends with `confirm` once confirmed (AC-06); a version conflict shows the other user's
 * values (AC-07b, AC-17); broken rules sit under their fields (AC-09, AC-13); a closed project
 * (AC-11) or a missing permission (AC-12) shows in the dialog and nothing changes. Each body mounts
 * inside the popup, so a reopened dialog starts clean.
 */
export function AllocationDialog({
  state,
  resources,
  person,
  projects,
  today,
  onOpenChange,
  onDone,
  onHistory,
  onRemove,
}: {
  state: AllocationDialogState | null;
  resources: ReadonlyArray<Resource>;
  /**
   * The one person «New allocation» books, shown instead of the person picker (the own schedule,
   * own-schedule-editing AC-03). Absent on the board, where `resources` are offered.
   */
  person?: Resource;
  /**
   * Every project the viewer may see; only open work projects are offered, and only those not
   * closed before the start date when the option carries its close date.
   */
  projects: ReadonlyArray<FilterOption>;
  today: string;
  onOpenChange: (open: boolean) => void;
  /** After a save: what to tell the user. */
  onDone: (message: string) => void;
  /**
   * «History» in the edit form: the day view opens a work bar's edit form straight away
   * (schedule-daily-view AC-10), so the form offers what the details popover does (US-05).
   */
  onHistory?: (target: AllocationTarget) => void;
  /** «Remove» in the edit form, as in the details popover. */
  onRemove?: (target: AllocationTarget) => void;
}) {
  const done = (message: string) => {
    onDone(message);
    onOpenChange(false);
  };
  return (
    <Dialog open={state !== null} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100vh-2rem)] overflow-y-auto sm:max-w-[560px]">
        {state?.mode === 'remove' ? (
          <RemoveBody target={state.target} projects={projects} today={today} onDone={done} />
        ) : state?.mode === 'link' ? (
          <LinkBody target={state.target} follows={state.follows} onDone={done} />
        ) : state?.mode === 'fact' ? (
          <FactBody
            target={state.target}
            operation={state.operation}
            action={state.action}
            onDone={done}
          />
        ) : state?.mode === 'time' ? (
          <TimeBody target={state.target} canEdit={state.canEdit} today={today} />
        ) : state?.mode === 'estimate' ? (
          <QuickEstimateBody
            target={state.target}
            estimateMinutes={state.estimateMinutes}
            action={state.action}
            onDone={done}
          />
        ) : state ? (
          <FormBody
            state={state}
            resources={resources}
            person={person}
            projects={projects}
            today={today}
            onDone={done}
            onHistory={onHistory}
            onRemove={onRemove}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

/** The quiet note on a form prefilled from a day-view selection (schedule-daily-view AC-09). */
export function FilledFromSelection() {
  return (
    <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
      <SquareCheckIcon aria-hidden="true" className="size-3.5" />
      Filled from your selection
    </p>
  );
}

/** The closed project an allocation belongs to, if it is closed (AC-11). */
const closedProject = (target: AllocationTarget, projects: ReadonlyArray<FilterOption>) => {
  const id = target.allocation.project?.id;
  const project = id ? projects.find((p) => p.id === id) : undefined;
  return project?.status === 'closed' ? project : null;
};

type FormValues = {
  employeeId: string;
  projectId: string;
  /** The start date and time, «HH:MM» in 15-minute steps (D-01). */
  startsOn: string;
  startsAt: string;
  /** Hours, 0.25 h steps. */
  estimate: string;
  /** Optional, at most 200 characters (D-18, AC-16). */
  title: string;
  /**
   * «Any time (outside working hours)»: laid out by the clock from the start (overtime D-01). Null
   * until the user ticks or unticks it on a create: the mode is then the estimate's
   * (planner-tracker D-06), as the preview answers it, and the create sends none.
   */
  byClock: boolean | null;
};

/**
 * The mode the form shows before the preview answers (planner-tracker D-06): by the clock up to a
 * usual working window, 9 h at 40 h / 5. The preview's answer, which knows the person, wins.
 */
const USUAL_WINDOW_MINUTES = 9 * 60;

function initialValues(
  state: Extract<AllocationDialogState, { mode: 'create' | 'edit' }>,
  today: string,
  person: Resource | undefined,
): FormValues {
  if (state.mode === 'create') {
    return {
      employeeId: person?.id ?? state.employeeId ?? '',
      projectId: state.projectId ?? '',
      startsOn: state.startsOn ?? today,
      startsAt: state.startsAtMinute == null ? '' : clockText(state.startsAtMinute),
      estimate: state.estimateMinutes == null ? '' : estimateHours(state.estimateMinutes),
      title: '',
      // The mode follows the estimate until the user chooses (planner-tracker D-06, AC-14).
      byClock: null,
    };
  }
  const effort = effortOf(state.target.allocation);
  return {
    employeeId: '',
    projectId: state.target.allocation.project?.id ?? '',
    startsOn: effort.startsOn,
    startsAt: clockText(effort.startsAtMinute),
    estimate: estimateHours(effort.estimateMinutes),
    title: effort.title ?? '',
    byClock: effort.byClock === true,
  };
}

/**
 * «New allocation» and «Edit allocation», then the past confirmation, the conflict view and what the
 * save did (schedule-effort-allocations D-01, D-09, D-16).
 */
function FormBody({
  state,
  resources,
  person,
  projects,
  today,
  onDone,
  onHistory,
  onRemove,
}: {
  state: Extract<AllocationDialogState, { mode: 'create' | 'edit' }>;
  resources: ReadonlyArray<Resource>;
  person?: Resource | undefined;
  projects: ReadonlyArray<FilterOption>;
  today: string;
  onDone: (message: string) => void;
  onHistory?: ((target: AllocationTarget) => void) | undefined;
  onRemove?: ((target: AllocationTarget) => void) | undefined;
}) {
  const fetcher = useFetcher<AllocationActionResult>();
  const editing = state.mode === 'edit' ? state.target : null;
  const effort = editing ? effortOf(editing.allocation) : null;
  const [values, setValues] = useState<FormValues>(() => initialValues(state, today, person));
  const [version, setVersion] = useState(editing?.allocation.version ?? 0);
  const [view, setView] = useState<'form' | 'confirm' | 'conflict' | 'saved'>('form');
  const [checked, setChecked] = useState<FieldErrors | null>(null);
  const id = useId();

  const set = (patch: Partial<FormValues>) => {
    setValues((v) => ({ ...v, ...patch }));
    setChecked(null);
  };

  // Open work projects; one closing before the start date is not offered (own-schedule-editing
  // AC-03). A chosen project the start date rules out counts as none chosen.
  const workProjects = projects.filter(
    (p) =>
      p.status !== 'closed' &&
      p.type !== 'leave' &&
      (p.closeDate == null || !isIsoDate(values.startsOn) || p.closeDate >= values.startsOn),
  );
  const offered = workProjects.some((p) => p.id === values.projectId);

  // The computed end before saving (AC-01; open question 13): asked once the terms check out.
  const typed = workTerms(values);
  const previewQuery = !typed.ok
    ? null
    : editing
      ? {
          allocationId: editing.allocation.id,
          startsOn: typed.terms.startsOn,
          startsAtMinute: typed.terms.startsAtMinute,
          estimateMinutes: typed.terms.estimateMinutes,
          byClock: values.byClock ?? undefined,
        }
      : values.employeeId && offered
        ? {
            employeeId: values.employeeId,
            projectId: values.projectId,
            startsOn: typed.terms.startsOn,
            startsAtMinute: typed.terms.startsAtMinute,
            estimateMinutes: typed.terms.estimateMinutes,
            ...(values.byClock === null ? {} : { byClock: values.byClock }),
          }
        : null;
  const preview = useLayoutPreview(
    previewQuery && !(editing && closedProject(editing, projects))
      ? layoutPreviewHref(ALLOCATION_ACTION, previewQuery)
      : null,
  );
  // The mode shown: the user's choice, else the estimate's as the preview answers it (D-06).
  const byEstimate = values.byClock === null;
  const byClock =
    values.byClock ??
    (preview?.ok
      ? preview.byClock
      : !typed.ok || typed.terms.estimateMinutes <= USUAL_WINDOW_MINUTES);

  const result = fetcher.state === 'idle' ? fetcher.data : undefined;
  const failure = result && !result.ok ? result : null;
  const submitting = fetcher.state !== 'idle';

  const resource = editing
    ? { fullName: editing.employeeName }
    : (person ?? resources.find((r) => r.id === values.employeeId));
  const personName = resource?.fullName ?? 'the person';
  const project = editing
    ? editing.allocation.project
    : projects.find((p) => p.id === values.projectId);
  const projectName = project?.name ?? '';
  const closed = editing ? closedProject(editing, projects) : null;
  const doneMessage = () =>
    editing
      ? `Allocation saved for ${personName} on ${projectName}.`
      : `Allocated ${personName} to ${projectName}.`;

  // biome-ignore lint/correctness/useExhaustiveDependencies: run once per answer, not per render
  useEffect(() => {
    if (!result) return;
    if (result.ok) {
      // The computed end and what moved are shown before closing (AC-01, D-16).
      if ('saved' in result && result.saved) setView('saved');
      else onDone(doneMessage());
    } else if (result.kind === 'confirm-past') setView('confirm');
    else if (result.kind === 'conflict') setView('conflict');
    else setView('form');
  }, [result]);

  const send = (confirm: boolean, atVersion = version) => {
    const common = {
      startsOn: values.startsOn,
      startsAt: values.startsAt,
      estimate: values.estimate,
      title: values.title,
      // Left out while the estimate chooses: the api applies the same rule (D-06).
      ...(values.byClock === null ? {} : { byClock: String(values.byClock) }),
      projectName,
      ...(confirm ? { confirm: 'true' } : {}),
    };
    fetcher.submit(
      editing
        ? {
            intent: 'change',
            allocationId: editing.allocation.id,
            version: String(atVersion),
            ...common,
          }
        : {
            intent: 'create',
            employeeId: values.employeeId,
            projectId: values.projectId,
            ...common,
          },
      { method: 'post', action: ALLOCATION_ACTION },
    );
  };

  /** Plain mistakes are shown before anything is sent (AC-09). */
  const submit = () => {
    const terms = workTerms(values);
    const errors: FieldErrors = {
      ...(editing || values.employeeId ? {} : { employeeId: [ALLOCATION_MESSAGE.employee] }),
      ...(editing || offered ? {} : { projectId: [ALLOCATION_MESSAGE.project] }),
      ...(terms.ok ? {} : terms.errors),
    };
    if (Object.keys(errors).length > 0) {
      setChecked(errors);
      return;
    }
    setChecked(null);
    send(false);
  };

  if (view === 'saved' && result?.ok && 'saved' in result && result.saved) {
    return (
      <SavedView
        title={editing ? 'Allocation saved' : 'Allocation created'}
        personName={personName}
        projectId={project?.id}
        projectName={projectName}
        saved={result.saved}
        onDone={() => onDone(doneMessage())}
      />
    );
  }

  if (view === 'confirm' && failure?.kind === 'confirm-past') {
    return (
      <PastChangeView
        personName={personName}
        affected={failure.affected}
        confirmLabel={editing ? 'Save changes' : 'Create allocation'}
        submitting={submitting}
        onBack={() => setView('form')}
        onConfirm={() => send(true)}
      />
    );
  }

  if (view === 'conflict' && failure?.kind === 'conflict' && editing) {
    const terms = workTerms(values);
    return (
      <ConflictView
        personName={editing.employeeName}
        conflict={failure}
        yours={{
          projectName,
          startsOn: values.startsOn,
          endsOn: '',
          startsAtMinute: parseClock(values.startsAt),
          endsAtMinute: null,
          estimateMinutes: terms.ok ? terms.terms.estimateMinutes : null,
          title: values.title.trim() || null,
        }}
        submitting={submitting}
        onUseCurrent={() => {
          const { current } = failure;
          setVersion(failure.version);
          set({
            startsOn: current.startsOn,
            startsAt: current.startsAtMinute === null ? '' : clockText(current.startsAtMinute),
            estimate:
              current.estimateMinutes === null ? '' : estimateHours(current.estimateMinutes),
            title: current.title ?? '',
          });
          setView('form');
        }}
        onReapply={() => {
          setVersion(failure.version);
          send(false, failure.version);
        }}
      />
    );
  }

  const shownErrors: FieldErrors =
    checked ?? (failure?.kind === 'invalid' && view === 'form' ? failure.fieldErrors : {});
  const errors: FieldErrors = shownErrors;
  const alertError =
    view === 'form' && failure
      ? failure.kind === 'error'
        ? failure.error
        : failure.kind === 'invalid'
          ? (failure.error ?? null)
          : null
      : null;

  const fid = (field: AllocationField) => `${id}-${field}`;
  const describe = (field: AllocationField) => ({
    'aria-describedby': `${fid(field)}-message`,
    ...(errors[field]?.length ? { 'aria-invalid': true } : {}),
  });
  const banners: ReadonlyArray<{ kind: 'info' | 'error'; text: string }> = [
    ...(closed ? [{ kind: 'error' as const, text: ALLOCATION_MESSAGE.closed(closed.name) }] : []),
    ...(editing?.allocation.needsAttention && editing.employmentEnd
      ? [
          {
            kind: 'error' as const,
            text: `Part of this allocation runs past ${firstName(editing.employeeName)}’s employment end (${longDate(editing.employmentEnd)}). Shorten the estimate, or remove it.`,
          },
        ]
      : []),
  ];

  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (!closed) submit();
      }}
    >
      <DialogHeader>
        <DialogTitle>{editing ? 'Edit allocation' : 'New allocation'}</DialogTitle>
        <DialogDescription>
          {editing && effort
            ? `${editing.employeeName} · ${allocationName(editing.allocation)} · ${estimateText(effort.estimateMinutes)} from ${weekdayDate(effort.startsOn)}, ${clockText(effort.startsAtMinute)}`
            : 'Book an estimate for one person on one open project. The end follows from their working hours.'}
        </DialogDescription>
      </DialogHeader>
      {state.mode === 'create' && state.fromSelection ? <FilledFromSelection /> : null}
      {banners.map((banner) => (
        <Alert
          key={banner.text}
          role={banner.kind === 'error' ? 'alert' : 'status'}
          variant={banner.kind === 'error' ? 'destructive' : 'default'}
          className={banner.kind === 'info' ? 'bg-muted/50' : undefined}
        >
          {banner.kind === 'error' ? (
            <CircleAlertIcon aria-hidden="true" />
          ) : (
            <InfoIcon aria-hidden="true" />
          )}
          <p>{banner.text}</p>
        </Alert>
      ))}
      {alertError ? (
        <Alert variant="destructive">
          <CircleAlertIcon aria-hidden="true" />
          <p>{alertError}</p>
        </Alert>
      ) : null}

      {editing ? (
        <>
          <ReadOnlyField label="Resource">
            <Avatar name={editing.employeeName} />
            <span className="truncate">{editing.employeeName}</span>
          </ReadOnlyField>
          <ReadOnlyField label="Project">
            <ProjectSwatch projectId={editing.allocation.project?.id} />
            <span className="truncate">{allocationName(editing.allocation)}</span>
            {editing.allocation.project ? (
              <span className="ml-auto text-xs text-muted-foreground">
                {TYPE_LABEL[editing.allocation.project.type]}
              </span>
            ) : null}
          </ReadOnlyField>
        </>
      ) : (
        <>
          {person ? (
            <ReadOnlyField label="Resource">
              <Avatar name={person.fullName} />
              <span className="truncate">{person.fullName}</span>
              <span className="ml-auto text-xs text-muted-foreground">{person.team}</span>
            </ReadOnlyField>
          ) : (
            <FieldShell
              label="Resource"
              htmlFor={fid('employeeId')}
              messageId={`${fid('employeeId')}-message`}
              errors={errors.employeeId}
            >
              <Select
                items={resources.map((r) => ({ value: r.id, label: r.fullName }))}
                value={values.employeeId || null}
                onValueChange={(value) => set({ employeeId: String(value ?? '') })}
              >
                <SelectTrigger
                  id={fid('employeeId')}
                  {...describe('employeeId')}
                  className="w-full"
                >
                  <SelectValue placeholder="Choose a person" />
                </SelectTrigger>
                <SelectContent>
                  {resources.map((r) => (
                    <SelectItem key={r.id} value={r.id}>
                      <Avatar name={r.fullName} />
                      <span className="truncate">{r.fullName}</span>
                      <span className="ml-auto text-xs text-muted-foreground">{r.team}</span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FieldShell>
          )}
          <FieldShell
            label="Project"
            htmlFor={fid('projectId')}
            messageId={`${fid('projectId')}-message`}
            errors={errors.projectId}
            hint={
              person === undefined
                ? 'Only open projects are listed. Leave is booked with «Book leave».'
                : workProjects.length === 0
                  ? 'No project you can book is open on this date. Whoever manages projects can add you to one.'
                  : 'Only projects you can book that are open on the start date are listed.'
            }
          >
            <Select
              items={workProjects.map((p) => ({ value: p.id, label: p.name }))}
              value={offered ? values.projectId : null}
              onValueChange={(value) => set({ projectId: String(value ?? '') })}
            >
              <SelectTrigger id={fid('projectId')} {...describe('projectId')} className="w-full">
                <SelectValue placeholder="Choose an open project" />
              </SelectTrigger>
              <SelectContent>
                {PROJECT_GROUPS.map((type) => {
                  const items = workProjects.filter((p) => p.type === type);
                  return items.length === 0 ? null : (
                    <SelectGroup key={type}>
                      <SelectLabel>{TYPE_LABEL[type]}</SelectLabel>
                      {items.map((p) => (
                        <SelectItem key={p.id} value={p.id}>
                          <ProjectSwatch projectId={p.id} />
                          {p.name}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  );
                })}
              </SelectContent>
            </Select>
          </FieldShell>
        </>
      )}

      <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
        <FieldShell
          label="Start date"
          htmlFor={fid('startsOn')}
          messageId={`${fid('startsOn')}-message`}
          errors={errors.startsOn}
          hint={
            values.startsOn && values.startsOn < today
              ? 'Before today · you’ll confirm what moves'
              : undefined
          }
        >
          <DateInput
            id={fid('startsOn')}
            value={values.startsOn}
            onChange={(startsOn) => set({ startsOn })}
            {...describe('startsOn')}
          />
        </FieldShell>
        {/*
          The start time: typed or picked from the quarter hours (a native datalist on the shared
          Input), so an off-step time can still be typed and is refused before sending (D-01).
        */}
        <FieldShell
          label="Start time"
          htmlFor={fid('time')}
          messageId={`${fid('time')}-message`}
          errors={errors.time}
          hint="15-minute steps"
        >
          <Input
            id={fid('time')}
            inputMode="numeric"
            autoComplete="off"
            list={`${fid('time')}-starts`}
            placeholder="09:00"
            value={values.startsAt}
            onChange={(event) => set({ startsAt: event.target.value })}
            className="num"
            {...describe('time')}
          />
          <QuarterHours id={`${fid('time')}-starts`} times={START_TIMES} />
        </FieldShell>
      </div>

      <FieldShell
        label="Estimate (hours)"
        htmlFor={fid('estimate')}
        messageId={`${fid('estimate')}-message`}
        errors={errors.estimate}
        hint={
          byClock
            ? '0.25h steps · laid out by the clock from the start; past 24:00 it goes on from 00:00 of the next day'
            : '0.25h steps · laid out over the person’s working hours'
        }
      >
        <Input
          id={fid('estimate')}
          inputMode="decimal"
          autoComplete="off"
          placeholder="20"
          value={values.estimate}
          onChange={(event) => set({ estimate: event.target.value })}
          className="num w-32"
          {...describe('estimate')}
        />
      </FieldShell>

      <ByClockField
        id={`${id}-byClock`}
        checked={byClock}
        byEstimate={byEstimate}
        onChange={(checked) => set({ byClock: checked })}
      />

      <FieldShell
        label="Title (optional)"
        htmlFor={fid('title')}
        messageId={`${fid('title')}-message`}
        errors={errors.title}
        hint={`What the time is for · up to ${TITLE_MAX} characters`}
      >
        <Input
          id={fid('title')}
          autoComplete="off"
          value={values.title}
          onChange={(event) => set({ title: event.target.value })}
          {...describe('title')}
        />
      </FieldShell>

      <EndPreview preview={preview} current={effort} />

      {editing ? (
        <p className="text-xs text-muted-foreground">
          Last changed by {editing.allocation.lastChangedBy.name} ·{' '}
          {changedAtText(editing.allocation.lastChangedAt)}
        </p>
      ) : null}

      <DialogFooter>
        {editing && (onHistory || onRemove) ? (
          <div className="flex gap-1 sm:mr-auto">
            {onHistory ? (
              <Button
                type="button"
                variant="ghost"
                aria-haspopup="dialog"
                onClick={() => onHistory(editing)}
              >
                <HistoryIcon aria-hidden="true" />
                History
              </Button>
            ) : null}
            {onRemove ? (
              <Button
                type="button"
                variant="ghost"
                className="text-destructive hover:text-destructive"
                onClick={() => onRemove(editing)}
              >
                <Trash2Icon aria-hidden="true" />
                Remove
              </Button>
            ) : null}
          </div>
        ) : null}
        <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
        <Button type="submit" disabled={submitting || closed !== null}>
          {submitting ? 'Saving…' : editing ? 'Save changes' : 'Create allocation'}
        </Button>
      </DialogFooter>
    </form>
  );
}

/**
 * «Mon 16 Nov, 10:00 – Wed 18 Nov, 14:00 → Tue 17 Nov, 10:00 – Thu 19 Nov, 14:00», old above new so
 * the column stays one span wide.
 */
function MoveSpan({ move }: { move: MoveValues }) {
  return (
    <>
      <span className="block text-muted-foreground">
        {move.before ? <span className="num">{spanText(move.before)}</span> : 'New'}
      </span>
      <span className="block">
        <span aria-hidden="true"> → </span>
        <span className="sr-only"> to </span>
        {move.after ? <span className="num">{spanText(move.after)}</span> : 'Removed'}
      </span>
    </>
  );
}

/** One move's row key: an allocation, or a part without an id yet, by where it lands. */
const moveKey = (move: MoveValues) =>
  [move.allocationId ?? 'new', move.kind, move.after?.startsOn, move.after?.startsAtMinute].join(
    '-',
  );

/**
 * The allocations a save moves: project (and title), old → new span (D-09, D-16). Every row is the
 * same person, so the person is named once, in the view's description, not in a column. `min-w-0`
 * keeps the table inside the dialog's grid: long titles wrap instead of widening the dialog.
 */
function MovesTable({ label, moves }: { label: string; moves: ReadonlyArray<MoveValues> }) {
  return (
    <div className="min-w-0 overflow-auto rounded-lg border border-border">
      <Table aria-label={label}>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead>Project</TableHead>
            <TableHead>Old → new</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {moves.map((move) => (
            <TableRow key={moveKey(move)}>
              <TableCell className="whitespace-normal">
                <span className="flex items-start gap-2">
                  <span className="flex h-5 items-center">
                    <ProjectSwatch projectId={move.projectId} />
                  </span>
                  <span className="min-w-0 break-words">
                    {move.projectName}
                    {move.title ? (
                      <span className="text-muted-foreground"> · {move.title}</span>
                    ) : null}
                  </span>
                </span>
              </TableCell>
              <TableCell className="text-[13px]">
                <MoveSpan move={move} />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/**
 * schedule-effort-allocations D-09, D-10, AC-06: the change touches days before today. Every
 * allocation it moves is listed, past ones included; nothing is saved until confirmed, and going
 * back or cancelling leaves everything as it was.
 */
export function PastChangeView({
  personName,
  affected,
  confirmLabel,
  backLabel = 'Back to edit',
  submitting,
  onBack,
  onConfirm,
}: {
  personName: string;
  affected: ReadonlyArray<MoveValues>;
  confirmLabel: string;
  backLabel?: string;
  submitting: boolean;
  onBack: () => void;
  onConfirm: () => void;
}) {
  const descId = useId();
  const title = 'Change time before today?';
  return (
    <div
      role="alertdialog"
      aria-label={title}
      aria-describedby={descId}
      className="flex flex-col gap-4"
    >
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription id={descId}>
          This change touches days before today and moves {count(affected.length, 'allocation')} of{' '}
          {personName}. Nothing is saved until you confirm.
        </DialogDescription>
      </DialogHeader>
      <MovesTable label="Allocations that move" moves={affected} />
      <DialogFooter>
        <Button variant="outline" onClick={onBack}>
          {backLabel}
        </Button>
        <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
        <Button onClick={onConfirm} disabled={submitting}>
          {submitting ? 'Saving…' : confirmLabel}
        </Button>
      </DialogFooter>
    </div>
  );
}

/**
 * After a save (schedule-effort-allocations AC-01, D-02, D-04, D-16): the computed end, «Wed
 * 14:00», and every other allocation the person's queue moved. The board behind has already
 * reloaded.
 */
function SavedView({
  title,
  personName,
  projectId,
  projectName,
  saved,
  onDone,
}: {
  title: string;
  personName: string;
  projectId: string | undefined;
  projectName: string;
  saved: SavedWork;
  onDone: () => void;
}) {
  const descId = useId();
  return (
    <div role="status" aria-describedby={descId} className="flex flex-col gap-4">
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription id={descId}>
          {personName} · {projectName}
          {saved.title ? ` · ${saved.title}` : ''}
        </DialogDescription>
      </DialogHeader>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-[13px]">
        <dt className="text-muted-foreground">Start</dt>
        <dd className="num">
          {instantText(saved.span.startsOn, saved.span.startsAtMinute)} (
          {longDate(saved.span.startsOn)})
        </dd>
        <dt className="text-muted-foreground">Estimate</dt>
        <dd className="num">{estimateText(saved.estimateMinutes)}</dd>
        <dt className="text-muted-foreground">Ends</dt>
        <dd className="flex items-center gap-2 font-medium">
          <ProjectSwatch projectId={projectId} />
          <span className="num">{instantText(saved.span.endsOn, saved.span.endsAtMinute)}</span>
          <span className="font-normal text-muted-foreground">({longDate(saved.span.endsOn)})</span>
        </dd>
      </dl>
      {saved.shifted.length > 0 ? (
        <div className="flex flex-col gap-2">
          <p className="text-[13px]">
            {count(saved.shifted.length, 'other allocation')} moved to make room:
          </p>
          <MovesTable label="Moved allocations" moves={saved.shifted} />
        </div>
      ) : (
        <p className="text-[13px] text-muted-foreground">No other allocation moved.</p>
      )}
      <DialogFooter>
        <Button onClick={onDone}>Done</Button>
      </DialogFooter>
    </div>
  );
}

type Conflict = Extract<AllocationActionResult, { kind: 'conflict' }>;

const startText = (v: AllocationValues) =>
  v.startsAtMinute === null || !isIsoDate(v.startsOn)
    ? v.startsOn
    : `${v.startsOn} ${clockText(v.startsAtMinute)}`;

/** How long the form waits after the last keystroke before it asks for the end. */
const PREVIEW_DELAY_MS = 300;

/**
 * The form's preview read (AC-01): fetched `PREVIEW_DELAY_MS` after `href` last changed, the older
 * one aborted. Null while there is nothing to ask or the answer is on its way; `ok: false` when the
 * api gave none (the save still checks and explains).
 */
function useLayoutPreview(href: string | null): LayoutPreviewResult | null {
  const [answer, setAnswer] = useState<{ href: string; result: LayoutPreviewResult } | null>(null);
  useEffect(() => {
    if (href === null) return;
    const abort = new AbortController();
    const timer = setTimeout(() => {
      fetch(href, { signal: abort.signal, headers: { Accept: 'application/json' } })
        .then((res) => res.json() as Promise<LayoutPreviewResult>)
        .then((result) => setAnswer({ href, result }))
        .catch(() => {
          if (!abort.signal.aborted) setAnswer({ href, result: { ok: false } });
        });
    }, PREVIEW_DELAY_MS);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [href]);
  return href !== null && answer?.href === href ? answer.result : null;
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/**
 * «Ends Wed 14:00 (Wednesday 18 November 2026). Nothing else moves.» before saving (AC-01, D-16),
 * and that the save will ask to confirm a change before today (AC-06). Until the answer comes, a
 * change says where it currently ends.
 */
function EndPreview({
  preview,
  current,
}: {
  preview: LayoutPreviewResult | null;
  current: { readonly endsOn: string; readonly endsAtMinute: number } | null;
}) {
  return (
    <p data-end-preview="" aria-live="polite" className="text-[13px] text-muted-foreground">
      {preview?.ok ? (
        <>
          Ends <span className="num">{instantText(preview.endsOn, preview.endsAtMinute)}</span> (
          {longDate(preview.endsOn)}).{' '}
          {preview.shifted.length === 0
            ? 'Nothing else moves.'
            : `${plural(preview.shifted.length, 'other allocation')} ${preview.shifted.length === 1 ? 'moves' : 'move'}.`}
          {preview.touchesPast ? ' Changes time before today: you will be asked to confirm.' : ''}
        </>
      ) : current ? (
        <>
          Currently ends{' '}
          <span className="num">{instantText(current.endsOn, current.endsAtMinute)}</span> (
          {longDate(current.endsOn)}).
        </>
      ) : null}
    </p>
  );
}

/**
 * «Any time (outside working hours)» (overtime D-01, D-09, BRIEF «Form»): the estimate is laid out
 * by the clock from the start, past 24:00 on from 00:00, so work may sit in the evening, the night
 * or on a weekend; a day over
 * its working window then reads Overtime (D-04).
 */
function ByClockField({
  id,
  checked,
  byEstimate,
  onChange,
}: {
  id: string;
  checked: boolean;
  /** Chosen by the estimate, not yet by the user (planner-tracker D-06, AC-14). */
  byEstimate: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex items-start gap-2">
      <Checkbox
        id={id}
        checked={checked}
        onCheckedChange={(value) => onChange(value === true)}
        aria-describedby={`${id}-hint`}
        className="mt-0.5"
      />
      <div className="grid gap-0.5">
        <label htmlFor={id} className="flex items-center gap-1.5 text-sm leading-5 font-medium">
          <ClockIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
          Any time (outside working hours)
        </label>
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          {byEstimate
            ? checked
              ? 'Chosen by the estimate: it fits in a working day, so it is booked by the clock from the start. Untick to spread it over working days.'
              : 'Chosen by the estimate: longer than a working day, so it is spread over working days. Tick to book it by the clock.'
            : checked
              ? 'Booked by the clock from the start, evenings and weekends too. A day over its working window reads Overtime.'
              : 'Spread over working hours. For evenings, weekends or a shifted day: book the hours by the clock.'}
        </p>
      </div>
    </div>
  );
}

/** The rows compared; `End` is theirs only, since the user's end is computed on save. */
const COMPARED = [
  ['Project', (v: AllocationValues) => v.projectName, true],
  ['Start', startText, true],
  [
    'Estimate',
    (v: AllocationValues) => (v.estimateMinutes === null ? '—' : estimateText(v.estimateMinutes)),
    true,
  ],
  ['Title', (v: AllocationValues) => v.title ?? '—', true],
  [
    'End',
    (v: AllocationValues) =>
      v.endsAtMinute === null ? v.endsOn : `${v.endsOn} ${clockText(Math.round(v.endsAtMinute))}`,
    false,
  ],
] as const;

/**
 * AC-07b, AC-17: the save was refused because someone saved first; their values beside the user's
 * (or alone, for a removal), to take theirs or apply the user's change over them.
 */
function ConflictView({
  personName,
  conflict,
  yours,
  title = 'Your changes weren’t saved',
  yoursLabel = 'Your changes',
  useCurrentLabel = 'Use current values',
  reapplyLabel = 'Re-apply my changes',
  submitting,
  onUseCurrent,
  onReapply,
}: {
  personName: string;
  conflict: Conflict;
  /** The user's values; none for a removal. */
  yours: AllocationValues | null;
  title?: string;
  yoursLabel?: string;
  useCurrentLabel?: string;
  reapplyLabel?: string;
  submitting: boolean;
  onUseCurrent: () => void;
  onReapply: () => void;
}) {
  const at = changedAtText(conflict.changedAt);
  const time = at.slice(-5);
  const who = conflict.changedBy;
  return (
    <div role="alertdialog" aria-label={title} className="flex flex-col gap-4">
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>
          {personName} · {conflict.current.projectName}
        </DialogDescription>
      </DialogHeader>
      <Alert variant="destructive">
        <CircleAlertIcon aria-hidden="true" />
        <p>
          {who} changed this allocation at {time} while you were editing.
        </p>
      </Alert>
      <div className="overflow-auto rounded-lg border border-border">
        <Table aria-label="Compare versions">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead>
                <span className="sr-only">Field</span>
              </TableHead>
              <TableHead>
                Their version · {firstName(who)}, {time}
              </TableHead>
              {yours ? <TableHead>{yoursLabel}</TableHead> : null}
            </TableRow>
          </TableHeader>
          <TableBody>
            {COMPARED.map(([label, value, compared]) => {
              const theirs = value(conflict.current);
              const mine = yours ? (compared ? value(yours) : 'Computed on save') : null;
              const differs = compared && mine !== null && mine !== theirs;
              return (
                <TableRow
                  key={label}
                  data-differs={differs || undefined}
                  className={cn(differs && 'bg-muted/50 font-medium')}
                >
                  <TableHead scope="row" className="font-normal text-muted-foreground">
                    {label}
                  </TableHead>
                  <TableCell
                    className={label === 'Project' || label === 'Title' ? undefined : 'num'}
                  >
                    {theirs}
                  </TableCell>
                  {yours ? (
                    <TableCell
                      className={cn(
                        label === 'Project' || label === 'Title' ? undefined : 'num',
                        !compared && 'text-muted-foreground',
                      )}
                    >
                      {mine}
                    </TableCell>
                  ) : null}
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
      <p className="text-xs text-muted-foreground">
        {yours
          ? `Highlighted rows differ. “${reapplyLabel}” saves your values over ${firstName(who)}’s.`
          : `Last changed by ${who} · ${at}.`}
      </p>
      <DialogFooter>
        <Button variant="outline" onClick={onUseCurrent}>
          {useCurrentLabel}
        </Button>
        <Button onClick={onReapply} disabled={submitting}>
          {submitting ? 'Saving…' : reapplyLabel}
        </Button>
      </DialogFooter>
    </div>
  );
}

/**
 * «Unlink» / «Follow previous» (planner-tracker D-05, AC-11): sent once as it opens, at the version
 * the bar showed, with the usual answers: a change before today lists what moves and is resent
 * with `confirm` (AC-06); a version conflict offers to keep the allocation or send again at the
 * current version (AC-17); anything else is said here and nothing changed.
 */
function LinkBody({
  target,
  follows,
  onDone,
}: {
  target: AllocationTarget;
  follows: boolean;
  onDone: (message: string) => void;
}) {
  const fetcher = useFetcher<AllocationActionResult>();
  const [version, setVersion] = useState(target.allocation.version);
  const name = allocationName(target.allocation);
  const who = `${name} for ${target.employeeName}`;
  const action = follows ? 'Follow previous' : 'Unlink';
  const result = fetcher.state === 'idle' ? fetcher.data : undefined;
  const failure = result && !result.ok ? result : null;
  const submitting = fetcher.state !== 'idle';

  const send = (atVersion: number, confirm = false) =>
    fetcher.submit(
      {
        intent: 'link',
        allocationId: target.allocation.id,
        version: String(atVersion),
        follows: String(follows),
        projectName: name,
        ...(confirm ? { confirm: 'true' } : {}),
      },
      { method: 'post', action: ALLOCATION_ACTION },
    );

  // Sent once as the dialog opens; the ref holds through a strict-mode remount of the effect.
  const sent = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: one send per opened dialog
  useEffect(() => {
    if (sent.current) return;
    sent.current = true;
    send(version);
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: run once per answer, not per render
  useEffect(() => {
    if (!result?.ok) return;
    const moved = 'saved' in result ? (result.saved?.shifted.length ?? 0) : 0;
    const what = follows
      ? `${who} now follows the previous allocation.`
      : `${who} unlinked: it stays where it starts now.`;
    onDone(moved > 0 ? `${what} ${count(moved, 'other allocation')} moved.` : what);
  }, [result]);

  const kept = () => onDone(`${who} kept as it was.`);

  if (failure?.kind === 'confirm-past') {
    return (
      <PastChangeView
        personName={target.employeeName}
        affected={failure.affected}
        confirmLabel={action}
        backLabel="Keep it"
        submitting={submitting}
        onBack={kept}
        onConfirm={() => send(version, true)}
      />
    );
  }

  if (failure?.kind === 'conflict') {
    return (
      <ConflictView
        personName={target.employeeName}
        conflict={failure}
        yours={null}
        title="The allocation changed meanwhile"
        useCurrentLabel="Keep it"
        reapplyLabel={follows ? 'Follow anyway' : 'Unlink anyway'}
        submitting={submitting}
        onUseCurrent={kept}
        onReapply={() => {
          setVersion(failure.version);
          send(failure.version);
        }}
      />
    );
  }

  const error =
    failure?.kind === 'error'
      ? failure.error
      : failure?.kind === 'invalid'
        ? (failure.error ?? Object.values(failure.fieldErrors).flat()[0] ?? 'Nothing was changed.')
        : null;
  return (
    <div role={error ? 'alertdialog' : 'status'} className="flex flex-col gap-4">
      <DialogHeader>
        <DialogTitle>{follows ? 'Follow the previous allocation' : 'Unlink'}</DialogTitle>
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
        <p className="text-[13px] text-muted-foreground">{follows ? 'Linking…' : 'Unlinking…'}</p>
      )}
      {error ? (
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>Close</DialogClose>
        </DialogFooter>
      ) : null}
    </div>
  );
}

/**
 * A quick action on the booking under «now» (planner-tracker D-08): the new estimate is sent once
 * as it opens, at the version the bar showed, as a right-edge drop is. It answers like «Unlink»: a
 * change before today lists what moves and is resent with `confirm` (AC-06); a version conflict
 * offers to keep the allocation or send again at the current version (AC-17).
 */
function QuickEstimateBody({
  target,
  estimateMinutes,
  action,
  onDone,
}: {
  target: AllocationTarget;
  estimateMinutes: number;
  action: string;
  onDone: (message: string) => void;
}) {
  const fetcher = useFetcher<AllocationActionResult>();
  const [version, setVersion] = useState(target.allocation.version);
  const name = allocationName(target.allocation);
  const who = `${name} for ${target.employeeName}`;
  const result = fetcher.state === 'idle' ? fetcher.data : undefined;
  const failure = result && !result.ok ? result : null;
  const submitting = fetcher.state !== 'idle';

  const send = (atVersion: number, confirm = false) =>
    fetcher.submit(
      {
        intent: 'gesture',
        kind: 'end',
        allocationId: target.allocation.id,
        version: String(atVersion),
        projectName: name,
        estimateMinutes: String(estimateMinutes),
        ...(confirm ? { confirm: 'true' } : {}),
      },
      { method: 'post', action: ALLOCATION_ACTION },
    );

  // Sent once as the dialog opens; the ref holds through a strict-mode remount of the effect.
  const sent = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: one send per opened dialog
  useEffect(() => {
    if (sent.current) return;
    sent.current = true;
    send(version);
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: run once per answer, not per render
  useEffect(() => {
    if (!result?.ok) return;
    onDone(`${action}: ${who} now has an estimate of ${estimateText(estimateMinutes)}.`);
  }, [result]);

  const kept = () => onDone(`${who} kept as it was.`);

  if (failure?.kind === 'confirm-past') {
    return (
      <PastChangeView
        personName={target.employeeName}
        affected={failure.affected}
        confirmLabel={action}
        backLabel="Keep it"
        submitting={submitting}
        onBack={kept}
        onConfirm={() => send(version, true)}
      />
    );
  }

  if (failure?.kind === 'conflict') {
    return (
      <ConflictView
        personName={target.employeeName}
        conflict={failure}
        yours={null}
        title="The allocation changed meanwhile"
        useCurrentLabel="Keep it"
        reapplyLabel={`${action} anyway`}
        submitting={submitting}
        onUseCurrent={kept}
        onReapply={() => {
          setVersion(failure.version);
          send(failure.version);
        }}
      />
    );
  }

  const error =
    failure?.kind === 'error'
      ? failure.error
      : failure?.kind === 'invalid'
        ? (failure.error ?? Object.values(failure.fieldErrors).flat()[0] ?? 'Nothing was changed.')
        : null;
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

/** What the Remove dialog removes (schedule-effort-allocations D-21). */
type RemoveScope = 'split' | 'allocation';

/**
 * The Remove dialog's parts read (D-21): `undefined` until it answers, `null` when there is
 * nothing to read (leave). A failed read offers the one allocation. A new `round` reads again
 * (after the parts changed meanwhile, ruling 2026-12-09).
 */
function useSplitParts(href: string | null, round = 0): SplitPartsResult | null | undefined {
  const [answer, setAnswer] = useState<{ key: string; result: SplitPartsResult } | null>(null);
  const key = `${round}:${href}`;
  useEffect(() => {
    if (href === null) return;
    const abort = new AbortController();
    fetch(href, { signal: abort.signal, headers: { Accept: 'application/json' } })
      .then((res) => res.json() as Promise<SplitPartsResult>)
      .then((result) => setAnswer({ key, result }))
      .catch(() => {
        if (!abort.signal.aborted) setAnswer({ key, result: { ok: false } });
      });
    return () => abort.abort();
  }, [href, key]);
  if (href === null) return null;
  return answer?.key === key ? answer.result : undefined;
}

/**
 * «All N parts (X h)» or «Only this part» (schedule-effort-allocations D-21, AC-24): offered for a
 * part whose split still has other parts, each listed with its day and time.
 */
function SplitChoice({
  allocationId,
  parts,
  scope,
  onChange,
}: {
  allocationId: string;
  parts: ReadonlyArray<SplitPartValues>;
  scope: RemoveScope;
  onChange: (scope: RemoveScope) => void;
}) {
  const name = useId();
  const total = parts.reduce((sum, part) => sum + part.estimateMinutes, 0);
  const option = (value: RemoveScope, label: string, children?: React.ReactNode) => (
    <label
      className={cn(
        'flex cursor-pointer items-start gap-2.5 rounded-md border border-border p-3',
        scope === value && 'border-ring bg-accent',
      )}
    >
      <input
        type="radio"
        name={name}
        value={value}
        checked={scope === value}
        onChange={() => onChange(value)}
        className="mt-0.5 size-4 shrink-0 accent-primary"
      />
      <span className="flex min-w-0 flex-col gap-1.5">
        <span className="font-medium">{label}</span>
        {children}
      </span>
    </label>
  );
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="sr-only">What to remove</legend>
      {option(
        'split',
        `All ${parts.length} parts (${estimateText(total)})`,
        <ul aria-label="Parts" className="flex flex-col gap-0.5 text-xs text-muted-foreground">
          {parts.map((part) => (
            <li key={part.allocationId} className="num">
              {spanText(part.span)} · {estimateText(part.estimateMinutes)}
              {part.allocationId === allocationId ? ' (this part)' : ''}
            </li>
          ))}
        </ul>,
      )}
      {option('allocation', 'Only this part')}
    </fieldset>
  );
}

/**
 * Remove an allocation whole, past days included (schedule-effort-allocations AC-05, AC-06). One
 * that ran before today asks to confirm what moves (D-09). Either way it stays in the history.
 * A part of a split whose other parts still exist offers «All N parts», chosen by default, or
 * «Only this part» (D-21, AC-24); the parts are read when the dialog opens. «All N parts» sends
 * the parts listed with their versions; when they changed meanwhile the api refuses, and the
 * dialog reads and shows the current parts to confirm again (ruling 2026-12-09).
 */
function RemoveBody({
  target,
  projects,
  today,
  onDone,
}: {
  target: AllocationTarget;
  projects: ReadonlyArray<FilterOption>;
  today: string;
  onDone: (message: string) => void;
}) {
  const fetcher = useFetcher<AllocationActionResult>();
  const [version, setVersion] = useState(target.allocation.version);
  const terms = allocationTerms(target.allocation, today);
  const closed = closedProject(target, projects);
  const name = allocationName(target.allocation);

  const result = fetcher.state === 'idle' ? fetcher.data : undefined;
  const failure = result && !result.ok ? result : null;
  const submitting = fetcher.state !== 'idle';

  // The parts of its split (D-21): leave is never split. Read again after the api refused the
  // listed parts as changed meanwhile (`round`).
  const [round, setRound] = useState(0);
  const partsAnswer = useSplitParts(
    target.allocation.away ? null : splitPartsHref(ALLOCATION_ACTION, target.allocation.id),
    round,
  );
  const loadingParts = partsAnswer === undefined;
  const parts = partsAnswer?.ok && partsAnswer.parts.length > 1 ? partsAnswer.parts : null;
  const [chosen, setChosen] = useState<RemoveScope>('split');
  const scope: RemoveScope = parts ? chosen : 'allocation';
  // What the last save sent: a conflict on «All N parts» means the parts changed meanwhile.
  const [sentSplit, setSentSplit] = useState(false);
  const partsChanged = failure?.kind === 'conflict' && sentSplit;

  // biome-ignore lint/correctness/useExhaustiveDependencies: run once per answer, not per render
  useEffect(() => {
    if (result?.ok && result.intent === 'remove') {
      onDone(
        result.outcome === 'ended' && result.endsOn
          ? `${name} for ${target.employeeName} ends on ${longDate(result.endsOn)}.`
          : scope === 'split' && parts
            ? `All ${parts.length} parts of ${name} for ${target.employeeName} removed.`
            : `${name} for ${target.employeeName} removed.`,
      );
    }
    // The parts changed meanwhile (ruling 2026-12-09): show the current ones, to confirm again.
    if (result?.ok === false && result.kind === 'conflict' && sentSplit) {
      setVersion(result.version);
      setRound((n) => n + 1);
    }
  }, [result]);

  // «All N parts» carries the parts listed, also when re-sent after the past confirmation.
  const send = (atVersion: number, confirm = false) => {
    const split = scope === 'split' && parts !== null;
    setSentSplit(split);
    fetcher.submit(
      {
        intent: 'remove',
        allocationId: target.allocation.id,
        version: String(atVersion),
        projectName: name,
        ...(split ? { scope: 'split', parts: listedPartsParam(parts) } : {}),
        ...(confirm ? { confirm: 'true' } : {}),
      },
      { method: 'post', action: ALLOCATION_ACTION },
    );
  };

  // Removing time before today pulls the chain back in the past too (D-05, D-09, D-10, AC-06).
  if (failure?.kind === 'confirm-past') {
    return (
      <PastChangeView
        personName={target.employeeName}
        affected={failure.affected}
        confirmLabel="Remove"
        backLabel="Keep it"
        submitting={submitting}
        onBack={() => onDone(`${name} for ${target.employeeName} kept.`)}
        onConfirm={() => send(version, true)}
      />
    );
  }

  if (failure?.kind === 'conflict' && !partsChanged) {
    return (
      <ConflictView
        personName={target.employeeName}
        conflict={failure}
        yours={null}
        title="The allocation changed meanwhile"
        useCurrentLabel="Keep it"
        reapplyLabel="Remove anyway"
        submitting={submitting}
        onUseCurrent={() => onDone(`${name} for ${target.employeeName} kept.`)}
        onReapply={() => {
          setVersion(failure.version);
          send(failure.version);
        }}
      />
    );
  }

  const error =
    failure?.kind === 'error'
      ? failure.error
      : failure?.kind === 'invalid'
        ? (failure.error ?? Object.values(failure.fieldErrors).flat()[0] ?? null)
        : null;
  const since = terms.started
    ? `since ${dayMonth(terms.startsOn)}`
    : `from ${longDate(terms.startsOn)}`;

  return (
    <div
      role="alertdialog"
      aria-label="Remove allocation?"
      aria-describedby={`remove-${target.allocation.id}`}
      className="flex flex-col gap-4"
    >
      <DialogHeader>
        <DialogTitle>Remove allocation?</DialogTitle>
        <DialogDescription>
          {target.employeeName} · {name} · {timeText(terms.startsAtMinute, terms.endsAtMinute)}{' '}
          {since}
        </DialogDescription>
      </DialogHeader>
      {closed ? (
        <Alert variant="destructive">
          <CircleAlertIcon aria-hidden="true" />
          <p>{ALLOCATION_MESSAGE.closed(closed.name)}</p>
        </Alert>
      ) : null}
      {error ? (
        <Alert variant="destructive">
          <CircleAlertIcon aria-hidden="true" />
          <p>{error}</p>
        </Alert>
      ) : null}
      {partsChanged ? (
        <Alert>
          <CircleAlertIcon aria-hidden="true" />
          <p>{ALLOCATION_MESSAGE.partsChanged}</p>
        </Alert>
      ) : null}
      {parts ? (
        <SplitChoice
          allocationId={target.allocation.id}
          parts={parts}
          scope={chosen}
          onChange={setChosen}
        />
      ) : null}
      <div className="flex flex-col gap-1">
        <p id={`remove-${target.allocation.id}`}>
          {scope === 'split' && parts
            ? 'Every part will be deleted, days before today included. If any part or anything that moves lies before today, you’ll confirm what moves.'
            : terms.started
              ? 'The allocation will be deleted, days before today included. You’ll confirm what moves.'
              : 'The allocation will be deleted.'}
        </p>
        <p className="text-xs text-muted-foreground">It stays in the allocation history.</p>
      </div>
      <DialogFooter>
        <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
        <Button
          variant="destructive"
          disabled={submitting || loadingParts || closed !== null}
          onClick={() => send(version)}
        >
          <Trash2Icon aria-hidden="true" />
          {submitting ? 'Removing…' : 'Remove'}
        </Button>
      </DialogFooter>
    </div>
  );
}

export function FieldShell({
  label,
  htmlFor,
  messageId,
  errors,
  hint,
  children,
}: {
  label: string;
  htmlFor: string;
  messageId: string;
  errors?: ReadonlyArray<string>;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <label htmlFor={htmlFor} className="font-medium">
        {label}
      </label>
      {children}
      {errors && errors.length > 0 ? (
        <div id={messageId} role="alert" className="flex flex-col gap-1">
          {errors.map((error) => (
            <p
              key={error}
              className="flex items-start gap-1.5 text-xs font-medium text-destructive"
            >
              <CircleAlertIcon aria-hidden="true" className="mt-px size-3.5 shrink-0" />
              {error}
            </p>
          ))}
        </div>
      ) : hint ? (
        <p id={messageId} className="text-xs text-muted-foreground">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

/** The quarter hours a time input suggests (schedule-daily-view AC-23). */
function QuarterHours({ id, times }: { id: string; times: ReadonlyArray<string> }) {
  return (
    <datalist id={id}>
      {times.map((time) => (
        <option key={time} value={time} />
      ))}
    </datalist>
  );
}

/** A value that can't change here, shown where its control would be. */
function ReadOnlyField({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <span className="font-medium">{label}</span>
      <div className="flex h-9 min-w-0 items-center gap-2 rounded-md border border-input bg-muted/50 px-2.5">
        {children}
      </div>
    </div>
  );
}

export function DateInput({
  id,
  value,
  min,
  readOnly = false,
  onChange,
  ...aria
}: {
  id: string;
  value: string;
  min?: string;
  readOnly?: boolean;
  onChange: (value: string) => void;
  'aria-describedby': string;
  'aria-invalid'?: boolean;
}) {
  const Icon = readOnly ? LockIcon : CalendarIcon;
  return (
    <div className="relative">
      <Icon
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
      />
      <Input
        id={id}
        type="date"
        value={value}
        min={readOnly ? undefined : min}
        readOnly={readOnly}
        onChange={(event) => onChange(event.target.value)}
        className={cn('num pl-8', readOnly && 'bg-muted/50')}
        {...aria}
      />
    </div>
  );
}

/** A project's colour as a small square, or the dashed one for leave. */
export function ProjectSwatch({ projectId }: { projectId: string | undefined }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'size-3 shrink-0 rounded-[2px]',
        projectId ? 'project-block' : 'border border-dashed border-ring bg-muted/50',
      )}
      style={projectId ? projectColorStyle(projectId) : undefined}
    />
  );
}
