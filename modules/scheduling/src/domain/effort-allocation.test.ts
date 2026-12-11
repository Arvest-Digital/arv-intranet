import { EmployeeId, ProjectId } from '@arv/kernel';
import { Either, Option } from 'effect';
import { describe, expect, it } from 'vitest';
import { AllocationId } from './allocation';
import type { EmploymentTerms, IsoDate } from './capacity';
import {
  type AllocationWrite,
  bookLeave,
  changeLeave,
  changeWorkAllocation,
  createWorkAllocation,
  LeaveAllocation,
  type LeaveContext,
  type QueueContext,
  type QueueUpdate,
  recalculateQueue,
  removeLeave,
  removeWorkAllocation,
  TITLE_MAX_LENGTH,
  trimAt,
  WorkAllocation,
} from './effort-allocation';
import {
  AllocationRulesBroken,
  AllocationTermsRulesBroken,
  AllocationVersionConflict,
  ProjectClosed,
} from './errors';
import { type DayPiece, layoutPastLimits } from './layout';
import type { WorkCalendar } from './work-calendar';

// ─── Fixtures ────────────────────────────────────────────────────────────────────────────────

const LAST_MONTH_MON = '2026-10-12';
const LAST_MONTH_TUE = '2026-10-13';
const MON = '2026-11-16'; // today
const TUE = '2026-11-17';
const WED = '2026-11-18';
const THU = '2026-11-19';
const FRI = '2026-11-20';

const uuid = (n: number) => `01933b8e-0000-7000-8000-${String(n).padStart(12, '0')}`;
const aid = (n: number) => AllocationId.make(uuid(n));
const employeeId = EmployeeId.make(uuid(301));
const projectA = ProjectId.make(uuid(501));
const projectB = ProjectId.make(uuid(502));
const projectX = ProjectId.make(uuid(503));
const closedProject = ProjectId.make(uuid(504));
const leaveProject = ProjectId.make(uuid(505));

const minute = (hhmm: string): number => {
  const [h, m] = hhmm.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};
const H = 60;
const piece = (date: string, from: string, to: string): DayPiece => ({
  date,
  startsAtMinute: minute(from),
  endsAtMinute: minute(to),
});

const fullTime: EmploymentTerms = {
  contractMinutes: 40 * H,
  workingDays: [1, 2, 3, 4, 5],
  employmentStart: '2020-01-01',
  employmentEnd: null,
};

const calendar = (overrides: Partial<WorkCalendar> = {}): WorkCalendar => ({
  terms: fullTime,
  holidays: new Set(),
  leaveDays: new Set(),
  workingDayStartMinute: 9 * H,
  // No reserve: these cases pin the mechanics on a window of exactly the capacity (09:00–17:00);
  // the reserve-hour window (working-day-lunch ADR-0001) is covered in work-calendar and layout.
  reserveMinutes: 0,
  ...overrides,
});

/** A stored work allocation laid out from its start over `cal`, as a save would have stored it. */
const work = (
  n: number,
  projectId: ProjectId,
  startsOn: IsoDate,
  startsAt: string,
  estimateHours: number,
  options: { version?: number; title?: string | null; cal?: WorkCalendar } = {},
) =>
  new WorkAllocation({
    id: aid(n),
    employeeId,
    projectId,
    version: options.version ?? 1,
    startsOn,
    startsAtMinute: minute(startsAt),
    estimateMinutes: estimateHours * H,
    title: options.title === undefined ? `title ${n}` : options.title,
    pieces: layoutPastLimits(
      { date: startsOn, minute: minute(startsAt) },
      estimateHours * H,
      options.cal ?? calendar(),
    ).pieces.map((p) => ({
      date: p.date,
      startsAtMinute: p.startsAtMinute,
      endsAtMinute: p.endsAtMinute,
    })),
  });

const context = (overrides: Partial<Omit<QueueContext, 'newId'>> = {}): QueueContext => {
  let n = 900;
  return {
    today: MON,
    employeeId,
    calendar: calendar(),
    projectCloseDates: new Map(),
    newId: () => {
      n += 1;
      return aid(n);
    },
    ...overrides,
  };
};

const right = <A, E>(either: Either.Either<A, E>): A =>
  Either.getOrThrowWith(either, (e) => new Error(`expected Right, got ${JSON.stringify(e)}`));
const left = <A, E>(either: Either.Either<A, E>): E =>
  Either.match(either, {
    onLeft: (e) => e,
    onRight: (a) => {
      throw new Error(`expected Left, got ${JSON.stringify(a)}`);
    },
  });

const plain = (pieces: ReadonlyArray<DayPiece>) =>
  pieces.map((p) => ({
    date: p.date,
    startsAtMinute: p.startsAtMinute,
    endsAtMinute: p.endsAtMinute,
  }));

/** Writes as compact rows: id, history kind, estimate in hours, pieces. */
const summary = (update: QueueUpdate) =>
  update.writes.map((w) => ({
    id: w.allocationId,
    kind: w.history.changeKind,
    estimate: w.after?.kind === 'work' ? w.after.estimateMinutes / H : null,
    pieces: w.after?.kind === 'work' ? plain(w.after.pieces) : null,
  }));

const writeOf = (update: QueueUpdate, id: string): AllocationWrite => {
  const found = update.writes.find((w) => w.allocationId === id);
  if (found === undefined) throw new Error(`no write for ${id}`);
  return found;
};

const terms = (overrides: Partial<Parameters<typeof createWorkAllocation>[1]> = {}) => ({
  projectId: projectX,
  isLeaveProject: false,
  startsOn: MON,
  startsAtMinute: 10 * H,
  estimateMinutes: 20 * H,
  title: 'Checkout redesign' as string | null,
  ...overrides,
});

// ─── create ──────────────────────────────────────────────────────────────────────────────────

describe('createWorkAllocation (AC-01, AC-03, AC-04)', () => {
  it('AC-01: Mon 10:00 + 20 h over 09:00–17:00 is laid out Mon 10–17, Tue 09–17, Wed 09–14, one allocation per day (D-22)', () => {
    const update = right(createWorkAllocation([], terms(), context()));
    expect(summary(update)).toEqual([
      { id: aid(901), kind: 'created', estimate: 7, pieces: [piece(MON, '10:00', '17:00')] },
      { id: aid(902), kind: 'created', estimate: 8, pieces: [piece(TUE, '09:00', '17:00')] },
      { id: aid(903), kind: 'created', estimate: 5, pieces: [piece(WED, '09:00', '14:00')] },
    ]);
    // The later days are parts of a split of the new allocation, with its project and title.
    for (const id of [aid(902), aid(903)]) {
      expect(writeOf(update, id).history.splitOf).toBe(aid(901));
      expect(writeOf(update, id).after).toMatchObject({
        splitRoot: aid(901),
        projectId: projectX,
        title: 'Checkout redesign',
      });
    }
    const created = update.allocation as WorkAllocation;
    expect(created).toMatchObject({
      id: aid(901),
      employeeId,
      projectId: projectX,
      version: 1,
      startsOn: MON,
      startsAtMinute: 10 * H,
      estimateMinutes: 7 * H,
      title: 'Checkout redesign',
    });
    const write = writeOf(update, aid(901));
    expect(write.before).toBeNull();
    expect(write.history.before).toBeNull();
    expect(write.history.after).toMatchObject({ kind: 'work', estimateMinutes: 7 * H });
    expect(write.touchesPast).toBe(false);
    expect(update.touchesPast).toBe(false);
  });

  it('AC-03: a start inside A splits it: A `split`, X `created`, A2 `created` via split with A’s project and title', () => {
    const a = work(1, projectA, MON, '09:00', 20, { version: 3 });
    const update = right(
      createWorkAllocation(
        [a],
        terms({ startsOn: TUE, startsAtMinute: 9 * H, estimateMinutes: 8 * H }),
        context(),
      ),
    );
    // The operation's own allocation comes first, then the rest in queue order.
    expect(summary(update)).toEqual([
      { id: aid(901), kind: 'created', estimate: 8, pieces: [piece(TUE, '09:00', '17:00')] },
      { id: aid(1), kind: 'split', estimate: 8, pieces: [piece(MON, '09:00', '17:00')] },
      // A2 is cut into one allocation per day (D-22), both split off A.
      { id: aid(902), kind: 'created', estimate: 8, pieces: [piece(WED, '09:00', '17:00')] },
      { id: aid(903), kind: 'created', estimate: 4, pieces: [piece(THU, '09:00', '13:00')] },
    ]);
    expect(writeOf(update, aid(903)).history.splitOf).toBe(aid(1));
    const a1 = writeOf(update, aid(1));
    expect(a1.after).toMatchObject({ version: 4, title: 'title 1' });
    expect(a1.before).toBe(a);
    const a2 = writeOf(update, aid(902));
    expect(a2.history.splitOf).toBe(aid(1));
    expect(a2.after).toMatchObject({ projectId: projectA, title: 'title 1', version: 1 });
    expect(a2.before).toBeNull();
  });

  it('AC-04: a create at the head of a contiguous chain pushes it, each neighbour `shifted`', () => {
    const a = work(1, projectA, MON, '09:00', 8);
    const b = work(2, projectB, TUE, '09:00', 8);
    const c = work(3, projectB, FRI, '09:00', 4); // after a gap Wed–Thu: stays put
    const update = right(
      createWorkAllocation(
        [a, b, c],
        terms({ startsAtMinute: 9 * H, estimateMinutes: 8 * H }),
        context(),
      ),
    );
    expect(summary(update)).toEqual([
      { id: aid(901), kind: 'created', estimate: 8, pieces: [piece(MON, '09:00', '17:00')] },
      { id: aid(1), kind: 'shifted', estimate: 8, pieces: [piece(TUE, '09:00', '17:00')] },
      { id: aid(2), kind: 'shifted', estimate: 8, pieces: [piece(WED, '09:00', '17:00')] },
    ]);
    expect(writeOf(update, aid(1)).history.before).toMatchObject({ startsOn: MON });
  });

  it('AC-16: the title is optional, and split parts keep it', () => {
    const update = right(createWorkAllocation([], terms({ title: null }), context()));
    expect((update.allocation as WorkAllocation).title).toBeNull();
  });

  it('AC-06: a create starting last month is allowed and flagged touchesPast', () => {
    const update = right(
      createWorkAllocation(
        [],
        terms({ startsOn: LAST_MONTH_MON, estimateMinutes: 4 * H }),
        context(),
      ),
    );
    expect(update.touchesPast).toBe(true);
    expect(writeOf(update, aid(901)).touchesPast).toBe(true);
  });

  it('refuses a start or estimate off the 15-minute grid, a non-positive estimate and a bad title, listing every rule', () => {
    const error = left(
      createWorkAllocation(
        [],
        terms({
          startsAtMinute: 10 * H + 7,
          estimateMinutes: 50,
          title: 'x'.repeat(TITLE_MAX_LENGTH + 1),
        }),
        context(),
      ),
    );
    expect(error).toBeInstanceOf(AllocationTermsRulesBroken);
    expect((error as AllocationTermsRulesBroken).rules).toEqual([
      'start_off_quarter_hour',
      'estimate_off_quarter_hour',
      'title_too_long',
    ]);
    const zero = left(
      createWorkAllocation([], terms({ estimateMinutes: 0, title: '   ' }), context()),
    );
    expect((zero as AllocationTermsRulesBroken).rules).toEqual([
      'estimate_not_positive',
      'title_blank',
    ]);
    const past24 = left(createWorkAllocation([], terms({ startsAtMinute: 1440 }), context()));
    expect((past24 as AllocationTermsRulesBroken).rules).toEqual(['start_off_quarter_hour']);
  });

  it('AC-16: a title of exactly 200 characters is accepted', () => {
    const update = right(
      createWorkAllocation([], terms({ title: 'x'.repeat(TITLE_MAX_LENGTH) }), context()),
    );
    expect((update.allocation as WorkAllocation).title).toHaveLength(200);
  });

  it('keeps the period rules for the edited allocation: employment period and project open at the start', () => {
    const employed = calendar({
      terms: { ...fullTime, employmentStart: '2026-11-17', employmentEnd: '2026-11-30' },
    });
    const early = left(createWorkAllocation([], terms(), context({ calendar: employed })));
    expect(early).toMatchObject({
      rules: ['outside_employment_period'],
      lastBookableDate: '2026-11-30',
    });
    const late = left(
      createWorkAllocation([], terms({ startsOn: '2026-12-01' }), context({ calendar: employed })),
    );
    expect(late).toMatchObject({
      rules: ['outside_employment_period'],
      lastBookableDate: '2026-11-30',
    });
    const closing = left(
      createWorkAllocation(
        [],
        terms({ startsOn: WED }),
        context({ projectCloseDates: new Map([[projectX, TUE]]) }),
      ),
    );
    expect(closing).toMatchObject({ rules: ['past_project_close_date'], lastBookableDate: TUE });
  });

  it('AC-08: overflow past the employment end or the close date is saved and flagged, not refused', () => {
    const ending = calendar({ terms: { ...fullTime, employmentEnd: TUE } });
    const update = right(
      createWorkAllocation(
        [],
        terms(),
        context({ calendar: ending, projectCloseDates: new Map([[projectX, MON]]) }),
      ),
    );
    // One allocation per day (D-22): each day's part carries its own flags.
    expect(writeOf(update, aid(901)).overflow).toEqual({
      pastEmploymentEnd: false,
      pastProjectClose: false,
    });
    expect(writeOf(update, aid(902)).overflow).toEqual({
      pastEmploymentEnd: false,
      pastProjectClose: true,
    });
    const write = writeOf(update, aid(903));
    expect(write.overflow).toEqual({ pastEmploymentEnd: true, pastProjectClose: true });
    expect(plain((write.after as WorkAllocation).pieces)).toEqual([piece(WED, '09:00', '14:00')]);
  });

  it('refuses a project closed before today (AC-11) and a leave-type project', () => {
    const closed = left(
      createWorkAllocation(
        [],
        terms({ projectId: closedProject }),
        context({ projectCloseDates: new Map([[closedProject, '2026-11-13']]) }),
      ),
    );
    expect(closed).toBeInstanceOf(ProjectClosed);
    const leave = left(createWorkAllocation([], terms({ isLeaveProject: true }), context()));
    expect(leave).toMatchObject({ rules: ['work_on_leave_project'] });
  });

  it('ADR-0001 ruling 2: an allocation of a closed project is a fixed block the new one flows around', () => {
    const fixed = work(5, closedProject, TUE, '09:00', 8);
    const update = right(
      createWorkAllocation(
        [fixed],
        terms({ startsAtMinute: 9 * H, estimateMinutes: 16 * H }),
        context({ projectCloseDates: new Map([[closedProject, '2026-11-13']]) }),
      ),
    );
    expect(update.writes.some((w) => w.allocationId === aid(5))).toBe(false);
    expect(summary(update)).toEqual([
      { id: aid(901), kind: 'created', estimate: 8, pieces: [piece(MON, '09:00', '17:00')] },
      { id: aid(902), kind: 'created', estimate: 8, pieces: [piece(WED, '09:00', '17:00')] },
    ]);
    expect(writeOf(update, aid(902)).history.splitOf).toBe(aid(901));
  });
});

// ─── change ──────────────────────────────────────────────────────────────────────────────────

describe('changeWorkAllocation (AC-04, AC-05, AC-06, AC-10, AC-16)', () => {
  it('moves the start: the allocation `changed`, the chain it lands on `shifted`', () => {
    const a = work(1, projectA, MON, '09:00', 8, { version: 2 });
    const b = work(2, projectB, TUE, '09:00', 8);
    const update = right(
      changeWorkAllocation([a, b], a.id, 2, { startsOn: TUE, startsAtMinute: 9 * H }, context()),
    );
    expect(summary(update)).toEqual([
      { id: aid(1), kind: 'changed', estimate: 8, pieces: [piece(TUE, '09:00', '17:00')] },
      { id: aid(2), kind: 'shifted', estimate: 8, pieces: [piece(WED, '09:00', '17:00')] },
    ]);
    expect(writeOf(update, aid(1)).after).toMatchObject({ version: 3 });
    expect(update.touchesPast).toBe(false);
  });

  it('AC-10: a new estimate grows the allocation from its start and pushes the chain', () => {
    const a = work(1, projectA, MON, '09:00', 8);
    const b = work(2, projectB, TUE, '09:00', 8);
    const update = right(
      changeWorkAllocation([a, b], a.id, 1, { estimateMinutes: 12 * H }, context()),
    );
    // What runs past Monday is its own part (D-22); B pushed over Tuesday's end is cut too.
    expect(summary(update)).toEqual([
      { id: aid(1), kind: 'changed', estimate: 8, pieces: [piece(MON, '09:00', '17:00')] },
      { id: aid(901), kind: 'created', estimate: 4, pieces: [piece(TUE, '09:00', '13:00')] },
      { id: aid(2), kind: 'split', estimate: 4, pieces: [piece(TUE, '13:00', '17:00')] },
      { id: aid(902), kind: 'created', estimate: 4, pieces: [piece(WED, '09:00', '13:00')] },
    ]);
  });

  it('AC-05: a smaller estimate pulls the contiguous chain back, within the day', () => {
    const a = work(1, projectA, MON, '09:00', 4);
    const b = work(2, projectB, MON, '13:00', 4);
    const c = work(3, projectB, TUE, '09:00', 8); // the next day: a manual pull stops at the day
    const update = right(
      changeWorkAllocation([a, b, c], a.id, 1, { estimateMinutes: 2 * H }, context()),
    );
    expect(summary(update)).toEqual([
      { id: aid(1), kind: 'changed', estimate: 2, pieces: [piece(MON, '09:00', '11:00')] },
      { id: aid(2), kind: 'shifted', estimate: 4, pieces: [piece(MON, '11:00', '15:00')] },
    ]);
  });

  it('a new start and estimate together move the allocation with its new estimate', () => {
    const a = work(1, projectA, MON, '09:00', 8);
    const update = right(
      changeWorkAllocation([a], a.id, 1, { startsOn: WED, estimateMinutes: 4 * H }, context()),
    );
    expect(summary(update)).toEqual([
      { id: aid(1), kind: 'changed', estimate: 4, pieces: [piece(WED, '09:00', '13:00')] },
    ]);
  });

  it('AC-16: a title-only change writes the allocation alone; `null` clears the title', () => {
    const a = work(1, projectA, MON, '09:00', 8);
    const b = work(2, projectB, TUE, '09:00', 8);
    const update = right(
      changeWorkAllocation([a, b], a.id, 1, { title: 'Spec review' }, context()),
    );
    expect(summary(update)).toEqual([
      { id: aid(1), kind: 'changed', estimate: 8, pieces: [piece(MON, '09:00', '17:00')] },
    ]);
    expect(writeOf(update, aid(1)).history.after).toMatchObject({ title: 'Spec review' });
    const cleared = right(changeWorkAllocation([a], a.id, 1, { title: null }, context()));
    expect((cleared.allocation as WorkAllocation).title).toBeNull();
  });

  it('a change that changes nothing writes nothing', () => {
    const a = work(1, projectA, MON, '09:00', 8);
    const update = right(
      changeWorkAllocation(
        [a],
        a.id,
        1,
        { startsOn: MON, startsAtMinute: 9 * H, estimateMinutes: 8 * H, title: 'title 1' },
        context(),
      ),
    );
    expect(update.writes).toEqual([]);
    expect(update.allocation).toBe(a);
    expect(update.touchesPast).toBe(false);
  });

  it('AC-06: a change starting last month is allowed, flagged touchesPast and lists the past allocations it moves', () => {
    const a = work(1, projectA, LAST_MONTH_MON, '09:00', 8);
    const b = work(2, projectB, LAST_MONTH_TUE, '09:00', 8);
    const update = right(
      changeWorkAllocation([a, b], a.id, 1, { estimateMinutes: 12 * H }, context()),
    );
    expect(update.touchesPast).toBe(true);
    expect(update.writes.map((w) => [w.allocationId, w.history.changeKind, w.touchesPast])).toEqual(
      [
        [aid(1), 'changed', true],
        [aid(901), 'created', true],
        [aid(2), 'split', true],
        [aid(902), 'created', true],
      ],
    );
  });

  it('AC-06: moving a future allocation into last month is allowed and flagged', () => {
    const a = work(1, projectA, WED, '09:00', 8);
    const update = right(
      changeWorkAllocation([a], a.id, 1, { startsOn: LAST_MONTH_MON }, context()),
    );
    expect(update.touchesPast).toBe(true);
    expect((update.allocation as WorkAllocation).startsOn).toBe(LAST_MONTH_MON);
  });

  it('a title change on an allocation that ran before today touches the past', () => {
    const a = work(1, projectA, LAST_MONTH_MON, '09:00', 8);
    const update = right(changeWorkAllocation([a], a.id, 1, { title: 'Fixed typo' }, context()));
    expect(update.touchesPast).toBe(true);
  });

  it('checks the grid only on what the user changes: a split part off the grid keeps its exact minutes', () => {
    // A split part from a part-timer's queue: starts at 15:24, estimate 4 h 36 min.
    const part = new WorkAllocation({
      ...work(7, projectA, MON, '15:24', 0),
      estimateMinutes: 276,
      pieces: [piece(MON, '15:24', '17:00'), piece(TUE, '09:00', '12:00')],
    });
    const retitled = right(
      changeWorkAllocation([part], part.id, 1, { title: 'Back to it' }, context()),
    );
    expect(retitled.allocation).toMatchObject({
      startsAtMinute: minute('15:24'),
      estimateMinutes: 276,
    });
    const offGrid = left(
      changeWorkAllocation([part], part.id, 1, { estimateMinutes: 280 }, context()),
    );
    expect(offGrid).toMatchObject({ rules: ['estimate_off_quarter_hour'] });
    const badStart = left(
      changeWorkAllocation([part], part.id, 1, { startsAtMinute: 10 * H + 5 }, context()),
    );
    expect(badStart).toMatchObject({ rules: ['start_off_quarter_hour'] });
  });

  it('checks the period rules on a new start', () => {
    const a = work(1, projectA, MON, '09:00', 8);
    const error = left(
      changeWorkAllocation(
        [a],
        a.id,
        1,
        { startsOn: THU },
        context({ projectCloseDates: new Map([[projectA, WED]]) }),
      ),
    );
    expect(error).toMatchObject({ rules: ['past_project_close_date'], lastBookableDate: WED });
  });

  it('refuses a stale version (AC-17) and an allocation of a closed project (AC-11)', () => {
    const a = work(1, projectA, MON, '09:00', 8, { version: 4 });
    const stale = left(changeWorkAllocation([a], a.id, 3, { estimateMinutes: 4 * H }, context()));
    expect(stale).toBeInstanceOf(AllocationVersionConflict);
    expect(stale).toMatchObject({ expectedVersion: 3, currentVersion: 4 });
    const old = work(2, closedProject, LAST_MONTH_MON, '09:00', 8);
    const closed = left(
      changeWorkAllocation(
        [old],
        old.id,
        1,
        { title: 'x' },
        context({ projectCloseDates: new Map([[closedProject, '2026-10-30']]) }),
      ),
    );
    expect(closed).toBeInstanceOf(ProjectClosed);
  });
});

// ─── remove ──────────────────────────────────────────────────────────────────────────────────

describe('removeWorkAllocation (AC-05, AC-06)', () => {
  it('removes the whole allocation and pulls the contiguous chain back to where it started', () => {
    const a = work(1, projectA, MON, '09:00', 4);
    const b = work(2, projectB, MON, '13:00', 4);
    const c = work(3, projectB, TUE, '09:00', 8); // the next day: a manual pull stops at the day
    const update = right(removeWorkAllocation([a, b, c], a.id, 1, context()));
    expect(update.allocation).toBeNull();
    expect(summary(update)).toEqual([
      { id: aid(1), kind: 'removed', estimate: null, pieces: null },
      { id: aid(2), kind: 'shifted', estimate: 4, pieces: [piece(MON, '09:00', '13:00')] },
    ]);
    const removed = writeOf(update, aid(1));
    expect(removed.before).toBe(a);
    expect(removed.after).toBeNull();
    expect(removed.history.after).toBeNull();
    expect(update.touchesPast).toBe(false);
  });

  it('AC-06: removing an allocation of last month is allowed and flagged touchesPast', () => {
    const a = work(1, projectA, LAST_MONTH_MON, '09:00', 8);
    const update = right(removeWorkAllocation([a], a.id, 1, context()));
    expect(update.touchesPast).toBe(true);
    expect(writeOf(update, aid(1)).touchesPast).toBe(true);
  });

  it('refuses a stale version and a closed project', () => {
    const a = work(1, projectA, MON, '09:00', 8, { version: 2 });
    expect(left(removeWorkAllocation([a], a.id, 1, context()))).toBeInstanceOf(
      AllocationVersionConflict,
    );
    expect(
      left(
        removeWorkAllocation(
          [a],
          a.id,
          2,
          context({ projectCloseDates: new Map([[projectA, '2026-11-01']]) }),
        ),
      ),
    ).toBeInstanceOf(ProjectClosed);
  });
});

// ─── events and limits ───────────────────────────────────────────────────────────────────────

describe('recalculateQueue (AC-07) and trimAt (AC-08)', () => {
  it('AC-07: a holiday added on Tue reflows the queue from the floor; moved allocations are `reflowed`', () => {
    const a = work(1, projectA, MON, '09:00', 16);
    const b = work(2, projectB, WED, '09:00', 8);
    const before = calendar();
    const after = calendar({ holidays: new Set([TUE]) });
    const update = right(recalculateQueue([a, b], before, MON, context({ calendar: after })));
    expect(update.allocation).toBeNull();
    // A, moved over the holiday, is cut into one allocation per day (D-22).
    expect(summary(update)).toEqual([
      { id: aid(1), kind: 'split', estimate: 8, pieces: [piece(MON, '09:00', '17:00')] },
      { id: aid(901), kind: 'created', estimate: 8, pieces: [piece(WED, '09:00', '17:00')] },
      { id: aid(2), kind: 'reflowed', estimate: 8, pieces: [piece(THU, '09:00', '17:00')] },
    ]);
    expect(update.touchesPast).toBe(false);
  });

  it('AC-08: trimAt cuts the estimate at the last allowed date (`trimmed`), removes what starts after it', () => {
    const a = work(1, projectA, MON, '09:00', 20);
    const trimmed = right(trimAt(a, TUE, context()));
    expect(Option.getOrThrow(trimmed)).toMatchObject({
      allocationId: aid(1),
      history: { changeKind: 'trimmed' },
      after: { estimateMinutes: 16 * H, version: 2 },
    });
    expect(Option.isNone(right(trimAt(a, WED, context())))).toBe(true);
    const later = work(2, projectB, THU, '09:00', 8);
    expect(Option.getOrThrow(right(trimAt(later, WED, context())))).toMatchObject({
      after: null,
      history: { changeKind: 'removed' },
    });
    expect(left(trimAt(a, '2026-11-13', context()))).toMatchObject({
      rules: ['close_date_before_today'],
    });
  });
});

// ─── leave (D-11, AC-20) ─────────────────────────────────────────────────────────────────────

describe('leave stays a whole-day date range (D-11, AC-20)', () => {
  const leaveCtx = (overrides: Partial<LeaveContext> = {}): LeaveContext => ({
    today: MON,
    employeeId,
    employment: { startsOn: '2020-01-01', endsOn: null },
    projectCloseDate: null,
    ...overrides,
  });
  const period = { startsOn: WED, endsOn: FRI };

  it('books leave as a start and end date with no time, estimate or title', () => {
    const update = right(bookLeave(leaveProject, true, period, aid(800), leaveCtx()));
    expect(update.allocation).toEqual(
      new LeaveAllocation({
        id: aid(800),
        employeeId,
        projectId: leaveProject,
        version: 1,
        startsOn: WED,
        endsOn: FRI,
      }),
    );
    expect(update.writes).toHaveLength(1);
    expect(update.writes[0]?.history).toMatchObject({
      changeKind: 'created',
      before: null,
      after: { kind: 'leave', startsOn: WED, endsOn: FRI },
    });
    expect(update.touchesPast).toBe(false);
  });

  it('allows leave in the past, flagged touchesPast', () => {
    const update = right(
      bookLeave(
        leaveProject,
        true,
        { startsOn: LAST_MONTH_MON, endsOn: LAST_MONTH_TUE },
        aid(800),
        leaveCtx(),
      ),
    );
    expect(update.touchesPast).toBe(true);
  });

  it('keeps the leave rules: leave-type project, end not before start, employment period, close date', () => {
    const error = left(
      bookLeave(
        projectA,
        false,
        { startsOn: FRI, endsOn: WED },
        aid(800),
        leaveCtx({ employment: { startsOn: '2020-01-01', endsOn: THU } }),
      ),
    );
    expect(error).toBeInstanceOf(AllocationRulesBroken);
    expect(error).toMatchObject({
      rules: ['not_a_leave_project', 'end_before_start', 'outside_employment_period'],
      lastBookableDate: THU,
    });
    const closed = left(
      bookLeave(leaveProject, true, period, aid(800), leaveCtx({ projectCloseDate: '2026-11-01' })),
    );
    expect(closed).toBeInstanceOf(ProjectClosed);
  });

  it('changes and removes leave by dates, flagging a change to days before today', () => {
    const leave = new LeaveAllocation({
      id: aid(800),
      employeeId,
      projectId: leaveProject,
      version: 1,
      startsOn: '2026-11-12',
      endsOn: WED,
    });
    const longer = right(changeLeave(leave, 1, { endsOn: FRI }, leaveCtx()));
    expect(longer.allocation).toMatchObject({ startsOn: '2026-11-12', endsOn: FRI, version: 2 });
    expect(longer.writes[0]?.history.changeKind).toBe('changed');
    expect(longer.touchesPast).toBe(false); // the days before today stay as they were
    const earlier = right(changeLeave(leave, 1, { startsOn: '2026-11-10' }, leaveCtx()));
    expect(earlier.touchesPast).toBe(true);
    expect(left(changeLeave(leave, 2, { endsOn: FRI }, leaveCtx()))).toBeInstanceOf(
      AllocationVersionConflict,
    );
    const removed = right(removeLeave(leave, 1, leaveCtx()));
    expect(removed.allocation).toBeNull();
    expect(removed.writes[0]).toMatchObject({ after: null, history: { changeKind: 'removed' } });
    expect(removed.touchesPast).toBe(true);
  });
});
