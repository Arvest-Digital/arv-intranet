import {
  type AllocationSaveResult,
  type AllocationTermsChange,
  ListedSplitParts,
} from '@arv/contracts/scheduling';
import { Option, Schema } from 'effect';
import { data } from 'react-router';
import { foreignOriginResponse, isAllowedOrigin } from '~/shared/lib/origin-check.server';
import { refusalResponse } from '~/shared/lib/refusal.server';
import { getSessionToken } from '~/shared/lib/session.server';
import {
  ALLOCATION_MESSAGE,
  type AllocationActionResult,
  dateErrors,
  type FieldErrors,
  type LayoutPreviewResult,
  moveValues,
  parseClock,
  type SavedWork,
  type SplitPartsResult,
  type TimeLogResult,
  workTerms,
} from '../allocation';
import { allocationFailure } from '../allocation-action.server';
import { isIsoDate } from '../board';
import { failureText, type GestureTableResult, isGestureKind, isGestureScale } from '../gesture';
import { schedulingGateway } from '../scheduling.server';
import type { Route } from './+types/board-actions';

const decodeListedParts = Schema.decodeUnknownOption(ListedSplitParts);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const field = (form: FormData, name: string) => String(form.get(name) ?? '').trim();

const invalid = (fieldErrors: FieldErrors, error?: string) =>
  data<AllocationActionResult>(
    { ok: false, kind: 'invalid', fieldErrors, ...(error ? { error } : {}) },
    { status: 400 },
  );

const tableAnswer = (body: GestureTableResult, status = 200) => Response.json(body, { status });

/** The form's start, estimate and title as typed (schedule-effort-allocations D-01). */
const workInput = (form: FormData) => ({
  startsOn: field(form, 'startsOn'),
  startsAt: field(form, 'startsAt'),
  estimate: field(form, 'estimate'),
  title: String(form.get('title') ?? ''),
  // «Any time (outside working hours)» (overtime D-01); not sent, a change keeps the mode.
  ...(form.has('byClock') ? { byClock: form.get('byClock') === 'true' } : {}),
});

/**
 * What a work save answers the form: the computed end and every allocation it moved (D-02, D-04).
 * A booking over midnight or several days is one allocation (planner-tracker D-01): its end and
 * estimate are the booking's own.
 */
const savedWork = ({ allocation, shifted }: AllocationSaveResult): SavedWork | undefined =>
  allocation.away
    ? undefined
    : {
        span: {
          startsOn: allocation.startsAt.date,
          startsAtMinute: allocation.startsAt.minute,
          endsOn: allocation.endsAt.date,
          endsAtMinute: allocation.endsAt.minute,
        },
        estimateMinutes: allocation.estimateMinutes,
        title: allocation.title,
        shifted: shifted.map(moveValues),
      };

/**
 * Not a page. With `gesture` set it answers the gesture layer's one read at gesture start
 * (schedule-effort-allocations ADR-0003): the outcome table of `allocationId` for that kind
 * (`move`, `end`, or `detach` of the day `date`) at the view's `scale` over its window (`from`,
 * `weeks`), as JSON, or why there is none — the missing permission, the allocation gone, or the
 * api's message.
 */
export async function loader({ request, context }: Route.LoaderArgs) {
  const query = new URL(request.url).searchParams;
  if (query.get('time') === 'log') return timeLog(query, request, context);
  if (query.get('preview') === 'layout') return layoutPreview(query, request, context);
  if (query.get('parts') === 'split') return splitParts(query, request, context);
  const kind = query.get('gesture');
  if (kind === null) throw data('Not found', { status: 404 });
  const scale = query.get('scale') ?? '';
  const allocationId = query.get('allocationId') ?? '';
  const from = query.get('from') ?? '';
  const weeks = Number(query.get('weeks'));
  // A detach names its day (planner-tracker D-03).
  const date = query.get('date');
  if (
    !isGestureKind(kind) ||
    (kind === 'detach' && (date === null || !isIsoDate(date))) ||
    !isGestureScale(scale) ||
    !UUID.test(allocationId) ||
    !isIsoDate(from) ||
    !Number.isInteger(weeks) ||
    weeks < 1
  ) {
    return tableAnswer({ ok: false, text: 'Could not work out where the allocation can go.' }, 400);
  }
  const gateway = schedulingGateway(context.cloudflare.env.API, await getSessionToken(request));
  const table = await gateway.getGestureOutcomes(allocationId, {
    kind,
    scale,
    from,
    weeks,
    ...(kind === 'detach' && date !== null ? { date } : {}),
  });
  if (table.ok) return tableAnswer({ ok: true, table: table.value });
  if (table.status === 401) throw await refusalResponse(table, request);
  const refused = allocationFailure(table, {});
  return tableAnswer(
    { ok: false, text: refused.ok ? table.message : failureText(refused) },
    table.status,
  );
}

const previewAnswer = (body: LayoutPreviewResult) => Response.json(body);

/** With `time=log`: the allocation's logged time for the time dialog (planner-tracker D-09). */
async function timeLog(
  query: URLSearchParams,
  request: Request,
  context: Route.LoaderArgs['context'],
) {
  const allocationId = query.get('allocationId') ?? '';
  const answer = (body: TimeLogResult) => Response.json(body);
  if (!UUID.test(allocationId)) return answer({ ok: false, text: ALLOCATION_MESSAGE.gone });
  const gateway = schedulingGateway(context.cloudflare.env.API, await getSessionToken(request));
  const result = await gateway.getTimeLog(allocationId);
  if (result.ok) return answer({ ok: true, log: result.value });
  if (result.status === 401) throw await refusalResponse(result, request);
  return answer({ ok: false, text: result.message });
}

const TIME_INTENTS = new Set([
  'timer-start',
  'timer-stop',
  'log-until-now',
  'log-time',
  'time-change',
  'time-remove',
]);

/** «2026-11-17» + «14:30» → an instant; null when either does not read (24:00 ends a day). */
const instantOf = (date: string, time: string) => {
  const minute = parseClock(time);
  return isIsoDate(date) && minute !== null && minute <= 1440 ? { date, minute } : null;
};

/**
 * One logged time write (planner-tracker D-09) from its form fields; null when a field does not
 * read. The api checks the rules (end after start, nothing in the future, no shared time).
 */
async function timeWrite(
  gateway: ReturnType<typeof schedulingGateway>,
  intent: string,
  form: FormData,
) {
  const allocationId = field(form, 'allocationId');
  const timeEntryId = field(form, 'timeEntryId');
  const version = Number(field(form, 'version'));
  const start = instantOf(field(form, 'startsOn'), field(form, 'startsAt'));
  const endsOn = field(form, 'endsOn');
  const end = endsOn === '' ? null : instantOf(endsOn, field(form, 'endsAt'));
  switch (intent) {
    case 'timer-start':
      return UUID.test(allocationId) ? gateway.startTimer(allocationId) : null;
    case 'timer-stop':
      return UUID.test(allocationId) ? gateway.stopTimer(allocationId) : null;
    case 'log-until-now': {
      const minutes = Number(field(form, 'minutes'));
      return UUID.test(allocationId) && Number.isInteger(minutes) && minutes > 0
        ? gateway.logTimeUntilNow(allocationId, minutes)
        : null;
    }
    case 'log-time':
      return UUID.test(allocationId) && start !== null && end !== null
        ? gateway.logTime(allocationId, { startsAt: start, endsAt: end })
        : null;
    case 'time-change':
      return UUID.test(timeEntryId) &&
        Number.isInteger(version) &&
        start !== null &&
        (endsOn === '' || end !== null)
        ? gateway.changeTimeEntry(timeEntryId, { version, startsAt: start, endsAt: end })
        : null;
    case 'time-remove':
      return UUID.test(timeEntryId) && Number.isInteger(version)
        ? gateway.removeTimeEntry(timeEntryId, version)
        : null;
    default:
      return null;
  }
}

/**
 * With `parts=split`: the Remove dialog's parts of the split `allocationId` belongs to
 * (schedule-effort-allocations D-21, AC-24). Anything the api refuses answers `ok: false`: the
 * dialog then offers the one allocation, and the removal explains; a lost session is refused as
 * everywhere.
 */
async function splitParts(
  query: URLSearchParams,
  request: Request,
  context: Route.LoaderArgs['context'],
) {
  const allocationId = query.get('allocationId') ?? '';
  const answer = (body: SplitPartsResult) => Response.json(body);
  if (!UUID.test(allocationId)) return answer({ ok: false });
  const gateway = schedulingGateway(context.cloudflare.env.API, await getSessionToken(request));
  const result = await gateway.listSplitParts(allocationId);
  if (result.ok) {
    return answer({
      ok: true,
      parts: result.value.parts.map((part) => ({
        allocationId: part.allocationId,
        version: part.version,
        span: {
          startsOn: part.startsAt.date,
          startsAtMinute: part.startsAt.minute,
          endsOn: part.endsAt.date,
          endsAtMinute: part.endsAt.minute,
        },
        estimateMinutes: part.estimateMinutes,
      })),
    });
  }
  if (result.status === 401) throw await refusalResponse(result, request);
  return answer({ ok: false });
}

/**
 * With `preview=layout`: the allocation form's computed end before saving (schedule-effort-
 * allocations AC-01; open question 13) for a new allocation (`employeeId`, `projectId`) or a change
 * (`allocationId`), from the form's start and estimate. Anything the api refuses answers `ok:
 * false` (the form shows no end; the save explains); a lost session is refused as everywhere.
 */
async function layoutPreview(
  query: URLSearchParams,
  request: Request,
  context: Route.LoaderArgs['context'],
) {
  const get = (name: string) => query.get(name) ?? '';
  const startsOn = get('startsOn');
  const startsAtMinute = Number(get('startsAtMinute'));
  const estimateMinutes = Number(get('estimateMinutes'));
  const allocationId = get('allocationId');
  const employeeId = get('employeeId');
  const projectId = get('projectId');
  const byClock = get('byClock');
  const who = UUID.test(allocationId)
    ? { allocationId }
    : UUID.test(employeeId) && UUID.test(projectId)
      ? { employeeId, projectId }
      : null;
  if (
    who === null ||
    !isIsoDate(startsOn) ||
    !Number.isInteger(startsAtMinute) ||
    !Number.isInteger(estimateMinutes) ||
    estimateMinutes <= 0
  ) {
    return previewAnswer({ ok: false });
  }
  const gateway = schedulingGateway(context.cloudflare.env.API, await getSessionToken(request));
  const answer = await gateway.getLayoutPreview({
    startsOn,
    startsAtMinute,
    estimateMinutes,
    ...(byClock === 'true' || byClock === 'false' ? { byClock: byClock === 'true' } : {}),
    ...who,
  });
  if (answer.ok) {
    return previewAnswer({
      ok: true,
      endsOn: answer.value.endsAt.date,
      endsAtMinute: answer.value.endsAt.minute,
      shifted: answer.value.shifted.map(moveValues),
      touchesPast: answer.value.touchesPast,
      byClock: answer.value.byClock === true,
    });
  }
  if (answer.status === 401) throw await refusalResponse(answer, request);
  return previewAnswer({ ok: false });
}

/**
 * The board's allocation writes (ADR-0002: edits are route actions): `create` (AC-07), `change`,
 * `remove` (AC-07a) and `leave` (AC-15), each sent first without `confirm`; a past-change answer
 * (schedule-effort-allocations AC-06) is resent with `confirm=true`, sent as `confirmPast`. Change
 * and remove carry the `version` the allocation was opened at, so a concurrent save is refused
 * (AC-07b, AC-17). Work is a start date and time, an estimate and an optional title
 * (schedule-effort-allocations D-01), checked here too, so plain mistakes never reach the api
 * (AC-09); a work save answers its computed end and what moved (D-02, D-04).
 */
export async function action({ request, context }: Route.ActionArgs) {
  if (!isAllowedOrigin(request)) throw foreignOriginResponse();
  const form = await request.formData();
  const intent = field(form, 'intent');
  const confirm = form.get('confirm') === 'true';
  const projectName = field(form, 'projectName') || undefined;
  const gateway = schedulingGateway(context.cloudflare.env.API, await getSessionToken(request));

  const refused = async (failed: Parameters<typeof allocationFailure>[0], work = false) => {
    if (failed.status === 401) throw await refusalResponse(failed, request);
    return data<AllocationActionResult>(allocationFailure(failed, { projectName, work }), {
      status: failed.status,
    });
  };

  if (intent === 'create') {
    const employeeId = field(form, 'employeeId');
    const projectId = field(form, 'projectId');
    const checked = workTerms(workInput(form));
    const fieldErrors: FieldErrors = {
      ...(UUID.test(employeeId) ? {} : { employeeId: [ALLOCATION_MESSAGE.employee] }),
      ...(UUID.test(projectId) ? {} : { projectId: [ALLOCATION_MESSAGE.project] }),
      ...(checked.ok ? {} : checked.errors),
    };
    if (Object.keys(fieldErrors).length > 0 || !checked.ok) return invalid(fieldErrors);
    const { title, byClock, ...terms } = checked.terms;
    const result = await gateway.createAllocation({
      employeeId,
      projectId,
      ...terms,
      // Sent as the form says: unticked is ordinary work, since the api books by the clock when
      // it is left out (overtime D-07).
      ...(byClock === undefined ? {} : { byClock }),
      ...(title === null ? {} : { title }),
      ...(confirm ? { confirmPast: true } : {}),
    });
    if (result.ok) {
      const saved = savedWork(result.value);
      return {
        ok: true,
        intent: 'create',
        allocationId: result.value.allocation.id,
        ...(saved ? { saved } : {}),
      } satisfies AllocationActionResult;
    }
    return refused(result, true);
  }

  if (intent === 'leave') {
    const employeeId = field(form, 'employeeId');
    const projectId = field(form, 'projectId');
    const startsOn = field(form, 'startsOn');
    const endsOn = field(form, 'endsOn');
    const fieldErrors: FieldErrors = {
      ...(UUID.test(employeeId) ? {} : { employeeId: [ALLOCATION_MESSAGE.employee] }),
      ...(UUID.test(projectId) ? {} : { projectId: [ALLOCATION_MESSAGE.leaveType] }),
      ...dateErrors(startsOn, endsOn),
    };
    if (Object.keys(fieldErrors).length > 0) return invalid(fieldErrors);
    // Leave on days before today is confirmed like work (ADR-0003 «Drop», 2026-11-28).
    const result = await gateway.bookLeave({
      employeeId,
      projectId,
      startsOn,
      endsOn,
      ...(confirm ? { confirmPast: true } : {}),
    });
    if (result.ok) {
      return {
        ok: true,
        intent: 'leave',
        allocationId: result.value.allocation.id,
      } satisfies AllocationActionResult;
    }
    return refused(result);
  }

  // Logged time (planner-tracker D-09): each answers the allocation's time log.
  if (TIME_INTENTS.has(intent)) {
    const result = await timeWrite(gateway, intent, form);
    if (result === null) {
      return data<AllocationActionResult>(
        { ok: false, kind: 'error', error: 'The time could not be read: check the start and end' },
        { status: 400 },
      );
    }
    if (result.ok)
      return { ok: true, intent: 'time', log: result.value } satisfies AllocationActionResult;
    if (result.status === 401) throw await refusalResponse(result, request);
    return data<AllocationActionResult>(
      { ok: false, kind: 'error', error: result.message },
      { status: result.status },
    );
  }

  const allocationId = field(form, 'allocationId');
  const version = Number(field(form, 'version'));
  if (!UUID.test(allocationId) || !Number.isInteger(version) || version < 1) {
    return data<AllocationActionResult>(
      { ok: false, kind: 'error', error: ALLOCATION_MESSAGE.gone },
      { status: 400 },
    );
  }

  if (intent === 'change') {
    // Work by start, estimate and title; a blank title clears it (D-01, D-18). The past may change
    // too, once confirmed (D-09).
    const checked = workTerms(workInput(form));
    if (!checked.ok) return invalid(checked.errors);
    const result = await gateway.changeAllocation(allocationId, {
      version,
      ...checked.terms,
      ...(confirm ? { confirmPast: true } : {}),
    });
    if (result.ok) {
      const saved = savedWork(result.value);
      return {
        ok: true,
        intent: 'change',
        allocationId: result.value.allocation.id,
        ...(saved ? { saved } : {}),
      } satisfies AllocationActionResult;
    }
    return refused(result, true);
  }

  if (intent === 'link') {
    // «Unlink» / «Follow previous» (planner-tracker D-05): `follows` alone with the version, so
    // the start, estimate and title stay; the queue then pulls a follower to the previous end.
    const follows = field(form, 'follows');
    if (follows !== 'true' && follows !== 'false') return invalid({}, 'Unknown link');
    const result = await gateway.changeAllocation(allocationId, {
      version,
      follows: follows === 'true',
      ...(confirm ? { confirmPast: true } : {}),
    });
    if (result.ok) {
      const saved = savedWork(result.value);
      return {
        ok: true,
        intent: 'change',
        allocationId: result.value.allocation.id,
        ...(saved ? { saved } : {}),
      } satisfies AllocationActionResult;
    }
    return refused(result, true);
  }

  if (intent === 'gesture') {
    // A drop (schedule-effort-allocations ADR-0003 «Drop»): the ordinary change with the version
    // the bar showed (AC-17). Work: a move sends the new start (the estimate is kept), an end the
    // new estimate (D-14). Leave: whole days — a move both, an end the last one (D-11). A drop
    // that touches days before today answers the past-change confirmation (AC-06), leave too.
    const kind = field(form, 'kind');
    if (!isGestureKind(kind)) return invalid({}, 'Unknown gesture');
    const startsOn = field(form, 'startsOn');
    const endsOn = field(form, 'endsOn');
    let change: Omit<AllocationTermsChange, 'version' | 'confirmPast'>;
    if (form.get('leave') === 'true') {
      if (kind === 'detach') return invalid({}, 'Leave has no day to detach');
      const fieldErrors: FieldErrors =
        kind === 'move'
          ? dateErrors(startsOn, endsOn)
          : isIsoDate(endsOn)
            ? {}
            : { endsOn: [ALLOCATION_MESSAGE.date] };
      if (Object.keys(fieldErrors).length > 0) return invalid(fieldErrors);
      change = kind === 'move' ? { startsOn, endsOn } : { endsOn };
    } else if (kind === 'move' || kind === 'detach') {
      // A detach sends its day and the new start of that day's part (planner-tracker D-03).
      const detachDay = field(form, 'detachDay');
      if (kind === 'detach' && !isIsoDate(detachDay)) return invalid({}, 'Unknown day to detach');
      const minute = Number(field(form, 'startsAtMinute'));
      const fieldErrors: FieldErrors = {
        ...(isIsoDate(startsOn) ? {} : { startsOn: [ALLOCATION_MESSAGE.date] }),
        ...(Number.isInteger(minute) && minute >= 0 && minute < 1440
          ? {}
          : { time: [ALLOCATION_MESSAGE.startTime] }),
      };
      if (Object.keys(fieldErrors).length > 0) return invalid(fieldErrors);
      change =
        kind === 'detach'
          ? { detachDay, startsOn, startsAtMinute: minute }
          : {
              startsOn,
              startsAtMinute: minute,
              // Dropped outside the working window: turns by the clock (planner-tracker D-07).
              ...(form.get('byClock') === 'true' ? { byClock: true } : {}),
            };
    } else {
      const estimate = Number(field(form, 'estimateMinutes'));
      if (!Number.isInteger(estimate) || estimate <= 0) {
        return invalid({ estimate: [ALLOCATION_MESSAGE.estimatePositive] });
      }
      change = { estimateMinutes: estimate };
    }
    const result = await gateway.changeAllocation(allocationId, {
      version,
      ...change,
      ...(confirm ? { confirmPast: true } : {}),
    });
    if (result.ok) {
      return {
        ok: true,
        intent: 'change',
        allocationId: result.value.allocation.id,
      } satisfies AllocationActionResult;
    }
    return refused(result, form.get('leave') !== 'true');
  }

  if (intent === 'remove') {
    // «All N parts» (D-21, AC-24), with the parts the dialog listed and their versions (ruling
    // 2026-12-09), or the one allocation.
    const parts =
      form.get('scope') === 'split'
        ? decodeListedParts(String(form.get('parts') ?? ''))
        : Option.some(undefined);
    if (Option.isNone(parts)) {
      return data<AllocationActionResult>(
        { ok: false, kind: 'error', error: 'The parts to remove are missing' },
        { status: 400 },
      );
    }
    const result = await gateway.removeAllocation(allocationId, version, confirm, parts.value);
    if (result.ok) {
      // A removal deletes the whole allocation now (schedule-effort-allocations D-09).
      return {
        ok: true,
        intent: 'remove',
        outcome: 'deleted',
        endsOn: null,
      } satisfies AllocationActionResult;
    }
    return refused(result);
  }

  return data<AllocationActionResult>(
    { ok: false, kind: 'error', error: 'Unknown action' },
    { status: 400 },
  );
}
