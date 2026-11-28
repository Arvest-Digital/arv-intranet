import { data } from 'react-router';
import { foreignOriginResponse, isAllowedOrigin } from '~/shared/lib/origin-check.server';
import { refusalResponse } from '~/shared/lib/refusal.server';
import { getSessionToken } from '~/shared/lib/session.server';
import {
  ALLOCATION_MESSAGE,
  type AllocationActionResult,
  dateErrors,
  type FieldErrors,
  parseTimes,
} from '../allocation';
import { allocationFailure } from '../allocation-action.server';
import { isIsoDate } from '../board';
import { failureText, type GestureTableResult, isGestureKind } from '../gesture';
import { schedulingGateway } from '../scheduling.server';
import type { Route } from './+types/board-actions';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const field = (form: FormData, name: string) => String(form.get(name) ?? '').trim();

const invalid = (fieldErrors: FieldErrors, error?: string) =>
  data<AllocationActionResult>(
    { ok: false, kind: 'invalid', fieldErrors, ...(error ? { error } : {}) },
    { status: 400 },
  );

const tableAnswer = (body: GestureTableResult, status = 200) => Response.json(body, { status });

/**
 * Not a page. With `gesture` set it answers the gesture island's one read at gesture start
 * (schedule-daily-view ADR-0004): the outcome table of `allocationId` for that kind over the day
 * window (`from`, `weeks`), as JSON, or why there is none — the missing permission (AC-18), the
 * allocation gone, or the api's message.
 */
export async function loader({ request, context }: Route.LoaderArgs) {
  const query = new URL(request.url).searchParams;
  const kind = query.get('gesture');
  if (kind === null) throw data('Not found', { status: 404 });
  const allocationId = query.get('allocationId') ?? '';
  const from = query.get('from') ?? '';
  const weeks = Number(query.get('weeks'));
  if (!isGestureKind(kind) || !UUID.test(allocationId) || !isIsoDate(from) || !(weeks >= 1)) {
    return tableAnswer({ ok: false, text: 'Could not work out where the allocation can go.' }, 400);
  }
  const gateway = schedulingGateway(context.cloudflare.env.API, await getSessionToken(request));
  const table = await gateway.getGestureOutcomes(allocationId, { kind, from, weeks });
  if (table.ok) return tableAnswer({ ok: true, table: table.value });
  if (table.status === 401) throw await refusalResponse(table, request);
  const refused = allocationFailure(table, {});
  return tableAnswer(
    { ok: false, text: refused.ok ? table.message : failureText(refused) },
    table.status,
  );
}

/**
 * The board's allocation writes (ADR-0002: edits are route actions): `create` (AC-07), `change`
 * (AC-09b), `remove` (AC-07a) and `leave` (AC-15), each sent first without `confirm`; an
 * overbooking or work-on-leave-days answer is
 * resent with `confirm=true` (AC-10, ADR-0010). Change and remove carry the `version` the
 * allocation was opened at, so a concurrent save is refused (AC-07b). The dates and the daily
 * start and end time (schedule-daily-view AC-23, AC-24) are checked here too, so plain mistakes never reach the api (AC-09).
 */
export async function action({ request, context }: Route.ActionArgs) {
  if (!isAllowedOrigin(request)) throw foreignOriginResponse();
  const form = await request.formData();
  const intent = field(form, 'intent');
  const confirm = form.get('confirm') === 'true';
  const projectName = field(form, 'projectName') || undefined;
  const gateway = schedulingGateway(context.cloudflare.env.API, await getSessionToken(request));

  const refused = async (failed: Parameters<typeof allocationFailure>[0]) => {
    if (failed.status === 401) throw await refusalResponse(failed, request);
    return data<AllocationActionResult>(allocationFailure(failed, { projectName }), {
      status: failed.status,
    });
  };

  if (intent === 'create') {
    const employeeId = field(form, 'employeeId');
    const projectId = field(form, 'projectId');
    const startsOn = field(form, 'startsOn');
    const endsOn = field(form, 'endsOn');
    const time = parseTimes(field(form, 'startsAt'), field(form, 'endsAt'));
    const fieldErrors: FieldErrors = {
      ...(UUID.test(employeeId) ? {} : { employeeId: [ALLOCATION_MESSAGE.employee] }),
      ...(UUID.test(projectId) ? {} : { projectId: [ALLOCATION_MESSAGE.project] }),
      ...dateErrors(startsOn, endsOn),
      ...(time.ok ? {} : { time: time.errors }),
    };
    if (Object.keys(fieldErrors).length > 0 || !time.ok) return invalid(fieldErrors);
    const result = await gateway.createAllocation({
      employeeId,
      projectId,
      startsOn,
      endsOn,
      startsAtMinute: time.startsAtMinute,
      endsAtMinute: time.endsAtMinute,
      ...(confirm ? { confirm: true } : {}),
    });
    if (result.ok) {
      return {
        ok: true,
        intent: 'create',
        allocationId: result.value.id,
      } satisfies AllocationActionResult;
    }
    return refused(result);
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
    const result = await gateway.bookLeave({
      employeeId,
      projectId,
      startsOn,
      endsOn,
      ...(confirm ? { confirm: true } : {}),
    });
    if (result.ok) {
      return {
        ok: true,
        intent: 'leave',
        allocationId: result.value.id,
      } satisfies AllocationActionResult;
    }
    return refused(result);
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
    // The start goes only when it may still change: a started allocation keeps its start (AC-09b).
    const startsOn = form.has('startsOn') ? field(form, 'startsOn') : null;
    const endsOn = field(form, 'endsOn');
    const time = parseTimes(field(form, 'startsAt'), field(form, 'endsAt'));
    const fieldErrors: FieldErrors = {
      ...(startsOn === null
        ? isIsoDate(endsOn)
          ? {}
          : { endsOn: [ALLOCATION_MESSAGE.date] }
        : dateErrors(startsOn, endsOn)),
      ...(time.ok ? {} : { time: time.errors }),
    };
    if (Object.keys(fieldErrors).length > 0 || !time.ok) return invalid(fieldErrors);
    const result = await gateway.changeAllocation(allocationId, {
      version,
      ...(startsOn === null ? {} : { startsOn }),
      endsOn,
      startsAtMinute: time.startsAtMinute,
      endsAtMinute: time.endsAtMinute,
      ...(confirm ? { confirm: true } : {}),
    });
    if (result.ok) {
      return {
        ok: true,
        intent: 'change',
        allocationId: result.value.id,
      } satisfies AllocationActionResult;
    }
    return refused(result);
  }

  if (intent === 'gesture') {
    // A drop (schedule-daily-view critical flow 3, flow 9): the ordinary change with the table's
    // version and the position's dates. An end edge sends only the end, so a started allocation
    // keeps its start and the change applies from today (AC-14, AC-19).
    const kind = field(form, 'kind');
    const startsOn = field(form, 'startsOn');
    const endsOn = field(form, 'endsOn');
    const endOnly = kind === 'end-edge';
    const fieldErrors: FieldErrors = endOnly
      ? isIsoDate(endsOn)
        ? {}
        : { endsOn: [ALLOCATION_MESSAGE.date] }
      : dateErrors(startsOn, endsOn);
    if (!isGestureKind(kind)) {
      return invalid(fieldErrors, 'Unknown gesture');
    }
    if (Object.keys(fieldErrors).length > 0) return invalid(fieldErrors);
    const result = await gateway.changeAllocation(allocationId, {
      version,
      ...(endOnly ? {} : { startsOn }),
      endsOn,
      ...(confirm ? { confirm: true } : {}),
    });
    if (result.ok) {
      return {
        ok: true,
        intent: 'change',
        allocationId: result.value.id,
      } satisfies AllocationActionResult;
    }
    return refused(result);
  }

  if (intent === 'remove') {
    const result = await gateway.removeAllocation(allocationId, version);
    if (result.ok) {
      return {
        ok: true,
        intent: 'remove',
        outcome: result.value.outcome,
        endsOn: result.value.endsOn,
      } satisfies AllocationActionResult;
    }
    return refused(result);
  }

  return data<AllocationActionResult>(
    { ok: false, kind: 'error', error: 'Unknown action' },
    { status: 400 },
  );
}
